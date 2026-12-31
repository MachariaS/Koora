import type { DataSource, PrismaClient } from '@prisma/client';
import type { ConnectorAdapter, ConnectionResult, DetectColumnsResult, SyncResult } from '../types';
import { syncEmployeeRows, type RawRow } from '../lib/employeeSync';
import { decryptCredentials } from '../lib/credentials';
import { findTemplate, keepTemplateFields } from '../templates';
import { checkPublicUrl, safeGet, SafeFetchError, type SafeResponse } from '../lib/safeFetch';

// ── Settings ──────────────────────────────────────────────────────────────────

export type RestAuth =
  | { type: 'none' }
  /** A key sent in a header, such as X-API-Key. */
  | { type: 'header'; name: string; value: string }
  /** Several headers, for a ready-made template whose system needs more than one key. */
  | { type: 'headers'; headers: Record<string, string> }
  /** A key sent in the address, such as ?api_key=. */
  | { type: 'query'; name: string; value: string }
  | { type: 'bearer'; token: string }
  | { type: 'basic'; username: string; password: string };

export type RestPagination =
  | { type: 'none' }
  /** ?page=1, ?page=2, … until a page comes back short or empty. */
  | { type: 'page'; param: string; start: number; sizeParam?: string; size?: number }
  /** ?offset=0&limit=100, ?offset=100&limit=100, … */
  | { type: 'offset'; offsetParam: string; limitParam: string; limit: number }
  /** A value in the answer, sent back as a parameter to get the next page. */
  | { type: 'cursor'; param: string; cursorPath: string }
  /** The next page's address, from the answer or, without a path, from the Link header. */
  | { type: 'next'; nextPath?: string };

export interface RestApiCredentials {
  url: string;
  auth: RestAuth;
  /** Where the list of rows is in the answer, such as data.items. Empty when the answer is the list. */
  rowsPath: string;
  pagination: RestPagination;
  /** The ready-made template these settings came from (F12): only the columns it names are ever kept. */
  template?: string;
}

export type RestCell = string | number | boolean | null;

/** A setting that does not work with the API, said so that it can be fixed. */
export class RestApiError extends Error {
  /** Places in the answer that hold a list of rows, when the path given does not. */
  suggestions: string[];
  constructor(message: string, suggestions: string[] = []) {
    super(message);
    this.suggestions = suggestions;
  }
}

export const MAX_PAGES = 500;
// Matches MAX_DATASET_IMPORT_ROWS in @koora/db.
export const MAX_ROWS = 50_000;
const MAX_COLUMNS = 300;
const NEST_DEPTH = 3;
const PAGE_DELAY_MS = 100;
const RATE_WAITS = 3;
const MAX_WAIT_S = 30;

export interface RestDeps {
  get: (url: URL, headers: Record<string, string>) => Promise<SafeResponse>;
  wait: (ms: number) => Promise<void>;
}

const defaultDeps: RestDeps = {
  get: (url, headers) => safeGet(url, headers),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};

// ── The answer ────────────────────────────────────────────────────────────────

function pathParts(path: string): string[] {
  return path
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
}

/** The value at a dot path such as data.items or results[0].rows; the whole answer for an empty path. */
export function valueAt(data: unknown, path: string): unknown {
  let value = data;
  for (const part of pathParts(path)) {
    if (value == null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v);

/** Paths in an answer that hold a list of objects, nearest first. */
export function findRowPaths(data: unknown, max = 8): string[] {
  const found: string[] = [];
  let level: [string, unknown][] = [['', data]];
  for (let depth = 0; depth <= 4 && level.length > 0 && found.length < max; depth++) {
    const next: [string, unknown][] = [];
    for (const [path, value] of level) {
      if (Array.isArray(value)) {
        if (value.some(isObject)) found.push(path);
      } else if (isObject(value)) {
        for (const [key, child] of Object.entries(value)) next.push([path ? `${path}.${key}` : key, child]);
      }
    }
    level = next;
  }
  return found.slice(0, max);
}

/** The list of rows on one page of the answer. */
export function rowsAt(data: unknown, rowsPath: string): Record<string, unknown>[] {
  const value = valueAt(data, rowsPath);
  if (Array.isArray(value)) return value.map((v) => (isObject(v) ? v : { value: v }));
  const where = rowsPath.trim() ? `"${rowsPath.trim()}"` : 'the top of the answer';
  throw new RestApiError(`There is no list of rows at ${where}.`, findRowPaths(data));
}

/** Nested fields as one column each, such as address.city, a few levels deep. */
export function flattenRow(row: Record<string, unknown>, prefix = '', depth = 0, out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [key, value] of Object.entries(row)) {
    const name = `${prefix}${key}`;
    if (isObject(value) && depth < NEST_DEPTH - 1 && Object.keys(value).length > 0) flattenRow(value, `${name}.`, depth + 1, out);
    else out[name] = value;
  }
  return out;
}

function cellToString(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(cellToString).filter(Boolean).join(', ');
  if (isObject(value)) {
    // A tag, a person, an option: shown by its name.
    for (const key of ['name', 'title', 'label', 'value', 'id']) {
      const v = value[key];
      if (typeof v === 'string' || typeof v === 'number') return String(v);
    }
    return JSON.stringify(value);
  }
  return String(value);
}

/** Numbers and true/false as they are, for a dataset; anything else as text. */
function cellToRaw(value: unknown): RestCell {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.length === 1) return cellToRaw(value[0]);
  return cellToString(value).trim() || null;
}

