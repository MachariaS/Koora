import type { DataSource } from '@prisma/client';
import { listAirtableTables, readAirtableRows } from '../connectors/airtable';
import { listSpreadsheetTabs, readSheetRows } from '../connectors/googleSheets';
import { readRestApiRows } from '../connectors/restApi';
import { readPushApiRows } from '../connectors/pushApi';

/** Kinds that hold several tables: the tabs of a spreadsheet, the tables of a base. */
export const TABLE_KINDS = ['GOOGLE_SHEETS', 'AIRTABLE'] as const;
export type TableKind = (typeof TABLE_KINDS)[number];

export function isTableKind(kind: string): kind is TableKind {
  return (TABLE_KINDS as readonly string[]).includes(kind);
}

/**
 * Kinds whose rows are read whole and mapped on the import page when they hold
 * other data than people: a chosen tab or table, or the list a REST API gives.
 */
export const ROW_SOURCE_KINDS = [...TABLE_KINDS, 'REST_API', 'PUSH_API'] as const;
export type RowSourceKind = (typeof ROW_SOURCE_KINDS)[number];

export function isRowSourceKind(kind: string): kind is RowSourceKind {
  return (ROW_SOURCE_KINDS as readonly string[]).includes(kind);
}

export interface SourceTable {
  /** Google's number for a tab, or Airtable's ID for a table. */
  sheetId: number | string;
  title: string;
  headers: string[];
}

/** The tabs or tables a connected source can read, and the name of the file they are in. */
export async function listSourceTables(dataSource: DataSource): Promise<{ title: string; tabs: SourceTable[] }> {
  return dataSource.kind === 'AIRTABLE' ? listAirtableTables(dataSource) : listSpreadsheetTabs(dataSource);
}

/** Every row of the tab, table or API a source reads. `raw` gives plain numbers, which a dataset needs. */
export async function readSourceRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, string | number | boolean | null>[] }> {
  if (dataSource.kind === 'REST_API') return readRestApiRows(dataSource, raw);
  if (dataSource.kind === 'PUSH_API') return readPushApiRows(dataSource, raw);
  return dataSource.kind === 'AIRTABLE' ? readAirtableRows(dataSource, raw) : readSheetRows(dataSource, raw);
}
