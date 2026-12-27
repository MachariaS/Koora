import type {
  DataSource,
  PrismaClient,
  PipelineRoleStatus,
  ApplicationStatus,
  OfferStatus,
} from '@prisma/client';
import type { ConnectorAdapter, ConnectionResult, SyncResult } from '../types';
import { decryptCredentials } from '../lib/credentials';

// ── Greenhouse API types ───────────────────────────────────────────────────────

interface GreenhouseCredentials {
  apiKey: string;
}

interface GHDepartment {
  id: number;
  name: string;
}

interface GHJob {
  id: number;
  name: string;
  departments: GHDepartment[];
  status: 'open' | 'closed' | 'draft';
  opened_at: string | null;
  closed_at: string | null;
  updated_at: string;
}

interface GHEmailAddress {
  value: string;
  type: string;
}

interface GHCandidate {
  first_name: string;
  last_name: string;
  email_addresses: GHEmailAddress[];
}

interface GHSource {
  public_name: string;
}

interface GHStage {
  name: string;
}

interface GHApplication {
  id: number;
  candidate_id: number;
  /** Harvest lists an application's job in `jobs`; older payloads had `job_id`. */
  job_id?: number;
  jobs?: { id: number }[];
  prospect?: boolean;
  status: 'active' | 'hired' | 'rejected' | 'withdrawn';
  applied_at: string | null;
  last_activity_at: string | null;
  current_stage: GHStage | null;
  source: GHSource | null;
  candidate: GHCandidate;
}