/** Column names in the order first seen. */
function columnsOf(rows: Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.size >= MAX_COLUMNS) return [...seen];
      seen.add(key);
    }
  }
  return [...seen];
}

// ── Requests ──────────────────────────────────────────────────────────────────

function headersFor(auth: RestAuth): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'Koora/1.0 (+https://koorahr.me)' };
  if (auth.type === 'header') headers[auth.name] = auth.value;
  if (auth.type === 'headers') Object.assign(headers, auth.headers);
  if (auth.type === 'bearer') headers.authorization = `Bearer ${auth.token}`;
  if (auth.type === 'basic') headers.authorization = `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}`;
  return headers;
}

/** The next page's address from a Link header, if it has one. */
export function linkNext(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;(.*)/.exec(part.trim());
    if (match && /rel\s*=\s*"?([^";]*\s)?next(\s[^";]*)?"?/i.test(match[2]!)) return match[1]!;
  }
  return null;
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403) return `The API refused the sign-in (${status}). Check the key or token and what it can read.`;
  if (status === 404) return 'The API says there is nothing at that address (404). Check the address.';
  if (status === 429) return 'The API asked Koora to slow down (429) too many times. Try again later.';
  if (status >= 300 && status < 400) return `The API sent Koora to another address (${status}). Use the address it sends you to.`;
  if (status >= 500) return `The API had a problem of its own (${status}). Try again later.`;
  return `The API answered with an error (${status}).`;
}

/** Seconds a 429 or 503 asks to wait, or null when it does not say. */
function retryAfter(res: SafeResponse): number | null {
  const header = res.headers['retry-after'];
  if (!header) return res.status === 429 ? 5 : null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : null;
}

async function getJson(url: URL, creds: RestApiCredentials, deps: RestDeps): Promise<{ data: unknown; res: SafeResponse }> {
  const target = new URL(url);
  if (creds.auth.type === 'query') target.searchParams.set(creds.auth.name, creds.auth.value);
  const headers = headersFor(creds.auth);

  for (let waits = 0; ; waits++) {
    const res = await deps.get(target, headers);
    if (res.status === 429 || res.status === 503) {
      const seconds = retryAfter(res);
      if (seconds !== null && seconds <= MAX_WAIT_S && waits < RATE_WAITS) {
        await deps.wait(seconds * 1000);
        continue;
      }
    }
    if (res.status < 200 || res.status >= 300) throw new RestApiError(statusMessage(res.status));
    try {
      return { data: JSON.parse(res.body), res };
    } catch {
      throw new RestApiError('The API did not answer with JSON.');
    }
  }
}

/** The address of the first page, with the paging parameters set. */
function firstPage(creds: RestApiCredentials): URL {
  const url = checkPublicUrl(creds.url);
  const p = creds.pagination;
  if (p.type === 'page') {
    url.searchParams.set(p.param, String(p.start));
    if (p.sizeParam && p.size) url.searchParams.set(p.sizeParam, String(p.size));
  }
  if (p.type === 'offset') {
    url.searchParams.set(p.offsetParam, '0');
    url.searchParams.set(p.limitParam, String(p.limit));
  }
  return url;
}

/** The address of the page after this one, or null on the last page. */
function nextPage(creds: RestApiCredentials, url: URL, data: unknown, res: SafeResponse, count: number, pageNumber: number): URL | null {
  const p = creds.pagination;
  if (p.type === 'none' || count === 0) return null;
  if (p.type === 'page') {
    if (p.size && count < p.size) return null;
    const next = new URL(url);
    next.searchParams.set(p.param, String(p.start + pageNumber + 1));
    return next;
  }
  if (p.type === 'offset') {
    if (count < p.limit) return null;
    const next = new URL(url);
    next.searchParams.set(p.offsetParam, String(Number(url.searchParams.get(p.offsetParam) ?? 0) + count));
    return next;
  }
  if (p.type === 'cursor') {
    const cursor = valueAt(data, p.cursorPath);
    if (cursor == null || cursor === '' || cursor === false) return null;
    if (typeof cursor !== 'string' && typeof cursor !== 'number') {
      throw new RestApiError(`The value at "${p.cursorPath}" is not a cursor Koora can send back.`);
    }
    const next = new URL(url);
    next.searchParams.set(p.param, String(cursor));
    return next;
  }
  const link = p.nextPath?.trim() ? valueAt(data, p.nextPath) : linkNext(res.headers.link);
  if (link == null || link === '') return null;
  if (typeof link !== 'string') throw new RestApiError(`The value at "${p.nextPath}" is not an address.`);
  let next: URL;
  try {
    next = new URL(link, url);
  } catch {
    throw new RestApiError('The next page’s address could not be read.');
  }
  // The sign-in goes with every request, so it must never go to another site.
  if (next.origin !== url.origin) throw new RestApiError('The next page is on another site, so Koora did not follow it.');
  return next;
}

