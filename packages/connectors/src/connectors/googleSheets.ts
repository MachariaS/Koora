import { google } from 'googleapis';
import type { DataSource, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '@koora/db';
import type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from '../types';
import { syncEmployeeRows } from '../lib/employeeSync';
import { decryptCredentials, encryptCredentials } from '../lib/credentials';

// ── Credentials shape stored in DataSource.credentials ────────────────────────

export interface GoogleSheetsCredentials {
  spreadsheetId: string;
  /** Google's ID of the tab to read, which a rename keeps. Without it, the first tab is read. */
  sheetId?: number;
  accessToken: string;
  refreshToken: string;
  tokenExpiry: number; // Unix ms
}

interface GoogleSheetsConnectInput {
  spreadsheetId: string;
}

// ── OAuth2 client factory ─────────────────────────────────────────────────────

function makeOAuth2Client(): InstanceType<typeof google.auth.OAuth2> {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID!,
    process.env.GOOGLE_CLIENT_SECRET!,
    `${process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/api/connectors/google/callback`,
  );
}

// ── Token refresh ─────────────────────────────────────────────────────────────

async function getValidAccessToken(
  creds: GoogleSheetsCredentials,
  persist?: { dataSourceId: string; organisationId: string; prisma: PrismaClient },
): Promise<string> {
  if (Date.now() < creds.tokenExpiry - 60_000) {
    return creds.accessToken;
  }

  const oauth2 = makeOAuth2Client();
  oauth2.setCredentials({ refresh_token: creds.refreshToken });
  const { credentials: refreshed } = await oauth2.refreshAccessToken();
  const accessToken = refreshed.access_token ?? creds.accessToken;

  if (persist) {
    // Persist the refreshed token so subsequent syncs don't re-hit Google's
    // token endpoint, and so a rotated refresh_token isn't lost.
    const updatedCreds: GoogleSheetsCredentials = {
      ...creds,
      accessToken,
      refreshToken: refreshed.refresh_token ?? creds.refreshToken,
      tokenExpiry: refreshed.expiry_date ?? Date.now() + 3_600_000,
    };
    await persist.prisma.dataSource.update({
      where: { id: persist.dataSourceId },
      data: {
        credentials: encryptCredentials(updatedCreds, persist.organisationId),
      },
    });
  }

  return accessToken;
}

// ── Row mapping helpers ───────────────────────────────────────────────────────

type SheetsClient = ReturnType<typeof google.sheets>;

/** Quotes a tab name (escaping ') so names with spaces or symbols parse as a range. */
const tabRange = (title: string) => `'${title.replace(/'/g, "''")}'`;

/** Reads every value on the source's tab: the one chosen, or the first, whatever it is named. */
async function readTab(
  sheets: SheetsClient,
  creds: Pick<GoogleSheetsCredentials, 'spreadsheetId' | 'sheetId'>,
  raw = false,
): Promise<{ title: string | null; values: unknown[][] }> {
  const { spreadsheetId, sheetId } = creds;
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'properties.title,sheets.properties(sheetId,title)',
  });
  const tabs = meta.data.sheets ?? [];
  if (!tabs[0]?.properties?.title) throw new Error('Spreadsheet has no tabs');
  const title = (sheetId === undefined ? tabs[0] : tabs.find((t) => t.properties?.sheetId === sheetId))?.properties?.title;
  // Never fall back to another tab: it would hold other data.
  if (!title) throw new Error('The tab this source reads was deleted from the spreadsheet');

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: tabRange(title),
    // Numbers without their formatting ("1,200" as 1200), dates as the sheet shows them.
    ...(raw ? { valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' } : {}),
  });
  return { title: meta.data.properties?.title?.trim() || null, values: (res.data.values as unknown[][] | null) ?? [] };
}

/**
 * A new source is named after its spreadsheet ID, which means nothing to a
 * person. Once the spreadsheet's own title is known it takes that name; a name
 * someone chose is never changed.
 */
async function nameAfterSheet(prisma: PrismaClient, dataSource: DataSource, spreadsheetId: string, title: string | null): Promise<void> {
  const placeholder = `Google Sheets — ${spreadsheetId}`;
  if (!title || dataSource.name !== placeholder) return;
  await prisma.dataSource.updateMany({ where: { id: dataSource.id, name: placeholder }, data: { name: title.slice(0, 120) } });
}

type RawRow = Record<string, string>;

function sheetToRows(values: unknown[][]): { headers: string[]; rows: RawRow[] } {
  if (values.length === 0) return { headers: [], rows: [] };
  const [headerRow, ...dataRows] = values;
  const headers = (headerRow ?? []).map((h) => String(h).trim());
  const rows = dataRows.map((row) =>
    Object.fromEntries(headers.map((h, i) => [h, String(row[i] ?? '').trim()])),
  );
  return { headers, rows };
}

// ── Connector implementation ──────────────────────────────────────────────────

