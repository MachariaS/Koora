import type { Job } from 'bullmq';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { buildAttributes, employeeMatcherFor, ensureFieldDefinitions, prisma, recordActivation, recordEnumValues, saveEmployeeRow } from '@koora/db';
import { Prisma } from '@prisma/client';
import { readImportFile } from '@koora/storage';
import type { EmploymentType, EmployeeStatus } from '@prisma/client';
import type { DatasetTarget } from '@koora/db';
import { processDatasetImport } from './processDatasetImport.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ProcessImportJobData {
  importRunId: string;
}

type RawRow = Record<string, string | number | boolean | null | undefined>;

interface CanonicalEmployee {
  fullName?: string;
  email?: string;
  department?: string;
  jobTitle?: string;
  level?: string;
  employmentType?: EmploymentType;
  status?: EmployeeStatus;
  startDate?: Date;
  endDate?: Date;
  location?: string;
  externalId?: string;
  managerId?: string;
}

// ── Enum normalisers ──────────────────────────────────────────────────────────

const EMPLOYMENT_TYPE_MAP: Record<string, EmploymentType> = {
  full_time: 'FULL_TIME',
  'full-time': 'FULL_TIME',
  fulltime: 'FULL_TIME',
  'full time': 'FULL_TIME',
  ft: 'FULL_TIME',
  part_time: 'PART_TIME',
  'part-time': 'PART_TIME',
  parttime: 'PART_TIME',
  'part time': 'PART_TIME',
  pt: 'PART_TIME',
  contractor: 'CONTRACTOR',
  contract: 'CONTRACTOR',
  intern: 'INTERN',
  internship: 'INTERN',
};

const EMPLOYEE_STATUS_MAP: Record<string, EmployeeStatus> = {
  active: 'ACTIVE',
  inactive: 'INACTIVE',
  terminated: 'INACTIVE',
  'on leave': 'ON_LEAVE',
  on_leave: 'ON_LEAVE',
  leave: 'ON_LEAVE',
};

function toEmploymentType(v: string): EmploymentType | undefined {
  return EMPLOYMENT_TYPE_MAP[v.toLowerCase().trim()];
}

function toEmployeeStatus(v: string): EmployeeStatus | undefined {
  return EMPLOYEE_STATUS_MAP[v.toLowerCase().trim()];
}

function toDate(v: string | number | boolean | null | undefined): Date | undefined {
  if (v == null || v === '') return undefined;
  // xlsx returns dates as numbers (serial date)
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return new Date(d.y, d.m - 1, d.d);
  }
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? undefined : d;
}

function toString(v: string | number | boolean | null | undefined): string | undefined {
  if (v == null || v === '') return undefined;
  return String(v).trim() || undefined;
}

// ── File parsers ──────────────────────────────────────────────────────────────

function parseCsvFull(content: string): RawRow[] {
  const result = Papa.parse<RawRow>(content, { header: true, skipEmptyLines: true });
  return result.data;
}

function parseXlsxFull(data: Buffer): RawRow[] {
  const workbook = XLSX.read(data, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName ?? ''];
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json<RawRow>(sheet, { defval: null });
}

// ── Row mapper ────────────────────────────────────────────────────────────────

function mapRow(
  row: RawRow,
  columnMap: Map<string, string>, // sourceField → canonicalField
): CanonicalEmployee {
  const emp: CanonicalEmployee = {};

  for (const [srcField, canonField] of columnMap) {
    const raw = row[srcField];
    switch (canonField) {
      case 'fullName':       emp.fullName       = toString(raw); break;
      case 'email':          emp.email          = toString(raw); break;
      case 'department':     emp.department     = toString(raw); break;
      case 'jobTitle':       emp.jobTitle       = toString(raw); break;
      case 'level':          emp.level          = toString(raw); break;
      case 'location':       emp.location       = toString(raw); break;
      case 'externalId':     emp.externalId     = toString(raw); break;
      case 'employmentType':
        if (raw != null) emp.employmentType = toEmploymentType(String(raw));
        break;
      case 'status':
        if (raw != null) emp.status = toEmployeeStatus(String(raw));
        break;
      case 'startDate':      emp.startDate = toDate(raw); break;
      case 'endDate':        emp.endDate   = toDate(raw); break;
    }
  }

  return emp;
}

// ── Job processor ─────────────────────────────────────────────────────────────

