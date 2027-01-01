import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { decryptCredentials, encryptCredentials, isTableKind, listSourceTables, type SourceTable, type TableKind } from '@koora/connectors';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { addImportJob, importQueueReady, QUEUE_DOWN_MESSAGE, queueDownResponse, queueFailure } from '@/lib/queues';
import { looksLikePeopleHeaders, sheetRunWhere } from '@/lib/sheetSources';
import { countWorkbookTabs } from '@/lib/workbooks';
import { parseBody, sheetTabsSchema } from '@/lib/validation';

type Params = { params: Promise<{ id: string }> };

/** What differs between the tabs of a spreadsheet and the tables of an Airtable base. */
const KINDS: Record<TableKind, { label: string; file: string; table: string; unreadable: string; gone: string; noHeaders: string }> = {
  GOOGLE_SHEETS: {
    label: 'Google Sheets',
    file: 'spreadsheetId',
    table: 'sheetId',
    unreadable: 'Koora could not open this spreadsheet. Check that the Google account you signed in with can see it, then connect it again.',
    gone: 'One of those tabs is no longer in the spreadsheet. Open the list again.',
    noHeaders: 'has no column headers in row 1.',
  },
  AIRTABLE: {
    label: 'Airtable',
    file: 'baseId',
    table: 'tableIdOrName',
    unreadable: 'Koora could not open this base. Check that the token still works and can see it, then connect it again.',
    gone: 'One of those tables is no longer in the base. Open the list again.',
    noHeaders: 'has no fields.',
  },
};

type Credentials = Record<string, unknown>;

/** A spreadsheet or Airtable source of this organisation, or null. */
async function loadSource(id: string, organisationId: string) {
  const source = await prisma.dataSource.findUnique({ where: { id } });
  return source && source.organisationId === organisationId && isTableKind(source.kind) ? { ...source, kind: source.kind } : null;
}

/** The tables of this source's file that a source already reads, by table ID, and whether the source is set up itself. */
async function tablesInUse(source: { id: string; organisationId: string; kind: TableKind; credentials: unknown }, tables: SourceTable[]) {
  const { organisationId, kind } = source;
  const { file, table } = KINDS[kind];
  const fileId = decryptCredentials<Credentials>(source.credentials, organisationId)[file];
  const sources = await prisma.dataSource.findMany({
    where: { organisationId, kind },
    select: {
      id: true,
      name: true,
      credentials: true,
      fieldMappings: { where: { confirmedByUser: true }, take: 1, select: { id: true } },
      importRuns: { where: sheetRunWhere, take: 1, select: { id: true } },
    },
  });
  const used = new Map<SourceTable['sheetId'], string>();
  let setUp = false;
  for (const s of sources) {
    let creds: Credentials | null;
    try {
      creds = decryptCredentials<Credentials | null>(s.credentials, organisationId);
    } catch {
      // A source whose sign-in can no longer be read must not stop the others from being set up.
      continue;
    }
    if (creds?.[file] !== fileId) continue;
    let chosen = creds?.[table];
    if (chosen === undefined) {
      // A spreadsheet connected but not set up reads the first tab by default, which is nobody's choice.
      if (kind === 'AIRTABLE' || (s.fieldMappings.length === 0 && s.importRuns.length === 0)) continue;
      chosen = tables[0]?.sheetId;
    }
    // Airtable sources connected before tables could be chosen may hold the table's name.
    const match = tables.find((t) => t.sheetId === chosen || (kind === 'AIRTABLE' && t.title === chosen));
    if (match) used.set(match.sheetId, s.name);
    if (s.id === source.id) setUp = true;
  }
  return { used, setUp };
}