/** The rows of every page, or of the first `limit` rows or first page, each flattened to one column a field. */
export async function readRestPages(
  creds: RestApiCredentials,
  limit: number | null = null,
  deps: RestDeps = defaultDeps,
  firstPageOnly = false,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let previous: string | null = null;
  let url: URL | null = firstPage(creds);
  const template = findTemplate(creds.template);
  // Without its template there is no saying which columns are safe to keep.
  if (creds.template && !template) throw new RestApiError('Koora no longer has the settings for this system. Contact support.');

  for (let page = 0; url; page++) {
    if (page >= MAX_PAGES) throw new RestApiError(`The API has more than ${MAX_PAGES} pages. Ask for bigger pages, or for fewer rows.`);
    // An API that ignores the paging parameters gives the same page forever.
    if (seen.has(url.href)) break;
    seen.add(url.href);
    if (page > 0) await deps.wait(PAGE_DELAY_MS);

    const { data, res } = await getJson(url, creds, deps);
    const pageRows = rowsAt(data, creds.rowsPath);
    const body = JSON.stringify(pageRows);
    if (page > 0 && body === previous) break;
    previous = body;

    rows.push(...pageRows.map((r) => (template ? keepTemplateFields(flattenRow(r), template) : flattenRow(r))));
    if (limit !== null && rows.length >= limit) return rows.slice(0, limit);
    if (firstPageOnly) return rows;
    if (rows.length > MAX_ROWS) throw new RestApiError(`The API has more than ${MAX_ROWS.toLocaleString('en')} rows, more than Koora reads from one source.`);
    url = nextPage(creds, url, data, res, pageRows.length, page);
  }
  return rows;
}

/** Fails with a message a person can act on; anything unexpected becomes a general one. */
function explain(err: unknown): RestApiError {
  if (err instanceof RestApiError) return err;
  if (err instanceof SafeFetchError) return new RestApiError(err.message);
  return new RestApiError('Koora could not read the API.');
}

/** The first page, to check the settings before the source is saved. */
export async function previewRestApi(creds: RestApiCredentials, deps: RestDeps = defaultDeps): Promise<{ columns: string[]; sampleRows: RawRow[] }> {
  let rows: Record<string, unknown>[];
  try {
    // The first page as a sync asks for it, paging parameters included.
    rows = await readRestPages(creds, 20, deps, true);
  } catch (err) {
    throw explain(err);
  }
  if (rows.length === 0) throw new RestApiError('The API answered, but the list of rows is empty. Koora needs at least one row to find the columns.');
  return { columns: columnsOf(rows), sampleRows: rows.slice(0, 3).map(toStrings) };
}

function toStrings(row: Record<string, unknown>): RawRow {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, cellToString(v)]));
}

function credentialsOf(dataSource: DataSource): RestApiCredentials {
  return decryptCredentials<RestApiCredentials>(dataSource.credentials, dataSource.organisationId);
}

/** Every row the API gives, for imports that go through the mapping page. */
export async function readRestApiRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, RestCell>[] }> {
  let rows: Record<string, unknown>[];
  try {
    rows = await readRestPages(credentialsOf(dataSource));
  } catch (err) {
    throw explain(err);
  }
  return toTable(rows, raw);
}

/**
 * Flattened rows as a table: every row has every column, so a field an API
 * leaves out when empty is not mistaken for a missing column. Empty rows go.
 */
export function toTable(rows: Record<string, unknown>[], raw: boolean): { columns: string[]; rows: Record<string, RestCell>[] } {
  const columns = columnsOf(rows);
  return {
    columns,
    rows: rows.flatMap((r) => {
      if (Object.values(r).every((v) => v == null || v === '')) return [];
      return [Object.fromEntries(columns.map((c) => [c, raw ? cellToRaw(r[c]) : cellToString(r[c])]))];
    }),
  };
}

// ── Connector ─────────────────────────────────────────────────────────────────

export const restApiConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    try {
      await previewRestApi(credentials as RestApiCredentials);
      return { success: true, credentials };
    } catch (err) {
      return { success: false, error: explain(err).message };
    }
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    try {
      await previewRestApi(credentials as RestApiCredentials);
      return true;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    let rows: RawRow[];
    try {
      rows = (await readRestApiRows(dataSource, false)).rows as RawRow[];
    } catch (err) {
      return { rowsSynced: 0, rowsFailed: 0, errors: [`Failed to read the API: ${explain(err).message}`] };
    }
    return syncEmployeeRows(dataSource, prisma, rows, {
      // Most APIs give each record an ID, which keeps a person the same person between syncs.
      fallbackExternalId: (row) => row.id || row.uuid || undefined,
    });
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // The key or token belongs to the API's own account: nothing to revoke from here.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    return previewRestApi(credentialsOf(dataSource));
  },
};
