import { Prisma, type DataSource, type PrismaClient } from '@prisma/client';
import { buildAttributes, ensureFieldDefinitions, recordEnumValues } from '@koora/db/src/customFields';
import { employeeMatcherFor, saveEmployeeRow } from '@koora/db/src/employeeMatch';
import { readEmployeeValues, valueMeaningsFor } from '@koora/db/src/employeeValues';
import { linkManagers } from '@koora/db/src/managers';
import type { SyncResult } from '../types';

export type RawRow = Record<string, string>;

export interface SyncEmployeeRowsOptions {
  /** Used when no `externalId` mapping resolves a value for a row — e.g. a stable record ID from the source system. */
  fallbackExternalId?: (row: RawRow, index: number) => string | undefined;
  /** Formats the row reference used in error messages. Defaults to `Row <n>` (1-indexed). */
  formatRowLabel?: (index: number) => string;
}

/**
 * Shared row → Employee upsert pipeline for spreadsheet-like connectors
 * (Google Sheets, Airtable, ...). Resolves confirmed FieldMappings
 * (canonicalField -> sourceField) and upserts/creates Employee rows.
 */
export async function syncEmployeeRows(
  dataSource: DataSource,
  prisma: PrismaClient,
  rows: RawRow[],
  options: SyncEmployeeRowsOptions = {},
): Promise<SyncResult> {
  const fieldMappings = await prisma.fieldMapping.findMany({
    where: { dataSourceId: dataSource.id, confirmedByUser: true, NOT: { canonicalField: '' } },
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

  const sourceFieldFor = new Map(fieldMappings.map((fm) => [fm.canonicalField, fm.sourceField]));
  const get = (row: RawRow, canonical: string): string | undefined => {
    const sourceField = sourceFieldFor.get(canonical);
    return sourceField ? row[sourceField] : undefined;
  };

  // Columns kept as custom fields (F3.1).
  const customColumns = await ensureFieldDefinitions(prisma, {
    organisationId: dataSource.organisationId,
    entity: 'employee',
    dataSourceId: dataSource.id,
    mappings: fieldMappings,
    source: 'connector',
  });
  const customValues: Array<Record<string, string | number> | undefined> = [];

  const formatRowLabel = options.formatRowLabel ?? ((index: number) => `Row ${index + 1}`);
  // Rows update the people this source already holds (by ID, email, then name), so a sheet
  // without an ID column, or a changed mapping (F3.5), never adds everyone twice.
  const matcher = await employeeMatcherFor(prisma, dataSource.id);

  const meanings = await valueMeaningsFor(prisma, dataSource.organisationId);
  const managers = new Map<string, string | null>();

  let rowsSynced = 0;
  let rowsFailed = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    try {
      const fullName = get(row, 'fullName');
      if (!fullName?.trim()) {
        errors.push(`${formatRowLabel(i)}: missing fullName — skipped`);
        rowsFailed++;
        continue;
      }

      const attributes = customColumns.length ? buildAttributes(row, customColumns) : undefined;
      customValues.push(attributes);

      const startDate = get(row, 'startDate');
      const endDate = get(row, 'endDate');
      const { employmentType, status, unread } = readEmployeeValues({
        employmentType: get(row, 'employmentType'),
        status: get(row, 'status'),
      }, meanings);
      const sharedData = {
        organisationId: dataSource.organisationId,
        dataSourceId: dataSource.id,
        fullName: fullName.trim(),
        email: get(row, 'email') || null,
        department: get(row, 'department') || null,
        jobTitle: get(row, 'jobTitle') || null,
        level: get(row, 'level') || null,
        location: get(row, 'location') || null,
        employmentType,
        status: status ?? ('ACTIVE' as const),
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        ...(customColumns.length ? { attributes: attributes ?? Prisma.DbNull } : {}),
      };

      const externalId = get(row, 'externalId')?.trim() || options.fallbackExternalId?.(row, i);

      const id = await saveEmployeeRow(prisma, matcher, { ...sharedData, externalId: externalId || null }, unread);
      managers.set(id, get(row, 'managerId') || null);
      rowsSynced++;
    } catch (err) {
      rowsFailed++;
      errors.push(`${formatRowLabel(i)}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  await linkManagers(prisma, dataSource.id, managers);
  await recordEnumValues(prisma, dataSource.organisationId, 'employee', customColumns, customValues);

  return { rowsSynced, rowsFailed, errors };
}
