import type {
  DataSource,
  PrismaClient,
  PipelineRoleStatus,
  ApplicationStatus,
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
  job_id: number;
  status: 'active' | 'hired' | 'rejected' | 'withdrawn';
  applied_at: string | null;
  last_activity_at: string | null;
  current_stage: GHStage | null;
  source: GHSource | null;
  candidate: GHCandidate;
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

    // 2. Upsert PipelineRole for each job
    for (const job of jobs) {
      try {
        await prisma.pipelineRole.upsert({
          where: {
            dataSourceId_externalId: {
              dataSourceId: dataSource.id,
              externalId: String(job.id),
            },
          },
          create: {
            externalId: String(job.id),
            organisationId,
            dataSourceId: dataSource.id,
            title: job.name,
            department: job.departments[0]?.name ?? null,
            status: mapJobStatus(job.status),
            openedAt: job.opened_at ? new Date(job.opened_at) : null,
            filledAt: job.status === 'closed' && job.closed_at ? new Date(job.closed_at) : null,
          },
          update: {
            title: job.name,
            department: job.departments[0]?.name ?? null,
            status: mapJobStatus(job.status),
            openedAt: job.opened_at ? new Date(job.opened_at) : null,
            filledAt: job.status === 'closed' && job.closed_at ? new Date(job.closed_at) : null,
          },
        });
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Job ${job.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // 3. Fetch and upsert applications for all jobs
    const openJobs = jobs.filter((j) => j.status === 'open');

    for (const job of openJobs) {
      let applications: GHApplication[];
      try {
        applications = await fetchAllPages<GHApplication>(
          `${BASE_URL}/applications?job_id=${job.id}&per_page=500`,
          apiKey,
        );
      } catch (err) {
        errors.push(`Fetching apps for job ${job.id}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }

      // Find the PipelineRole we just upserted
      const pipelineRole = await prisma.pipelineRole.findFirst({
        where: { dataSourceId: dataSource.id, externalId: String(job.id) },
        select: { id: true },
      });
      if (!pipelineRole) continue;

      for (const app of applications) {
        const primaryEmail = app.candidate.email_addresses.find(
          (e) => e.type === 'work',
        ) ?? app.candidate.email_addresses[0];

        try {
          await prisma.application.upsert({
            where: {
              // We use a compound unique on externalId + pipelineRoleId via the
              // Application model. Greenhouse app IDs are globally unique so we
              // match on externalId alone via a unique index — use findFirst + upsert pattern.
              id: (
                await prisma.application.findFirst({
                  where: { externalId: String(app.id), pipelineRoleId: pipelineRole.id },
                  select: { id: true },
                })
              )?.id ?? 'create-new',
            },
            create: {
              externalId: String(app.id),
              pipelineRoleId: pipelineRole.id,
              candidateName: `${app.candidate.first_name} ${app.candidate.last_name}`.trim(),
              candidateEmail: primaryEmail?.value ?? null,
              stage: app.current_stage?.name ?? 'Applied',
              status: mapApplicationStatus(app.status),
              appliedAt: app.applied_at ? new Date(app.applied_at) : null,
              hiredAt: app.status === 'hired' && app.last_activity_at ? new Date(app.last_activity_at) : null,
              rejectedAt: app.status === 'rejected' && app.last_activity_at ? new Date(app.last_activity_at) : null,
              source: app.source?.public_name ?? null,
            },
            update: {
              candidateName: `${app.candidate.first_name} ${app.candidate.last_name}`.trim(),
              candidateEmail: primaryEmail?.value ?? null,
              stage: app.current_stage?.name ?? 'Applied',
              status: mapApplicationStatus(app.status),
              hiredAt: app.status === 'hired' && app.last_activity_at ? new Date(app.last_activity_at) : null,
              rejectedAt: app.status === 'rejected' && app.last_activity_at ? new Date(app.last_activity_at) : null,
            },
          });
          rowsSynced++;
        } catch (err) {
          rowsFailed++;
          errors.push(`Application ${app.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    return { rowsSynced, rowsFailed, errors };
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Greenhouse is API-key based — nothing to revoke on the Greenhouse side.
    // The caller is responsible for deleting/updating the DataSource record.
  },
};