export async function processImportProcessor(job: Job<ProcessImportJobData>): Promise<void> {
  const { importRunId } = job.data;

  await prisma.importRun.update({
    where: { id: importRunId },
    data: { status: 'PROCESSING' },
  });

  const importRun = await prisma.importRun.findUnique({
    where: { id: importRunId },
    include: {
      dataSource: {
        include: {
          fieldMappings: { where: { confirmedByUser: true, NOT: { canonicalField: '' } } },
          organisation: { select: { id: true } },
        },
      },
    },
  });

  if (!importRun) throw new Error(`ImportRun ${importRunId} not found`);

  const meta = (importRun.metadata ?? {}) as { fileKey?: string; ext?: string; datasetTarget?: DatasetTarget };
  const fileKey = meta.fileKey;
  if (!fileKey) throw new Error('No fileKey in ImportRun metadata');

  const { dataSource } = importRun;
  const organisationId = dataSource.organisation.id;

  // A file the user chose to import as a custom dataset (F3.2).
  if (meta.datasetTarget) {
    const file = await readImportFile(fileKey);
    const xlsx = meta.ext === 'xlsx' || fileKey.endsWith('.xlsx');
    return processDatasetImport({
      importRunId,
      organisationId,
      dataSourceId: dataSource.id,
      target: meta.datasetTarget,
      rows: xlsx ? parseXlsxFull(file) : parseCsvFull(file.toString('utf-8')),
    });
  }

  // Build sourceField → canonicalField lookup
  const columnMap = new Map<string, string>(
    dataSource.fieldMappings
      .filter((fm) => fm.canonicalField)
      .map((fm) => [fm.sourceField, fm.canonicalField]),
  );

  // Columns kept as custom fields (F3.1). Their values go to `attributes`.
  const customColumns = await ensureFieldDefinitions(prisma, {
    organisationId,
    entity: 'employee',
    dataSourceId: dataSource.id,
    mappings: dataSource.fieldMappings,
  });
  const customValues: Array<Record<string, string | number> | undefined> = [];

  const data = await readImportFile(fileKey);
  const isXlsx = meta.ext === 'xlsx' || fileKey.endsWith('.xlsx');
  const rows = isXlsx ? parseXlsxFull(data) : parseCsvFull(data.toString('utf-8'));

  // Rows update the people this source already holds (by ID, email, then name), so
  // reading the file again after its mapping changed (F3.5) never adds everyone twice.
  const matcher = await employeeMatcherFor(prisma, dataSource.id);

  let rowsProcessed = 0;
  let rowsFailed = 0;
  const errorLog: { row: number; error: string }[] = [];

  for (let i = 0; i < rows.length; i++) {
    const rowNum = i + 2; // 1-indexed, +1 for header
    try {
      const emp = mapRow(rows[i], columnMap);

      if (!emp.fullName?.trim()) {
        throw new Error('Missing required field: fullName');
      }

      // xlsx gives dates as serial numbers; read them the way core dates are read.
      const raw: RawRow = { ...rows[i] };
      for (const c of customColumns) {
        if (c.type === 'date' && typeof raw[c.sourceField] === 'number') {
          raw[c.sourceField] = toDate(raw[c.sourceField])?.toISOString() ?? null;
        }
      }
      const attributes = customColumns.length ? buildAttributes(raw, customColumns) : undefined;
      customValues.push(attributes);

      const sharedData = {
        organisationId,
        dataSourceId: dataSource.id,
        fullName: emp.fullName,
        // The file is the source of truth: a column no longer mapped clears the field (F3.5).
        email: emp.email ?? null,
        department: emp.department ?? null,
        jobTitle: emp.jobTitle ?? null,
        level: emp.level ?? null,
        location: emp.location ?? null,
        employmentType: emp.employmentType ?? null,
        status: emp.status ?? 'ACTIVE',
        startDate: emp.startDate ?? null,
        endDate: emp.endDate ?? null,
        // Only touched when the source has custom columns, so older imports keep theirs.
        ...(customColumns.length ? { attributes: attributes ?? Prisma.DbNull } : {}),
      };

      await saveEmployeeRow(prisma, matcher, { ...sharedData, externalId: emp.externalId ?? null });

      rowsProcessed++;
    } catch (err) {
      rowsFailed++;
      errorLog.push({
        row: rowNum,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  }

  await recordEnumValues(prisma, organisationId, 'employee', customColumns, customValues);

  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      status: rowsFailed === rows.length && rows.length > 0 ? 'FAILED' : 'COMPLETE',
      rowsTotal: rows.length,
      rowsProcessed,
      rowsFailed,
      completedAt: new Date(),
      ...(errorLog.length > 0 && { errorLog }),
    },
  });

  if (rowsProcessed > 0) {
    await recordActivation(prisma, organisationId, 'IMPORT_COMPLETED');
  }

  // Mark DataSource as active
  await prisma.dataSource.update({
    where: { id: dataSource.id },
    data: { status: 'ACTIVE', lastSyncedAt: new Date() },
  });

  console.log(
    `[processImport] ${importRunId}: ${rowsProcessed}/${rows.length} rows imported, ${rowsFailed} failed`,
  );
}
