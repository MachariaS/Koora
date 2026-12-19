import { google } from 'googleapis';
import type { DataSource, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '@koora/db';
import type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from '../types';
import { syncEmployeeRows } from '../lib/employeeSync';
import { decryptCredentials, encryptCredentials } from '../lib/credentials';

// ── Credentials shape stored in DataSource.credentials ────────────────────────

export interface GoogleSheetsCredentials {
  spreadsheetId: string;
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

/**
 * Reads every value on the spreadsheet's first tab, whatever it is named
 * (users rarely keep the default "Sheet1").
 */
async function readFirstTab(sheets: SheetsClient, spreadsheetId: string): Promise<{ title: string | null; values: string[][] }> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'properties.title,sheets.properties.title',
  });
  const title = meta.data.sheets?.[0]?.properties?.title;
  if (!title) throw new Error('Spreadsheet has no tabs');

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    // Quote the tab name (escaping ') so names with spaces or symbols parse.
    range: `'${title.replace(/'/g, "''")}'`,
  });
  return { title: meta.data.properties?.title?.trim() || null, values: (res.data.values as string[][] | null) ?? [] };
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

function sheetToRows(values: string[][]): { headers: string[]; rows: RawRow[] } {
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

    let values: string[][];
    try {
      const sheet = await readFirstTab(sheets, creds.spreadsheetId);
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

    const { title, values } = await readFirstTab(sheets, creds.spreadsheetId);
    await nameAfterSheet(defaultPrisma, dataSource, creds.spreadsheetId, title);

    const { headers, rows } = sheetToRows(values);
    return { columns: headers, sampleRows: rows.slice(0, 3) };
  },
};

// ── Exported helper: build the OAuth2 client for callback route ───────────────
export { makeOAuth2Client };