interface GHOffer {
  id: number;
  application_id: number;
  status: 'unresolved' | 'accepted' | 'rejected' | 'deprecated';
  created_at: string;
  sent_at: string | null;
  resolved_at: string | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_URL = 'https://harvest.greenhouse.io/v1';
const RATE_DELAY_MS = 260; // 4 req/sec with buffer

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeader(apiKey: string): string {
  return `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`;
}

function extractNextUrl(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
  return match?.[1] ?? null;
}

async function fetchAllPages<T>(
  url: string,
  apiKey: string,
): Promise<T[]> {
  const results: T[] = [];
  let next: string | null = url;

  while (next) {
    await delay(RATE_DELAY_MS);
    const res = await fetch(next, {
      headers: { Authorization: authHeader(apiKey) },
    });
    if (!res.ok) {
      throw new Error(`Greenhouse API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as T[];
    results.push(...data);
    next = extractNextUrl(res.headers.get('link'));
  }

  return results;
}

// ── Status maps ───────────────────────────────────────────────────────────────

function mapJobStatus(s: GHJob['status']): PipelineRoleStatus {
  switch (s) {
    case 'open':   return 'OPEN';
    case 'closed': return 'CLOSED';
    case 'draft':  return 'ON_HOLD';
  }
}

/** Null for an offer replaced by a newer version, which is not counted. */
function mapOfferStatus(s: GHOffer['status']): OfferStatus | null {
  switch (s) {
    case 'unresolved': return 'PENDING';
    case 'accepted':   return 'ACCEPTED';
    case 'rejected':   return 'DECLINED';
    case 'deprecated': return null;
  }
}

function mapApplicationStatus(s: GHApplication['status']): ApplicationStatus {
  switch (s) {
    case 'active':    return 'ACTIVE';
    case 'hired':     return 'HIRED';
    case 'rejected':  return 'REJECTED';
    case 'withdrawn': return 'WITHDRAWN';
  }
}

// ── Connector implementation ──────────────────────────────────────────────────

export const greenhouseConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    const creds = credentials as GreenhouseCredentials;
    const ok = await greenhouseConnector.testConnection(creds);
    if (!ok) {
      return { success: false, error: 'Invalid API key or no access to the Harvest API.' };
    }
    return { success: true, credentials: creds };
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    const { apiKey } = credentials as GreenhouseCredentials;
    try {
      const res = await fetch(`${BASE_URL}/jobs?per_page=1`, {
        headers: { Authorization: authHeader(apiKey) },
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    const { apiKey } = decryptCredentials<GreenhouseCredentials>(dataSource.credentials, dataSource.organisationId);
    const organisationId = dataSource.organisationId;
    let rowsSynced = 0;
    let rowsFailed = 0;
    const errors: string[] = [];

    // 1. Fetch all jobs
    const jobs = await fetchAllPages<GHJob>(
      `${BASE_URL}/jobs?per_page=500`,
      apiKey,
    );

    // 2. Fetch every application, open and closed jobs alike, so the hiring
    // history is there (K3). Prospects without a job are skipped.
    let applications: GHApplication[] = [];
    let applicationsRead = true;
    try {
      applications = await fetchAllPages<GHApplication>(`${BASE_URL}/applications?per_page=500`, apiKey);
    } catch (err) {
      applicationsRead = false;
      errors.push(`Fetching applications: ${err instanceof Error ? err.message : String(err)}`);
    }
    const jobOf = (app: GHApplication) => app.jobs?.[0]?.id ?? app.job_id;
    // A closed job that hired someone was filled; time to fill counts only filled jobs.
    const hiredJobs = new Set(applications.filter((a) => a.status === 'hired').map(jobOf));

    // 3. Upsert PipelineRole for each job
    const roleIds = new Map<number, string>();
    for (const job of jobs) {
      const filled = job.status === 'closed' && hiredJobs.has(job.id);
      const fields = {
        title: job.name,
        department: job.departments[0]?.name ?? null,
        status: filled ? ('FILLED' as const) : mapJobStatus(job.status),
        openedAt: job.opened_at ? new Date(job.opened_at) : null,
        filledAt: filled && job.closed_at ? new Date(job.closed_at) : null,
      };
      try {
        // Without the applications, whether a closed job was filled is unknown: what a past sync found stands.
        const { status: _status, filledAt: _filledAt, ...unsure } = fields;
        const role = await prisma.pipelineRole.upsert({
          where: { dataSourceId_externalId: { dataSourceId: dataSource.id, externalId: String(job.id) } },
          create: { externalId: String(job.id), organisationId, dataSourceId: dataSource.id, ...fields },
          update: job.status === 'closed' && !applicationsRead ? unsure : fields,
          select: { id: true },
        });
        roleIds.set(job.id, role.id);
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Job ${job.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 4. Upsert applications, matched by their Greenhouse ID within this source
    const appIds = new Map<number, string>();
    for (const app of applications) {
      const jobId = jobOf(app);
      const pipelineRoleId = jobId === undefined ? undefined : roleIds.get(jobId);
      if (!pipelineRoleId) continue;
      const primaryEmail = app.candidate.email_addresses.find((e) => e.type === 'work') ?? app.candidate.email_addresses[0];
      const fields = {
        pipelineRoleId,
        candidateExternalId: String(app.candidate_id),
        candidateName: `${app.candidate.first_name} ${app.candidate.last_name}`.trim() || null,
        candidateEmail: primaryEmail?.value ?? null,
        stage: app.current_stage?.name ?? 'Applied',
        status: mapApplicationStatus(app.status),
        appliedAt: app.applied_at ? new Date(app.applied_at) : null,
        hiredAt: app.status === 'hired' && app.last_activity_at ? new Date(app.last_activity_at) : null,
        rejectedAt: app.status === 'rejected' && app.last_activity_at ? new Date(app.last_activity_at) : null,
        source: app.source?.public_name ?? null,
      };
      try {
        // Rows from before applications carried their source are claimed, not copied.
        const earlier = await prisma.application.findFirst({
          where: { externalId: String(app.id), pipelineRoleId, dataSourceId: null },
          select: { id: true },
        });
        const row = earlier
          ? await prisma.application.update({ where: { id: earlier.id }, data: { ...fields, dataSourceId: dataSource.id }, select: { id: true } })
          : await prisma.application.upsert({
              where: { dataSourceId_externalId: { dataSourceId: dataSource.id, externalId: String(app.id) } },
              create: { externalId: String(app.id), dataSourceId: dataSource.id, ...fields },
              update: fields,
              select: { id: true },
            });
        appIds.set(app.id, row.id);
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Application ${app.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 5. Offers (K3). Only the current version of each offer counts.
    let offers: GHOffer[] = [];
    try {
      offers = await fetchAllPages<GHOffer>(`${BASE_URL}/offers?per_page=500`, apiKey);
    } catch (err) {
      errors.push(`Fetching offers: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const offer of offers) {
      const status = mapOfferStatus(offer.status);
      const applicationId = appIds.get(offer.application_id);
      if (!status || !applicationId) continue;
      const fields = {
        applicationId,
        status,
        extendedAt: new Date(offer.sent_at ?? offer.created_at),
        respondedAt: offer.resolved_at ? new Date(offer.resolved_at) : null,
      };
      try {
        // An application holds one offer: a newer version replaces the older one.
        const held = await prisma.offer.findUnique({ where: { applicationId }, select: { id: true, dataSourceId: true, externalId: true } });
        if (held && (held.dataSourceId !== dataSource.id || held.externalId !== String(offer.id))) {
          await prisma.offer.delete({ where: { id: held.id } });
        }
        await prisma.offer.upsert({
          where: { dataSourceId_externalId: { dataSourceId: dataSource.id, externalId: String(offer.id) } },
          create: { externalId: String(offer.id), organisationId, dataSourceId: dataSource.id, ...fields },
          update: fields,
        });
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Offer ${offer.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { rowsSynced, rowsFailed, errors };
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Greenhouse is API-key based — nothing to revoke on the Greenhouse side.
    // The caller is responsible for deleting/updating the DataSource record.
  },
};