export const googleSheetsConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    const { spreadsheetId } = credentials as GoogleSheetsConnectInput;

    const oauth2 = makeOAuth2Client();
    const authUrl = oauth2.generateAuthUrl({
      access_type: 'offline',
      scope: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      prompt: 'consent', // always prompt so we get a refresh_token
      state: JSON.stringify({ spreadsheetId }),
    });

    return { success: true, redirectUrl: authUrl };
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    const creds = credentials as GoogleSheetsCredentials;
    try {
      const accessToken = await getValidAccessToken(creds);
      const oauth2 = makeOAuth2Client();
      oauth2.setCredentials({ access_token: accessToken });

      const sheets = google.sheets({ version: 'v4', auth: oauth2 });
      const res = await sheets.spreadsheets.get({ spreadsheetId: creds.spreadsheetId });
      return res.status === 200;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    const creds = decryptCredentials<GoogleSheetsCredentials>(dataSource.credentials, dataSource.organisationId);
    const errors: string[] = [];

    // Refresh token if needed
    let accessToken: string;
    try {
      accessToken = await getValidAccessToken(creds, {
        dataSourceId: dataSource.id,
        organisationId: dataSource.organisationId,
        prisma,
      });
    } catch (err) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [`Token refresh failed: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    // Fetch spreadsheet data
    const oauth2 = makeOAuth2Client();
    oauth2.setCredentials({ access_token: accessToken });
    const sheets = google.sheets({ version: 'v4', auth: oauth2 });

    let values: unknown[][];
    try {
      const sheet = await readTab(sheets, creds);
      values = sheet.values;
      await nameAfterSheet(prisma, dataSource, creds.spreadsheetId, sheet.title);
    } catch (err) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [`Failed to fetch spreadsheet: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const { rows } = sheetToRows(values);

    const result = await syncEmployeeRows(dataSource, prisma, rows, {
      // +2 accounts for the consumed header row and 1-indexed sheet rows.
      formatRowLabel: (i) => `Row ${i + 2}`,
    });
    errors.push(...result.errors);
    return { rowsSynced: result.rowsSynced, rowsFailed: result.rowsFailed, errors };
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Token revocation would go here; omitted for MVP.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    const creds = decryptCredentials<GoogleSheetsCredentials>(dataSource.credentials, dataSource.organisationId);
    const accessToken = await getValidAccessToken(creds, {
      dataSourceId: dataSource.id,
      organisationId: dataSource.organisationId,
      prisma: defaultPrisma,
    });

    const oauth2 = makeOAuth2Client();
    oauth2.setCredentials({ access_token: accessToken });
    const sheets = google.sheets({ version: 'v4', auth: oauth2 });

    const { title, values } = await readTab(sheets, creds);
    await nameAfterSheet(defaultPrisma, dataSource, creds.spreadsheetId, title);

    const { headers, rows } = sheetToRows(values);
    return { columns: headers, sampleRows: rows.slice(0, 3) };
  },
};

// ── Tabs and rows for the chooser and for datasets ────────────────────────────

/** A signed-in client for a stored source, with its token refreshed if needed. */
async function clientFor(dataSource: DataSource): Promise<{ sheets: SheetsClient; creds: GoogleSheetsCredentials }> {
  const creds = decryptCredentials<GoogleSheetsCredentials>(dataSource.credentials, dataSource.organisationId);
  const accessToken = await getValidAccessToken(creds, {
    dataSourceId: dataSource.id,
    organisationId: dataSource.organisationId,
    prisma: defaultPrisma,
  });
  const oauth2 = makeOAuth2Client();
  oauth2.setCredentials({ access_token: accessToken });
  return { sheets: google.sheets({ version: 'v4', auth: oauth2 }), creds };
}

export interface SpreadsheetTab {
  sheetId: number;
  title: string;
  /** The column headers in row 1. */
  headers: string[];
}

/** The spreadsheet a source reads, with every tab in it that can hold data. */
export async function listSpreadsheetTabs(dataSource: DataSource): Promise<{ spreadsheetId: string; title: string; tabs: SpreadsheetTab[] }> {
  const { sheets, creds } = await clientFor(dataSource);
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: creds.spreadsheetId,
    fields: 'properties.title,sheets.properties(sheetId,title,sheetType)',
  });
  const tabs = (meta.data.sheets ?? []).flatMap(({ properties: p }) =>
    // Chart tabs have no cells.
    p?.title && typeof p.sheetId === 'number' && (!p.sheetType || p.sheetType === 'GRID') ? [{ sheetId: p.sheetId, title: p.title }] : [],
  );
  const rows = tabs.length
    ? (await sheets.spreadsheets.values.batchGet({ spreadsheetId: creds.spreadsheetId, ranges: tabs.map((t) => `${tabRange(t.title)}!1:1`) })).data.valueRanges
    : [];
  return {
    spreadsheetId: creds.spreadsheetId,
    title: meta.data.properties?.title?.trim() || 'Spreadsheet',
    tabs: tabs.map((t, i) => ({
      ...t,
      headers: ((rows?.[i]?.values?.[0] ?? []) as unknown[]).map((h) => String(h).trim()).filter(Boolean),
    })),
  };
}

/**
 * Every row of a source's tab, for imports that go through the mapping page.
 * `raw` gives numbers without their formatting, which a dataset needs.
 */
export async function readSheetRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, string | number | boolean | null>[] }> {
  const { sheets, creds } = await clientFor(dataSource);
  const { values } = await readTab(sheets, creds, raw);
  const headers = (values[0] ?? []).map((h) => String(h ?? '').trim());
  const rows = values.slice(1).flatMap((row) => {
    if (!row.some((v) => String(v ?? '').trim() !== '')) return [];
    const out: Record<string, string | number | boolean | null> = {};
    headers.forEach((h, i) => {
      // A column without a name cannot be mapped; of two with one name, the first is kept.
      if (!h || h in out) return;
      const v = row[i];
      out[h] = typeof v === 'number' || typeof v === 'boolean' ? v : typeof v === 'string' && v.trim() ? v.trim() : null;
    });
    return [out];
  });
  return { columns: [...new Set(headers.filter(Boolean))], rows };
}

// ── Exported helper: build the OAuth2 client for callback route ───────────────
export { makeOAuth2Client };
