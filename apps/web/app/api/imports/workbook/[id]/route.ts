import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { addImportJob, importQueueReady, QUEUE_DOWN_MESSAGE, queueDownResponse, queueFailure } from '@/lib/queues';
import { parseBody, workbookChangeSchema, workbookImportSchema } from '@/lib/validation';
import { claimTab, describeWorkbook, inKoora, loadWorkbook, savePlan, setTabLink, tabsToImport } from '@/lib/workbooks';

type Params = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: 'Workbook not found.' }, { status: 404 });

/** Every tab of a workbook: what it holds, its rows, what needs a decision and how its import is going (F4). */
export async function GET(_request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const runs = await loadWorkbook(manager.organisationId, (await params).id);
  if (runs.length === 0) return notFound();
  return NextResponse.json({ tabs: describeWorkbook(runs, await inKoora(manager.organisationId)) });
}

/** Changes what one tab holds, leaves it out, or turns a link on or off. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const parsed = await parseBody(request, workbookChangeSchema);
  if ('error' in parsed) return parsed.error;
  const change = parsed.data;

  const { id } = await params;
  const run = (await loadWorkbook(manager.organisationId, id)).find((r) => r.id === change.importRunId);
  if (!run) return notFound();
  if (run.status !== 'MAPPED_PENDING') return NextResponse.json({ error: 'This tab is being read or imported, so it cannot be changed now.' }, { status: 409 });

  if ('link' in change) {
    if (!(await setTabLink(run, change.link, change.on))) return NextResponse.json({ error: 'That link was not suggested.' }, { status: 422 });
  } else {
    const { as } = change;
    const plan = run.metadata.plan;
    // Leaving a tab out keeps its setup, for when it is put back.
    const saved = await savePlan(run, as === 'skip' ? { ...plan, skip: true } : plan?.as === as ? { ...plan, skip: false } : { as });
    if (!saved.ok) return saved;
  }
  const runs = await loadWorkbook(manager.organisationId, id);
  return NextResponse.json({ tabs: describeWorkbook(runs, await inKoora(manager.organisationId)) });
}

/** Imports every tab that is ready or failed before, in order; with `again`, the finished ones too. */
export async function POST(request: NextRequest, { params }: Params) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const parsed = await parseBody(request, workbookImportSchema);
  if ('error' in parsed) return parsed.error;

  const { organisationId } = manager;
  const { id } = await params;
  const [runs, held] = await Promise.all([loadWorkbook(organisationId, id), inKoora(organisationId)]);
  if (runs.length === 0) return notFound();

  const tabs = describeWorkbook(runs, held);
  if (tabs.some((t) => t.state === 'reading' || t.state === 'waiting' || t.state === 'importing')) {
    return NextResponse.json({ error: 'Some tabs are still being read or imported. Try again when they finish.' }, { status: 409 });
  }
  const undecided = tabs.filter((t) => t.decision);
  if (undecided.length) {
    return NextResponse.json({ error: `${undecided.map((t) => t.title).join(', ')}: settle what is marked first, or leave the tab out.` }, { status: 422 });
  }
  const wanted = tabsToImport(runs, parsed.data.again ?? false);
  if (wanted.length === 0) return NextResponse.json({ error: 'There is nothing left to import.' }, { status: 409 });

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const claimed: string[] = [];
  const unprepared: string[] = [];
  for (const run of wanted) {
    try {
      if (await claimTab(run, { organisationId, userId: manager.id })) claimed.push(run.id);
    } catch (err) {
      // The tabs claimed so far still go ahead; this one stays as it was.
      console.error('[imports/workbook] could not prepare a tab:', err instanceof Error ? err.message : err);
      unprepared.push(run.metadata.fileName ?? run.dataSource.name);
    }
  }
  if (claimed.length === 0) {
    return NextResponse.json({ error: unprepared.length ? 'Koora could not prepare these tabs. Try again.' : 'This import has already started.' }, { status: unprepared.length ? 500 : 409 });
  }

  const job = await addImportJob('import-workbook', { workbookId: id, organisationId, userId: manager.id }).catch(queueFailure);
  if (job instanceof NextResponse) {
    // Nothing will import them, so leave them failed and ready to try again.
    await prisma.importRun.updateMany({ where: { id: { in: claimed } }, data: { status: 'FAILED', completedAt: new Date(), errorLog: [QUEUE_DOWN_MESSAGE] } });
    return job;
  }
  for (const run of wanted.filter((r) => claimed.includes(r.id))) {
    await audit(manager, 'import.confirm', { type: 'import', id: run.id, label: run.metadata.fileName ?? run.dataSource.name }, {
      as: tabs.find((t) => t.importRunId === run.id)!.as,
      workbook: true,
    });
  }
  return NextResponse.json({
    ok: true,
    tabs: claimed.length,
    ...(unprepared.length ? { warning: `${unprepared.join(', ')} could not be prepared and ${unprepared.length === 1 ? 'was' : 'were'} not started.` } : {}),
  });
}
