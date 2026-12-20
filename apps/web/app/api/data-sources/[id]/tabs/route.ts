import { NextRequest, NextResponse } from 'next/server';
import { decryptCredentials, encryptCredentials, listSpreadsheetTabs, type GoogleSheetsCredentials } from '@koora/connectors';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { looksLikePeopleHeaders, sheetRunWhere } from '@/lib/sheetSources';
import { parseBody, sheetTabsSchema } from '@/lib/validation';

type Params = { params: Promise<{ id: string }> };

const UNREADABLE =
  'Koora could not open this spreadsheet. Check that the Google account you signed in with can see it, then connect it again.';

/** A Google Sheets source of this organisation, or null. */
async function loadSource(id: string, organisationId: string) {
  const source = await prisma.dataSource.findUnique({ where: { id } });
  return source && source.organisationId === organisationId && source.kind === 'GOOGLE_SHEETS' ? source : null;
}

/** The tabs of this spreadsheet that a source already reads, by tab ID, and whether `sourceId` is set up itself. */
async function tabsInUse(organisationId: string, sourceId: string, spreadsheetId: string, firstTab: number | undefined) {
  const sources = await prisma.dataSource.findMany({
    where: { organisationId, kind: 'GOOGLE_SHEETS' },
    select: {
      id: true,
      name: true,
      credentials: true,
      fieldMappings: { where: { confirmedByUser: true }, take: 1, select: { id: true } },
      importRuns: { where: sheetRunWhere, take: 1, select: { id: true } },
    },
  });
  const used = new Map<number, string>();
  let setUp = false;
  for (const s of sources) {
    let creds: GoogleSheetsCredentials | null;
    try {
      creds = decryptCredentials<GoogleSheetsCredentials | null>(s.credentials, organisationId);
    } catch {
      // A source whose sign-in can no longer be read must not stop the others from being set up.
      continue;
    }
    if (creds?.spreadsheetId !== spreadsheetId) continue;
    // A source connected but not set up reads the first tab by default, which is nobody's choice.
    if (creds.sheetId === undefined && s.fieldMappings.length === 0 && s.importRuns.length === 0) continue;
    const tab = creds.sheetId ?? firstTab;
    if (tab !== undefined) used.set(tab, s.name);
    if (s.id === sourceId) setUp = true;
  }
  return { used, setUp };
}

/** The tabs of a connected spreadsheet, with their column headers, to choose from. */
export async function GET(_request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const source = await loadSource((await params).id, manager.organisationId);
  if (!source) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  let sheet;
  try {
    sheet = await listSpreadsheetTabs(source);
  } catch (err) {
    console.error('[data-sources/tabs] could not list tabs:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: UNREADABLE }, { status: 502 });
  }
  const { used } = await tabsInUse(manager.organisationId, source.id, sheet.spreadsheetId, sheet.tabs[0]?.sheetId);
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
 * Reads the chosen tabs, each as its own data source with its own columns,
 * schedule and history. The connected source takes the first one unless it
 * already reads a tab. People go to the column mapping window; other data to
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

  let sheet;
  try {
    sheet = await listSpreadsheetTabs(source);
  } catch (err) {
    console.error('[data-sources/tabs] could not list tabs:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: UNREADABLE }, { status: 502 });
  }
  const { used, setUp } = await tabsInUse(organisationId, source.id, sheet.spreadsheetId, sheet.tabs[0]?.sheetId);

  const picks = [];
  for (const c of chosen) {
    const tab = sheet.tabs.find((t) => t.sheetId === c.sheetId);
    if (!tab) return NextResponse.json({ error: 'One of those tabs is no longer in the spreadsheet. Open the list again.' }, { status: 409 });
    if (used.has(tab.sheetId)) return NextResponse.json({ error: `"${tab.title}" is already connected.` }, { status: 409 });
    if (tab.headers.length === 0) return NextResponse.json({ error: `"${tab.title}" has no column headers in row 1.` }, { status: 422 });
    picks.push({ ...tab, as: c.as });
  }

  // Listing the tabs may have refreshed the sign-in, so read it again before copying it.
  const { credentials } = await prisma.dataSource.findUniqueOrThrow({ where: { id: source.id }, select: { credentials: true } });
  const creds = decryptCredentials<GoogleSheetsCredentials>(credentials, organisationId);

  const people: string[] = [];
  const datasets: { dataSourceId: string; importRunId: string }[] = [];
  for (const [i, pick] of picks.entries()) {
    const data = {
      name: (sheet.tabs.length === 1 ? sheet.title : `${sheet.title} – ${pick.title}`).slice(0, 120),
      credentials: encryptCredentials({ ...creds, sheetId: pick.sheetId }, organisationId),
    };
    const reuse = i === 0 && !setUp;
    if (reuse) {
      // Columns found on the tab it read by default are not this tab's.
      await prisma.fieldMapping.deleteMany({ where: { dataSourceId: source.id } });
    }
    const { id } = reuse
      ? await prisma.dataSource.update({ where: { id: source.id }, data, select: { id: true } })
      : await prisma.dataSource.create({ data: { ...data, organisationId, kind: 'GOOGLE_SHEETS', status: 'PENDING' }, select: { id: true } });

    if (pick.as === 'people') {
      await getImportQueue().add('detect-columns', { dataSourceId: id }, IMPORT_JOB_OPTIONS);
      people.push(id);
    } else {
      // The dataset is named after the tab, or the spreadsheet when the tab has Google's own name.
      const fileName = /^sheet\s*\d+$/i.test(pick.title.trim()) ? sheet.title : pick.title;
      const run = await prisma.importRun.create({
        data: { dataSourceId: id, status: 'QUEUED', startedAt: new Date(), metadata: { fileName, sheet: true } },
        select: { id: true },
      });
      await getImportQueue().add('parse-import', { importRunId: run.id, organisationId }, IMPORT_JOB_OPTIONS);
      datasets.push({ dataSourceId: id, importRunId: run.id });
    }
    await audit(manager, reuse ? 'source.update' : 'source.connect', { type: 'source', id, label: data.name }, {
      kind: 'Google Sheets',
      as: pick.as,
    });
  }

  return NextResponse.json({ people, datasets });
}
