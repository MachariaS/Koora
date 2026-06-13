import { google } from 'googleapis';
import type { DataSource, PrismaClient } from '@prisma/client';
import type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from '../types';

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

function makeOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID!,
    process.env.GOOGLE_CLIENT_SECRET!,
    `${process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'}/api/connectors/google/callback`,
  );
}

// ── Token refresh ─────────────────────────────────────────────────────────────

async function getValidAccessToken(creds: GoogleSheetsCredentials): Promise<string> {
  if (Date.now() < creds.tokenExpiry - 60_000) {
    return creds.accessToken;
  }
  const oauth2 = makeOAuth2Client();
  oauth2.setCredentials({ refresh_token: creds.refreshToken });
  const { credentials } = await oauth2.refreshAccessToken();
  return credentials.access_token!;
}

// ── Row mapping helpers ───────────────────────────────────────────────────────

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
    const creds = dataSource.credentials as unknown as GoogleSheetsCredentials;
    const errors: string[] = [];

    // Refresh token if needed
    let accessToken: string;
    try {
      accessToken = await getValidAccessToken(creds);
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
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: creds.spreadsheetId,
        range: 'Sheet1',
      });
      values = (res.data.values as string[][] | null) ?? [];
    } catch (err) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [`Failed to fetch spreadsheet: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const { rows } = sheetToRows(values);

    // Look up confirmed field mappings
    const fieldMappings = await prisma.fieldMapping.findMany({
      where: {
        dataSourceId: dataSource.id,
        confirmedByUser: true,
        NOT: { canonicalField: '' },
      },
    });

    if (fieldMappings.length === 0) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [
          'No confirmed column mappings found. Please complete the mapping step first: ' +
          'go to Data Sources, trigger a sync, and confirm the column mapping.',
        ],
      };
    }

    const columnMap = new Map(fieldMappings.map((fm) => [fm.sourceField, fm.canonicalField]));
    let rowsSynced = 0;
    let rowsFailed = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      try {
        const fullName = columnMap.has('fullName') ? row[columnMap.get('fullName')!] : undefined;
        if (!fullName?.trim()) {
          errors.push(`Row ${i + 2}: missing fullName — skipped`);
          rowsFailed++;
          continue;
        }

        const externalId = columnMap.has('externalId') ? row[columnMap.get('externalId')!] : undefined;
        const sharedData = {
          organisationId: dataSource.organisationId,
          dataSourceId: dataSource.id,
          fullName: fullName.trim(),
          email: columnMap.has('email') ? (row[columnMap.get('email')!] || null) : null,
          department: columnMap.has('department') ? (row[columnMap.get('department')!] || null) : null,
          jobTitle: columnMap.has('jobTitle') ? (row[columnMap.get('jobTitle')!] || null) : null,
          level: columnMap.has('level') ? (row[columnMap.get('level')!] || null) : null,
          location: columnMap.has('location') ? (row[columnMap.get('location')!] || null) : null,
          startDate: columnMap.has('startDate') && row[columnMap.get('startDate')!]
            ? new Date(row[columnMap.get('startDate')!]!)
            : null,
          endDate: columnMap.has('endDate') && row[columnMap.get('endDate')!]
            ? new Date(row[columnMap.get('endDate')!]!)
            : null,
        } as const;

        if (externalId?.trim()) {
          await prisma.employee.upsert({
            where: {
              dataSourceId_externalId: {
                dataSourceId: dataSource.id,
                externalId: externalId.trim(),
              },
            },
            create: { ...sharedData, externalId: externalId.trim() },
            update: sharedData,
          });
        } else {
          await prisma.employee.create({ data: sharedData });
        }
        rowsSynced++;
      } catch (err) {
        rowsFailed++;
        errors.push(`Row ${i + 2}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { rowsSynced, rowsFailed, errors };
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Token revocation would go here; omitted for MVP.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    const creds = dataSource.credentials as unknown as GoogleSheetsCredentials;
    const accessToken = await getValidAccessToken(creds);

    const oauth2 = makeOAuth2Client();
    oauth2.setCredentials({ access_token: accessToken });
    const sheets = google.sheets({ version: 'v4', auth: oauth2 });

    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: creds.spreadsheetId,
      range: 'Sheet1',
    });
    const values = (res.data.values as string[][] | null) ?? [];

    const { headers, rows } = sheetToRows(values);
    return { columns: headers, sampleRows: rows.slice(0, 3) };
  },
};

// ── Exported helper: build the OAuth2 client for callback route ───────────────
export { makeOAuth2Client };
