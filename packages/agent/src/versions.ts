// Stored agent changes (F2.2): each agent request becomes a DashboardVersion
// that a person applies in whole or in part, rejects, or undoes later. Every
// function takes the caller's organisation and refuses records from any other.

import { prisma } from '@koora/db';
import type { DashboardVersion, Prisma, VersionStatus } from '@prisma/client';
import { z } from 'zod';
import {
  applyLayoutItems,
  invertLayoutItems,
  isLayoutItem,
  summariseItems,
  type ChangeItem,
} from './layout';
import type { LayoutConfig, WidgetInstance } from './widgets';

export class VersionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

// ── Proposal handlers ────────────────────────────────────────────────────────
// Items that leave the canvas (a registry metric, an emailed report) are
// applied and undone by handlers. Features register theirs at import time.

type ProposalKind = Exclude<ChangeItem['kind'], 'add' | 'update' | 'remove'>;

export interface ProposalContext {
  organisationId: string;
  userId: string;
  versionId: string;
  prompt: string;
}

export interface ProposalHandler<K extends ProposalKind = ProposalKind> {
  apply(item: Extract<ChangeItem, { kind: K }>, ctx: ProposalContext): Promise<void>;
  undo(item: Extract<ChangeItem, { kind: K }>, ctx: ProposalContext): Promise<void>;
}

const proposalHandlers: { [K in ProposalKind]?: ProposalHandler<K> } = {};

export function registerProposalHandler<K extends ProposalKind>(kind: K, handler: ProposalHandler<K>): void {
  (proposalHandlers as Record<string, ProposalHandler<K>>)[kind] = handler;
}

/** Whether this server can apply the item; the preview disables the rest. */
export function canApply(item: ChangeItem): boolean {
  return isLayoutItem(item) || Boolean(proposalHandlers[item.kind]);
}

function handlerFor(item: ChangeItem): ProposalHandler | undefined {
  return isLayoutItem(item) ? undefined : (proposalHandlers[item.kind] as ProposalHandler | undefined);
}

// ── Reading ──────────────────────────────────────────────────────────────────

export interface VersionView {
  id: string;
  layoutId: string | null;
  authorType: 'USER' | 'AGENT';
  prompt: string;
  summary: string;
  items: Array<ChangeItem & { applicable: boolean }>;
  appliedItemIds: string[];
  newDashboardName: string | null;
  status: VersionStatus;
  /** Set when a scheduled task produced the proposal. */
  taskId: string | null;
  /** Items still open for review. */
  pendingItemIds: string[];
  createdAt: string;
  appliedAt: string | null;
  undoneAt: string | null;
}

function itemsOf(version: Pick<DashboardVersion, 'items'>): ChangeItem[] {
  return (version.items as unknown as ChangeItem[]) ?? [];
}

export function toView(version: DashboardVersion): VersionView {
  const items = itemsOf(version);
  const open = !version.closedAt && (version.status === 'PROPOSED' || version.status === 'PARTIAL');
  return {
    id: version.id,
    layoutId: version.layoutId,
    authorType: version.authorType,
    prompt: version.prompt,
    summary: version.summary,
    items: items.map((i) => ({ ...i, applicable: canApply(i) })),
    appliedItemIds: version.appliedItemIds,
    newDashboardName: version.newDashboardName,
    status: version.status,
    taskId: version.taskId,
    pendingItemIds: open
      ? items.filter((i) => !version.appliedItemIds.includes(i.id) && canApply(i)).map((i) => i.id)
      : [],
    createdAt: version.createdAt.toISOString(),
    appliedAt: version.appliedAt?.toISOString() ?? null,
    undoneAt: version.undoneAt?.toISOString() ?? null,
  };
}

async function loadVersion(organisationId: string, versionId: string): Promise<DashboardVersion> {
  const version = await prisma.dashboardVersion.findUnique({ where: { id: versionId } });
  if (!version || version.organisationId !== organisationId) throw new VersionError('Not found.', 404);
  return version;
}

export async function getVersion(organisationId: string, versionId: string): Promise<VersionView> {
  return toView(await loadVersion(organisationId, versionId));
}

