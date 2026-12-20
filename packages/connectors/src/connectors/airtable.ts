import type { DataSource, PrismaClient } from '@prisma/client';
import type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from '../types';
import { syncEmployeeRows, type RawRow } from '../lib/employeeSync';
import { decryptCredentials } from '../lib/credentials';

// ── Credentials shape stored in DataSource.credentials ────────────────────────

export interface AirtableCredentials {
  /** Personal Access Token. */
  apiKey: string;
  baseId: string;
  /** Missing until a table is chosen, after connecting. */
  tableIdOrName?: string;
}

// ── Airtable API types ──────────────────────────────────────────────────────

export interface AirtableBase {
  id: string;
  name: string;
}

export interface AirtableField {
  id: string;
  name: string;
  type?: string;
  options?: { result?: { type?: string } | null } | null;
}

export interface AirtableTable {
  id: string;
  name: string;
  fields: AirtableField[];
}

export type AirtableCell = string | number | boolean | null;

interface AirtableRecord {
  id: string;
  fields: Record<string, unknown>;
}

interface AirtableListResponse {
  records: AirtableRecord[];
  offset?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_URL = 'https://api.airtable.com/v0';
const PAGE_SIZE = 100;
const RATE_DELAY_MS = 220; // ~4.5 req/sec, under Airtable's 5 req/sec per-base limit

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeader(apiKey: string): string {
  return `Bearer ${apiKey}`;
}

// Airtable refuses every request to a base for 30 seconds once it has had too many.
const RATE_PENALTY_MS = 31_000;

class AirtableError extends Error {
  constructor(readonly status: number, body: string) {
    super(`Airtable API error ${status}: ${body}`);
  }
}

/** `waits` is how often to sit out the rate limit: none while someone is watching a page. */
async function airtableGet<T>(url: URL | string, apiKey: string, waits = 0): Promise<T> {
  for (let left = waits; ; left--) {
    const res = await fetch(url, { headers: { Authorization: authHeader(apiKey) } });
    if (res.ok) return (await res.json()) as T;
    const body = await res.text();
    if (res.status !== 429 || left <= 0) throw new AirtableError(res.status, body);
    await delay(RATE_PENALTY_MS);
  }
}

const SYNC_WAITS = 3;

function tableUrl(creds: AirtableCredentials): string {
  if (!creds.tableIdOrName) throw new Error('Choose which tables to read first.');
  return `${BASE_URL}/${creds.baseId}/${encodeURIComponent(creds.tableIdOrName)}`;
}

// Airtable cell values are typed (string | number | boolean | array | object).
// Flatten every field to a string for the shared field-mapping pipeline.
function cellToString(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(cellToString).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // A formula that failed, or gave infinity or no number.
    if ('error' in obj || 'specialValue' in obj) return '';
    // Attachment, collaborator, barcode, AI text.
    for (const key of ['filename', 'name', 'text', 'value']) {
      if (typeof obj[key] === 'string') return obj[key];
    }
    if ('state' in obj && 'isStale' in obj) return ''; // AI text not written yet
    return JSON.stringify(value);
  }
  return String(value);
}

/** Numbers and checkboxes as they are, for a dataset; anything else as text. */
function cellToRaw(value: unknown): AirtableCell {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  // A lookup of one value comes as a list of one.
  if (Array.isArray(value) && value.length === 1) return cellToRaw(value[0]);
  return cellToString(value).trim() || null;
}

/** Fields whose values are the IDs of records in another table. */
function holdsRecordIds(field: AirtableField): boolean {
  return field.type === 'multipleRecordLinks' || field.options?.result?.type === 'multipleRecordLinks';
}

/** The table's fields, or null when the token may read records but not the base's structure. */
async function tableFields(creds: AirtableCredentials): Promise<AirtableField[] | null> {
  let tables: AirtableTable[];
  try {
    tables = await fetchTables(creds.apiKey, creds.baseId, SYNC_WAITS);
  } catch (err) {
    if (err instanceof AirtableError && err.status === 403) return null;
    throw err;
  }
  return tables.find((t) => t.id === creds.tableIdOrName || t.name === creds.tableIdOrName)?.fields ?? null;
}

async function fetchPages(creds: AirtableCredentials, params: [string, string][], limit: number | null): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(tableUrl(creds));
    url.searchParams.set('pageSize', String(limit ?? PAGE_SIZE));
    for (const [key, value] of params) url.searchParams.append(key, value);
    if (offset) url.searchParams.set('offset', offset);

    const data = await airtableGet<AirtableListResponse>(url, creds.apiKey, SYNC_WAITS);
    records.push(...data.records);
    offset = limit ? undefined : data.offset;

    if (offset) await delay(RATE_DELAY_MS);
  } while (offset);
  return records;
}

/**
 * A table's fields and records, all of them or the first `limit`. Airtable
 * leaves empty fields out of a record and gives linked records as bare IDs, so
 * the gaps are filled from the table's fields and links are read again by name.
 */