/** The tabs of a connected spreadsheet or tables of a base, with their columns, to choose from. */
export async function GET(_request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const source = await loadSource((await params).id, manager.organisationId);
  if (!source) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  let sheet;
  try {
    sheet = await listSourceTables(source);
  } catch (err) {
    console.error('[data-sources/tabs] could not list tabs:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: KINDS[source.kind].unreadable }, { status: 502 });
  }
  const { used } = await tablesInUse(source, sheet.tabs);
  return NextResponse.json({
    title: sheet.title,
    tabs: sheet.tabs.map((t) => ({
      sheetId: t.sheetId,
      title: t.title,
      headers: t.headers.slice(0, 30),
      people: looksLikePeopleHeaders(t.headers),
      usedBy: used.get(t.sheetId) ?? null,
    })),
  });
}

/**
 * Reads the chosen tabs or tables, each as its own data source with its own columns,
 * schedule and history. The connected source takes the first one unless it
 * already reads one. People go to the column mapping window; other data to
 * the import page, where it becomes a dataset.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const { organisationId } = manager;

  const source = await loadSource((await params).id, organisationId);
  if (!source) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const parsed = await parseBody(request, sheetTabsSchema);
  if ('error' in parsed) return parsed.error;
  const chosen = parsed.data.tabs;
  const kind = KINDS[source.kind];

  let sheet;
  try {
    sheet = await listSourceTables(source);
  } catch (err) {
    console.error('[data-sources/tabs] could not list tabs:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: KINDS[source.kind].unreadable }, { status: 502 });
  }
  const { used, setUp } = await tablesInUse(source, sheet.tabs);

  const picks = [];
  for (const c of chosen) {
    const tab = sheet.tabs.find((t) => t.sheetId === c.sheetId);
    if (!tab) return NextResponse.json({ error: kind.gone }, { status: 409 });
    if (used.has(tab.sheetId)) return NextResponse.json({ error: `"${tab.title}" is already connected.` }, { status: 409 });
    if (tab.headers.length === 0) return NextResponse.json({ error: `"${tab.title}" ${kind.noHeaders}` }, { status: 422 });
    picks.push({ ...tab, as: c.as });
  }

  // Listing the tabs may have refreshed the sign-in, so read it again before copying it.
  const { credentials } = await prisma.dataSource.findUniqueOrThrow({ where: { id: source.id }, select: { credentials: true } });
  const creds = decryptCredentials<Credentials>(credentials, organisationId);

  // Nothing is saved unless the imports can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  // Tabs set up together share a workbook (F4). Each is read by one job, which also finds the links between them.
  const { workbook: asked } = parsed.data;
  const joins = typeof asked === 'string' ? await countWorkbookTabs(organisationId, asked) : 0;
  if (typeof asked === 'string' && joins === 0) return NextResponse.json({ error: 'That workbook was not found.' }, { status: 404 });
  const workbook = asked === true ? randomUUID() : asked;

  const people: string[] = [];
  const datasets: { dataSourceId: string; importRunId: string }[] = [];
  for (const [i, pick] of picks.entries()) {
    const data = {
      name: (sheet.tabs.length === 1 ? sheet.title : `${sheet.title} – ${pick.title}`).slice(0, 120),
      credentials: encryptCredentials({ ...creds, [kind.table]: pick.sheetId }, organisationId),
    };
    const reuse = i === 0 && !setUp;
    if (reuse) {
      // Columns found on the tab it read by default are not this tab's.
      await prisma.fieldMapping.deleteMany({ where: { dataSourceId: source.id } });
    }
    const { id } = reuse
      ? await prisma.dataSource.update({ where: { id: source.id }, data, select: { id: true } })
      : await prisma.dataSource.create({ data: { ...data, organisationId, kind: source.kind, status: 'PENDING' }, select: { id: true } });

    if (pick.as === 'people' && !workbook) {
      const job = await addImportJob('detect-columns', { dataSourceId: id }).catch(queueFailure);
      if (job instanceof NextResponse) return job;
      people.push(id);
    } else {
      // The dataset is named after the tab, or the file when the tab has the name it was made with.
      const fileName = /^(sheet|table)\s*\d+$/i.test(pick.title.trim()) ? sheet.title : pick.title;
      const run = await prisma.importRun.create({
        data: { dataSourceId: id, status: 'QUEUED', startedAt: new Date(), metadata: { fileName, sheet: true, ...(workbook ? { workbook, position: joins + i, as: pick.as } : {}) } },
        select: { id: true },
      });
      const job = workbook ? null : await addImportJob('parse-import', { importRunId: run.id, organisationId }).catch(queueFailure);
      if (job instanceof NextResponse) {
        await prisma.importRun.update({ where: { id: run.id }, data: { status: 'FAILED', completedAt: new Date(), errorLog: [QUEUE_DOWN_MESSAGE] } });
        return job;
      }
      datasets.push({ dataSourceId: id, importRunId: run.id });
    }
    await audit(manager, reuse ? 'source.update' : 'source.connect', { type: 'source', id, label: data.name }, {
      kind: kind.label,
      as: pick.as,
    });
  }

  if (workbook) {
    const job = await addImportJob('parse-workbook', { workbookId: workbook, organisationId }).catch(queueFailure);
    if (job instanceof NextResponse) {
      await prisma.importRun.updateMany({
        where: { id: { in: datasets.map((d) => d.importRunId) } },
        data: { status: 'FAILED', completedAt: new Date(), errorLog: [QUEUE_DOWN_MESSAGE] },
      });
      return job;
    }
    return NextResponse.json({ people, datasets, workbook });
  }
  return NextResponse.json({ people, datasets });
}