/** Recent versions of one dashboard, newest first. */
export async function listVersions(organisationId: string, layoutId: string, limit = 20): Promise<VersionView[]> {
  const rows = await prisma.dashboardVersion.findMany({
    // Interactive proposals nobody acted on stay out; a scheduled task's stay
    // in, since history is where the person reviews them.
    where: { organisationId, layoutId, OR: [{ status: { not: 'PROPOSED' } }, { taskId: { not: null } }] },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return rows.map(toView);
}

// ── Writing ──────────────────────────────────────────────────────────────────

export interface ProposeParams {
  organisationId: string;
  userId: string;
  layoutId: string | null;
  prompt: string;
  message: string;
  items: ChangeItem[];
  newDashboardName?: string;
  taskId?: string;
}

/** Stores an agent run's changes for review. */
export async function proposeVersion(params: ProposeParams): Promise<VersionView> {
  if (params.layoutId) await loadLayout(params.organisationId, params.layoutId);
  const version = await prisma.dashboardVersion.create({
    data: {
      organisationId: params.organisationId,
      userId: params.userId,
      layoutId: params.newDashboardName ? null : params.layoutId,
      authorType: 'AGENT',
      prompt: params.prompt.slice(0, 2000),
      summary: (params.message || summariseItems(params.items)).slice(0, 2000),
      items: params.items as unknown as Prisma.InputJsonValue,
      newDashboardName: params.newDashboardName ?? null,
      taskId: params.taskId ?? null,
      // A run that changed nothing has nothing to review.
      ...(params.items.length === 0 ? { status: 'REJECTED' as const, closedAt: new Date() } : {}),
    },
  });
  return toView(version);
}

const layoutConfigSchema = z.object({
  widgets: z.array(
    z.object({
      id: z.string().min(1),
      widgetType: z.string().min(1),
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      config: z.record(z.unknown()),
    }),
  ),
});

function parseLayout(json: unknown): LayoutConfig {
  const parsed = layoutConfigSchema.safeParse(json);
  return parsed.success ? { widgets: parsed.data.widgets as WidgetInstance[] } : { widgets: [] };
}

async function loadLayout(organisationId: string, layoutId: string) {
  const layout = await prisma.dashboardLayout.findUnique({ where: { id: layoutId } });
  if (!layout || layout.organisationId !== organisationId) throw new VersionError('Not found.', 404);
  return layout;
}

export interface ApplyParams {
  organisationId: string;
  userId: string;
  versionId: string;
  /** Items to apply; all pending items when omitted. */
  itemIds?: string[];
  /** False for Members (F3.6): registry metrics and the organisation's digest need an Owner or Admin. */
  canManage?: boolean;
  /** The dashboard to apply to when the version has none (a dashboard not saved yet). */
  layoutId?: string | null;
  /** The canvas's widgets, used as the base when ahead of the last autosave. */
  widgets?: WidgetInstance[];
}

export interface ApplyResult {
  version: VersionView;
  layout: { id: string; name: string; layoutConfig: LayoutConfig };
  /** True when applying created a new dashboard. */
  created: boolean;
}

export async function applyVersion(params: ApplyParams): Promise<ApplyResult> {
  const { organisationId, userId } = params;
  const version = await loadVersion(organisationId, params.versionId);
  const view = toView(version);
  if (view.pendingItemIds.length === 0) throw new VersionError('Nothing left to apply.', 409);

  const wanted = params.itemIds ?? view.pendingItemIds;
  const unknown = wanted.filter((id) => !view.pendingItemIds.includes(id));
  if (unknown.length) throw new VersionError('Some changes are no longer pending.', 409);
  if (wanted.length === 0) throw new VersionError('Choose at least one change.');

  const items = itemsOf(version).filter((i) => wanted.includes(i.id));
  if (params.canManage === false && items.some((i) => !isLayoutItem(i))) {
    throw new VersionError('Only Owners and Admins can approve metrics and scheduled reports. Apply the dashboard changes on their own.', 403);
  }

  // Resolve the dashboard: the version's own, the caller's (first save), or a new one.
  let layout;
  let created = false;
  const targetId = version.layoutId ?? (version.newDashboardName ? null : params.layoutId ?? null);
  if (targetId) {
    layout = await loadLayout(organisationId, targetId);
  } else {
    layout = await prisma.dashboardLayout.create({
      data: {
        organisationId,
        createdByUserId: userId,
        name: version.newDashboardName ?? 'My Dashboard',
        layoutConfig: { widgets: [] },
      },
    });
    created = true;
  }

  // An agent-named dashboard starts empty. A first save keeps the canvas's
  // unsaved widgets. Otherwise the canvas is used only when it shows this dashboard.
  const base: LayoutConfig =
    created && version.newDashboardName ? { widgets: [] }
    : created ? { widgets: params.widgets ?? [] }
    : params.widgets && params.layoutId === layout.id ? { widgets: params.widgets }
    : parseLayout(layout.layoutConfig);
  const next = applyLayoutItems(base, items.filter(isLayoutItem));

  const ctx: ProposalContext = { organisationId, userId, versionId: version.id, prompt: version.prompt };
  for (const item of items) await handlerFor(item)?.apply(item as never, ctx);

  const appliedItemIds = [...version.appliedItemIds, ...wanted];
  const allApplied = itemsOf(version).filter(canApply).every((i) => appliedItemIds.includes(i.id));

  const [savedLayout, saved] = await prisma.$transaction([
    prisma.dashboardLayout.update({
      where: { id: layout.id },
      data: { layoutConfig: next as unknown as Prisma.InputJsonValue },
    }),
    prisma.dashboardVersion.update({
      where: { id: version.id },
      data: {
        layoutId: layout.id,
        appliedItemIds,
        status: allApplied ? 'APPLIED' : 'PARTIAL',
        appliedAt: new Date(),
        ...(allApplied ? { closedAt: new Date() } : {}),
      },
    }),
  ]);

  return {
    version: toView(saved),
    layout: { id: savedLayout.id, name: savedLayout.name, layoutConfig: next },
    created,
  };
}

/** Rejects a proposal, or dismisses what is left of a partly applied one. */
export async function rejectVersion(organisationId: string, versionId: string): Promise<VersionView> {
  const version = await loadVersion(organisationId, versionId);
  if (version.closedAt || (version.status !== 'PROPOSED' && version.status !== 'PARTIAL')) {
    throw new VersionError('This change is already closed.', 409);
  }
  const saved = await prisma.dashboardVersion.update({
    where: { id: version.id },
    data: { status: version.status === 'PROPOSED' ? 'REJECTED' : 'PARTIAL', closedAt: new Date() },
  });
  return toView(saved);
}

export interface UndoParams {
  organisationId: string;
  userId: string;
  versionId: string;
  widgets?: WidgetInstance[];
  /** The dashboard on the canvas, so its unsaved widgets are only used for that dashboard. */
  layoutId?: string | null;
  /** False for Members (F3.6), who cannot undo approved metrics or reports. */
  canManage?: boolean;
}

/**
 * Reverses the applied items against the dashboard as it is now, so later
 * edits to other widgets survive.
 */
export async function undoVersion(params: UndoParams): Promise<ApplyResult> {
  const { organisationId, userId } = params;
  const version = await loadVersion(organisationId, params.versionId);
  if ((version.status !== 'APPLIED' && version.status !== 'PARTIAL') || !version.layoutId || version.appliedItemIds.length === 0) {
    throw new VersionError('Only applied changes can be undone.', 409);
  }
  const layout = await loadLayout(organisationId, version.layoutId);
  const applied = itemsOf(version).filter((i) => version.appliedItemIds.includes(i.id));
  if (params.canManage === false && applied.some((i) => !isLayoutItem(i))) {
    throw new VersionError('Only Owners and Admins can undo approved metrics and scheduled reports.', 403);
  }

  const base =
    params.widgets && params.layoutId === layout.id ? { widgets: params.widgets } : parseLayout(layout.layoutConfig);
  const next = applyLayoutItems(base, invertLayoutItems(applied));

  const ctx: ProposalContext = { organisationId, userId, versionId: version.id, prompt: version.prompt };
  for (const item of [...applied].reverse()) await handlerFor(item)?.undo(item as never, ctx);

  const [savedLayout, saved] = await prisma.$transaction([
    prisma.dashboardLayout.update({
      where: { id: layout.id },
      data: { layoutConfig: next as unknown as Prisma.InputJsonValue },
    }),
    prisma.dashboardVersion.update({
      where: { id: version.id },
      data: { status: 'UNDONE', undoneAt: new Date(), closedAt: version.closedAt ?? new Date() },
    }),
  ]);

  return {
    version: toView(saved),
    layout: { id: savedLayout.id, name: savedLayout.name, layoutConfig: next },
    created: false,
  };
}