async function readTable(creds: AirtableCredentials, limit: number | null = null): Promise<{ fields: AirtableField[] | null; records: AirtableRecord[] }> {
  tableUrl(creds); // No table chosen: say so before asking Airtable anything.
  const fields = await tableFields(creds);
  const records = await fetchPages(creds, [], limit);
  if (!fields) return { fields, records };

  const links = fields.filter(holdsRecordIds);
  const names = new Map<string, Record<string, unknown>>();
  if (links.length > 0 && records.length > 0) {
    await delay(RATE_DELAY_MS);
    const params: [string, string][] = [['cellFormat', 'string'], ['timeZone', 'UTC'], ['userLocale', 'en'], ...links.map((f): [string, string] => ['fields[]', f.id])];
    for (const r of await fetchPages(creds, params, limit)) names.set(r.id, r.fields);
  }
  return {
    fields,
    records: records.map((r) => ({
      id: r.id,
      fields: Object.fromEntries(
        fields.map((f) => [f.name, holdsRecordIds(f) ? names.get(r.id)?.[f.name] : (r.fields[f.name] ?? (f.type === 'checkbox' ? false : null))]),
      ),
    })),
  };
}

function recordToRow(record: AirtableRecord): RawRow {
  return Object.fromEntries(Object.entries(record.fields).map(([key, value]) => [key, cellToString(value)]));
}

/** Field names in the table's order, or as found in the records when its structure cannot be read. */
function columnsOf(fields: AirtableField[] | null, records: AirtableRecord[]): string[] {
  return fields ? fields.map((f) => f.name) : [...new Set(records.flatMap((r) => Object.keys(r.fields)))];
}

// ── Connector implementation ──────────────────────────────────────────────────

export const airtableConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    const creds = credentials as AirtableCredentials;
    const ok = await airtableConnector.testConnection(creds);
    if (!ok) {
      return { success: false, error: 'Koora could not read this base. Check the token’s scopes and that it can see the base.' };
    }
    return { success: true, credentials: creds };
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    const creds = credentials as AirtableCredentials;
    try {
      // Before a table is chosen, listing the tables is the check.
      if (!creds.tableIdOrName) return (await fetchTables(creds.apiKey, creds.baseId)).length > 0;
      const url = new URL(tableUrl(creds));
      url.searchParams.set('pageSize', '1');
      await airtableGet(url, creds.apiKey);
      return true;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    const creds = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);

    let records: AirtableRecord[];
    try {
      ({ records } = await readTable(creds));
    } catch (err) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [`Failed to fetch records: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const rows = records.map(recordToRow);

    return syncEmployeeRows(dataSource, prisma, rows, {
      // Airtable record IDs are stable and globally unique within a base —
      // use them as a default external ID so re-syncs upsert instead of duplicating.
      fallbackExternalId: (_row, i) => records[i]?.id,
      formatRowLabel: (i) => records[i]?.id ?? `Row ${i + 1}`,
    });
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Airtable PATs are managed entirely from the user's Airtable account —
    // nothing to revoke on our side beyond deleting the DataSource record.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    const creds = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);
    const { fields, records } = await readTable(creds, 20);
    return { columns: columnsOf(fields, records), sampleRows: records.slice(0, 3).map(recordToRow) };
  },
};

// ── Metadata helpers: used by the connect wizard to list bases/tables ─────────

export async function listAirtableBases(apiKey: string): Promise<AirtableBase[]> {
  const bases: AirtableBase[] = [];
  let offset: string | undefined;

  do {
    const url = new URL(`${BASE_URL}/meta/bases`);
    if (offset) url.searchParams.set('offset', offset);

    const data = await airtableGet<{ bases: AirtableBase[]; offset?: string }>(url, apiKey);
    bases.push(...data.bases.map(({ id, name }) => ({ id, name })));
    offset = data.offset;
  } while (offset);

  return bases;
}

async function fetchTables(apiKey: string, baseId: string, waits = 0): Promise<AirtableTable[]> {
  const data = await airtableGet<{ tables?: AirtableTable[] }>(`${BASE_URL}/meta/bases/${encodeURIComponent(baseId)}/tables`, apiKey, waits);
  return data.tables ?? [];
}

/** The tables of a source's base, with their field names, to choose from. */
export async function listAirtableTables(dataSource: DataSource): Promise<{ title: string; tabs: { sheetId: string; title: string; headers: string[] }[] }> {
  const { apiKey, baseId } = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);
  const [tables, bases] = await Promise.all([
    fetchTables(apiKey, baseId),
    // Only for the base's name, which the list of tables does not give.
    listAirtableBases(apiKey).catch((): AirtableBase[] => []),
  ]);
  return {
    title: bases.find((b) => b.id === baseId)?.name.trim() || 'Airtable',
    tabs: tables.map((t) => ({ sheetId: t.id, title: t.name, headers: t.fields.map((f) => f.name) })),
  };
}

/** Every row of a source's table, for imports that go through the mapping page. */
export async function readAirtableRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, AirtableCell>[] }> {
  const creds = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);
  const { fields, records } = await readTable(creds);
  // Without the fields, a column that is empty today would look like one that was deleted.
  if (!fields) throw new Error('Koora could not read this table’s fields. It may have been deleted, or the token may lack the schema.bases:read scope.');
  return {
    columns: columnsOf(fields, records),
    rows: records.flatMap((r) => {
      // A record with nothing filled in; an unticked checkbox alone does not count.
      if (Object.values(r.fields).every((v) => v == null || v === '' || v === false)) return [];
      return [raw ? Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, cellToRaw(v)])) : recordToRow(r)];
    }),
  };
}
