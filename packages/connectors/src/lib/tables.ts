import type { DataSource } from '@prisma/client';
import { listAirtableTables, readAirtableRows } from '../connectors/airtable';
import { listSpreadsheetTabs, readSheetRows } from '../connectors/googleSheets';

/** Kinds that hold several tables: the tabs of a spreadsheet, the tables of a base. */
export const TABLE_KINDS = ['GOOGLE_SHEETS', 'AIRTABLE'] as const;
export type TableKind = (typeof TABLE_KINDS)[number];

export function isTableKind(kind: string): kind is TableKind {
  return (TABLE_KINDS as readonly string[]).includes(kind);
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

/** Every row of the tab or table a source reads. `raw` gives plain numbers, which a dataset needs. */
export async function readSourceRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, string | number | boolean | null>[] }> {
  return dataSource.kind === 'AIRTABLE' ? readAirtableRows(dataSource, raw) : readSheetRows(dataSource, raw);
}
