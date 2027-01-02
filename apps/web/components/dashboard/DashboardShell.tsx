'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardCanvas } from './DashboardCanvas';
import { AICopilot } from './AICopilot';
import { DashboardSidebar } from './DashboardSidebar';
import type { FilterField } from '@/lib/filterFields';
import type { SidebarLayout } from './DashboardSidebar';
import { FilterBar } from '@/components/analytics/FilterBar';
import type { WidgetInstance, LayoutConfig, WidgetConfig } from '@/lib/widgets/registry';
import { makeDefaultLayout, newWidgetId, WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';
import { buildPreview, widgetLabel } from '@koora/agent/layout';
import { soleCard } from '@/lib/widgets/cardSummary';
import { CustomCardBuilder } from './CustomCardBuilder';
import { WidgetRenderer } from './WidgetRenderer';
import { ChangePreview } from './ChangePreview';
import { VersionHistory } from './VersionHistory';
import { ShareDialog } from './ShareDialog';
import { CopyDashboardDialog, type CopyTarget } from './CopyDashboardDialog';
import { SetupChecklist } from './SetupChecklist';
import type { SetupView } from '@/lib/setup';
import { filtersToQuery } from '@/lib/widgets/query';
import {
  applyChanges,
  rejectChanges,
  undoChanges,
  type AgentRunResult,
  type ApplyResponse,
  type VersionView,
} from './agentApi';
import { useDates } from '@/components/DatePrefsProvider';

interface Props {
  initialLayout: LayoutConfig | null;
  layoutId: string | null;
  initialFilters: FilterValues;
  departments: string[];
  /** Fields the dashboard can be filtered by, besides department. */
  filterFields?: FilterField[];
  organisationId: string;
  updatedAt: string;
  layouts: SidebarLayout[];
  /** Owners and Admins can create share links (F4.3). */
  canShare?: boolean;
  /** Other organisations the person manages, to copy this dashboard to (F4.2). */
  copyTargets?: CopyTarget[];
  /** False for a Viewer (O3): dashboards are read-only and the agent is hidden. */
  canEdit?: boolean;
  /** What is left to set up (F6). Only Owners and Admins are ever sent it. */
  setup?: SetupView | null;
  /** Its name, and whether this person made it: a link can open a colleague's, which the sidebar does not list. */
  layoutName?: string;
  own?: boolean;
  /** The card an alert's link is about (A1). */
  highlight?: string | null;
}

const STARTER_WIDGETS = ['kpi-headcount', 'chart-headcount-trend', 'chart-department-breakdown'] as const;

export function DashboardShell({
  initialLayout,
  layoutId,
  initialFilters,
  departments,
  filterFields = [],
  organisationId,
  updatedAt,
  layouts,
  canShare = false,
  copyTargets = [],
  canEdit = true,
  setup = null,
  layoutName,
  own = true,
  highlight = null,
}: Props) {
  const dates = useDates();
  const router = useRouter();
  const [filters, setFilters] = useState<FilterValues>(initialFilters);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [widgets, setWidgets] = useState<WidgetInstance[]>(initialLayout?.widgets ?? []);
  const [opened] = useState(widgets);
  const [currentLayoutId, setCurrentLayoutId] = useState<string | null>(layoutId);

  // ── Agent changes (F2.2) ───────────────────────────────────────────────────
  const [proposal, setProposal] = useState<{
    version: VersionView;
    message: string;
    readOnly?: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [lastApplied, setLastApplied] = useState<VersionView | null>(null);
  // The card Koora just made or changed, open in the settings panel (D3.1).
  // `itemIds` are the changes still to apply; without them it is applied already.
  const [adjusting, setAdjusting] = useState<{ widget: WidgetInstance; itemIds?: string[] } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [agentRequests, setAgentRequests] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [saves, setSaves] = useState(0);
  const handleSaved = useCallback(() => setSaves((n) => n + 1), []);

  const preview = useMemo(() => {
    if (!proposal) return null;
    const base = proposal.version.newDashboardName ? { widgets: [] } : { widgets };
    return buildPreview(base, proposal.version.items, selected);
  }, [proposal, selected, widgets]);

  const openLayout = useCallback(
    (id: string) => {
      const params = new URLSearchParams(window.location.search);
      params.set('layout', id);
      router.push(`/dashboard?${params.toString()}`);
    },
    [router],
  );

  const showProposal = useCallback((version: VersionView, message: string, readOnly = false) => {
    if (version.pendingItemIds.length === 0) {
      setProposal(null);
      return;
    }
    setProposal({ version, message, readOnly });
    // Everything starts selected; the person unticks what they don't want.
    setSelected(version.pendingItemIds);
    setChangeError(null);
  }, []);

  const handleApplied = useCallback(
    (res: ApplyResponse, message: string, adjusted?: WidgetInstance) => {
      setLastApplied(res.version);
      setHistoryKey((k) => k + 1);
      handleSaved();
      showProposal(res.version, message);
      if (res.created && res.version.newDashboardName) {
        openLayout(res.layout.id);
        return;
      }
      // What the person adjusted in the panel goes on top of what was proposed; undo still takes both back.
      setWidgets(res.layout.layoutConfig.widgets.map((w) => (w.id === adjusted?.id ? { ...w, config: adjusted.config } : w)));
      setCurrentLayoutId(res.layout.id);
      if (res.created) router.refresh();
    },
    [openLayout, router, showProposal, handleSaved],
  );

  const handleAgentResult = useCallback(
    (result: AgentRunResult) => {
      if (result.autoApplied) handleApplied(result.autoApplied, result.message);
      else showProposal(result.version, result.message, result.autonomy === 'SUGGEST');
      if (result.version.pendingItemIds.length > 0) setCopilotOpen(false);
      // One card: show what it was set up to measure, ready to adjust.
      const { version } = result.autoApplied ?? result;
      const card = version.newDashboardName ? null : soleCard(version.items);
      if (!card) {
        setAdjusting(null);
        return;
      }
      setFocusId(card.widget.id);
      const waiting = card.itemIds.filter((id) => version.pendingItemIds.includes(id));
      if (result.autonomy === 'SUGGEST') setAdjusting(null);
      else {
        setAdjusting({ widget: card.widget, ...(waiting.length ? { itemIds: waiting } : {}) });
        setCopilotOpen(false);
      }
    },
    [handleApplied, showProposal],
  );

  const handleApply = useCallback(
    async (itemIds?: string[], adjusted?: WidgetInstance) => {
      if (!proposal) return;
      setChangeBusy(true);
      setChangeError(null);
      try {
        const res = await applyChanges(proposal.version.id, {
          itemIds,
          layoutId: currentLayoutId,
          widgets,
        });
        handleApplied(res, proposal.message, adjusted);
        setAdjusting(null);
      } catch (err) {
        setChangeError(err instanceof Error ? err.message : 'Could not apply the changes.');
      } finally {
        setChangeBusy(false);
      }
    },
    [proposal, currentLayoutId, widgets, handleApplied],
  );

  const handleAdjusted = (config: WidgetConfig) => {
    if (!adjusting) return;
    const widget = { ...adjusting.widget, config };
    if (adjusting.itemIds) {
      void handleApply(adjusting.itemIds, widget);
      return;
    }
    setWidgets((prev) => prev.map((w) => (w.id === widget.id ? { ...w, config } : w)));
    setAdjusting(null);
  };

  const askAgent = (widgetId?: string) => {
    if (widgetId) setFocusId(widgetId);
    setAdjusting(null);
    setAgentRequests((n) => n + 1);
    setCopilotOpen(true);
  };

  const handleReject = useCallback(async () => {
    if (!proposal) return;
    setChangeBusy(true);
    try {
      await rejectChanges(proposal.version.id);
      setProposal(null);
    } catch (err) {
      setChangeError(err instanceof Error ? err.message : 'Could not reject the changes.');
    } finally {
      setChangeBusy(false);
    }
  }, [proposal]);

  const handleUndo = useCallback(
    async (version: VersionView) => {
      const res = await undoChanges(version.id, {
        layoutId: currentLayoutId,
        widgets,
      });
      setLastApplied(null);
      setAdjusting(null);
      setHistoryKey((k) => k + 1);
      if (proposal?.version.id === version.id) setProposal(null);
      if (res.layout.id === currentLayoutId) setWidgets(res.layout.layoutConfig.widgets);
      else openLayout(res.layout.id);
    },
    [currentLayoutId, widgets, proposal, openLayout],
  );

  const handleFiltersApply = useCallback(
    async (values: FilterValues) => {
      setFilters(values);
      const params = filtersToQuery(values);
      if (currentLayoutId) params.set('layout', currentLayoutId);
      router.replace(`/dashboard?${params.toString()}`, { scroll: false });
    },
    [router, currentLayoutId],
  );

  const handleCopilotAddWidget = useCallback(
    (widget: WidgetInstance) => {
      // Place at bottom of current layout
      const maxY = widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
      setWidgets((prev) => [...prev, { ...widget, y: maxY }]);
    },
    [widgets],
  );

  const isEmpty = widgets.length === 0 && !preview;
  const currentName = layouts.find((l) => l.id === currentLayoutId)?.name ?? layoutName ?? 'My Dashboard';

  const filterBar = <FilterBar departments={departments} initial={filters} fields={filterFields} onApply={handleFiltersApply} />;

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">People analytics</p>
        <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight text-white">{currentName}</h1>
        <p className="mt-1 text-xs text-neutral-500">
          Updated{' '}
          {dates.dateTime(updatedAt, 'medium')}
        </p>
      </div>
      {canEdit && <div className="flex items-center gap-2">
        <button
          onClick={() => setHistoryOpen(true)}
          className="rounded-xl border border-neutral-800 px-3 py-2 text-sm font-medium text-neutral-300 transition hover:border-neutral-700 hover:text-white"
        >
          History
        </button>
        <button
          onClick={() => {
            setAdjusting(null);
            setCopilotOpen(true);
          }}
          className="group flex items-center gap-2 rounded-xl border border-teal-500/30 bg-gradient-to-b from-teal-500/15 to-teal-500/5 px-4 py-2 text-sm font-medium text-teal-300 shadow-[0_0_24px_-8px_rgba(45,212,191,0.5)] transition hover:border-teal-400/50 hover:text-teal-200"
        >
          <svg
            className="h-4 w-4"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          >
            <path d="M8 1.75l1.4 3.6 3.6 1.4-3.6 1.4L8 11.75l-1.4-3.6-3.6-1.4 3.6-1.4z" />
            <path d="M12.75 11l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />
          </svg>
          Ask Koora
        </button>
      </div>}
    </div>
  );

  const proposedCard = proposal && !proposal.readOnly && !proposal.version.newDashboardName ? soleCard(proposal.version.items) : null;
  const proposedIds = proposedCard?.itemIds.filter((id) => proposal!.version.pendingItemIds.includes(id)) ?? [];
  const focusWidget = (preview?.widgets ?? widgets).find((w) => w.id === focusId);

  const copilot = (
    <AICopilot
      open={copilotOpen}
      onClose={() => setCopilotOpen(false)}
      organisationId={organisationId}
      onAddWidget={handleCopilotAddWidget}
      layoutId={currentLayoutId}
      widgets={widgets}
      onAgentResult={handleAgentResult}
      pending={proposal ? { versionId: proposal.version.id, itemIds: selected.filter((id) => proposal.version.pendingItemIds.includes(id)) } : undefined}
      focus={focusWidget ? { id: focusWidget.id, title: widgetLabel(focusWidget) } : null}
      onClearFocus={() => setFocusId(null)}
      agentRequests={agentRequests}
      filters={filters}
    />
  );

  const changeBar = proposal ? (
    <ChangePreview
      version={proposal.version}
      message={proposal.message}
      selected={selected}
      onToggle={(id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))}
      onApply={(ids) => void handleApply(ids)}
      onReject={() => void handleReject()}
      busy={changeBusy}
      error={changeError}
      readOnly={proposal.readOnly}
      onAsk={() => askAgent()}
      onAdjust={proposedCard && proposedIds.length ? () => setAdjusting({ widget: proposedCard.widget, itemIds: proposedIds }) : undefined}
      adjusting={Boolean(adjusting?.itemIds)}
    />
  ) : lastApplied && lastApplied.status !== 'UNDONE' ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-sm">
      <span className="text-neutral-300">
        Applied {lastApplied.appliedItemIds.length} change
        {lastApplied.appliedItemIds.length === 1 ? '' : 's'} from “{lastApplied.prompt}”.
      </span>
      <span className="flex items-center gap-3">
        <button
          onClick={() => void handleUndo(lastApplied).catch((err: Error) => setChangeError(err.message))}
          className="text-xs font-semibold text-teal-400 hover:text-teal-300"
        >
          Undo
        </button>
        <button onClick={() => setLastApplied(null)} className="text-xs text-neutral-500 hover:text-neutral-300">
          Dismiss
        </button>
      </span>
    </div>
  ) : null;

  const history = (
    <VersionHistory
      open={historyOpen}
      onClose={() => setHistoryOpen(false)}
      layoutId={currentLayoutId}
      refreshKey={historyKey}
      onUndo={handleUndo}
      onReview={(v) => {
        setHistoryOpen(false);
        setAdjusting(null);
        showProposal(v, v.summary);
      }}
    />
  );

  // Export and share (F4.3) work on the saved dashboard, so not while a change is previewed.
  const exportActions = currentLayoutId && !preview && (
    <>
      <a
        href={`/dashboard/print?${filtersToQuery(filters).toString()}&layout=${encodeURIComponent(currentLayoutId)}`}
        target="_blank"
        rel="noopener"
        title="Opens a printable copy; choose Save as PDF in the print dialog"
        className="flex h-[38px] items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-300 transition hover:border-neutral-700 hover:text-white"
      >
        Export PDF
      </a>
      {canShare && (
        <button
          onClick={() => setShareOpen(true)}
          className="flex h-[38px] items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-300 transition hover:border-neutral-700 hover:text-white"
        >
          Share
        </button>
      )}
      {canEdit && copyTargets.length > 0 && (
        <button
          onClick={() => setCopyOpen(true)}
          title="Use this dashboard as a template in other organisations you manage"
          className="flex h-[38px] items-center gap-1.5 rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-300 transition hover:border-neutral-700 hover:text-white"
        >
          Copy to…
        </button>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-8 lg:flex-row">
      <DashboardSidebar layouts={layouts} currentLayoutId={currentLayoutId} filters={filters} readOnly={!canEdit} />

      <div className="min-w-0 flex-1 space-y-6">
        {header}
        {setup && <SetupChecklist initial={setup} layoutId={currentLayoutId} saves={saves} />}
        {changeBar}

        {isEmpty && !canEdit ? (
          <>
            {filterBar}
            <div className="rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/30 px-6 py-16 text-center">
              <p className="text-lg font-semibold text-white">No dashboard to show yet</p>
              <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">
                Dashboards the team builds show up here for you to view.
              </p>
            </div>
          </>
        ) : isEmpty ? (
          <>
            {filterBar}
            <div className="flex flex-col items-center gap-6 rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/30 px-6 py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-500/10 text-teal-400 ring-1 ring-teal-500/20">
                <svg
                  className="h-6 w-6"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                  <path d="M17.5 14v7M14 17.5h7" strokeLinecap="round" />
                </svg>
              </div>
              <div>
                <p className="text-lg font-semibold text-white">Build your first dashboard</p>
                <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">
                  Start from a template, or pick a single widget and grow it from there.
                </p>
              </div>

              <button
                onClick={() => setWidgets(makeDefaultLayout().widgets)}
                className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-500"
              >
                Use starter template
              </button>

              <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-3">
                {STARTER_WIDGETS.map((wt) => {
                  const def = WIDGET_REGISTRY[wt];
                  if (!def) return null;
                  return (
                    <button
                      key={wt}
                      onClick={() => {
                        setWidgets([
                          {
                            id: newWidgetId(),
                            widgetType: wt,
                            x: 0,
                            y: 0,
                            w: def.defaultSize.w,
                            h: def.defaultSize.h,
                            config: {},
                          },
                        ]);
                      }}
                      className="group flex flex-col items-start gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-4 text-left transition hover:border-teal-500/40"
                    >
                      <span className="text-sm font-medium text-white">{def.name}</span>
                      <span className="text-xs leading-relaxed text-neutral-500">{def.description}</span>
                      <span className="mt-2 text-xs font-medium text-teal-500 group-hover:text-teal-400">
                        Add widget →
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <DashboardCanvas
            widgets={widgets}
            onWidgetsChange={setWidgets}
            layoutId={currentLayoutId}
            onLayoutIdChange={setCurrentLayoutId}
            onSaved={handleSaved}
            filters={filters}
            onFiltersChange={handleFiltersApply}
            toolbar={filterBar}
            preview={preview}
            actions={exportActions}
            readOnly={!canEdit}
            onAskAbout={askAgent}
            untouched={own ? null : opened}
            highlight={highlight}
          />
        )}

        {canEdit && copilot}
        {canEdit && adjusting && (
          <CustomCardBuilder
            key={`${proposal?.version.id ?? ''}:${adjusting.widget.id}`}
            widget={adjusting.widget}
            onApply={handleAdjusted}
            onClose={() => setAdjusting(null)}
            side={{
              heading: 'Check what Koora set up',
              note: adjusting.itemIds
                ? 'Not on your dashboard yet. Change anything that is not what you meant, then add it.'
                : 'Already on your dashboard. Change anything that is not what you meant.',
              applyLabel: adjusting.itemIds ? 'Apply to dashboard' : 'Save changes',
              busy: changeBusy,
              error: changeError,
              renderPreview: (config) => (
                <WidgetRenderer widget={{ ...adjusting.widget, config }} filters={filters} editMode={false} layoutId={currentLayoutId} readOnly />
              ),
            }}
          />
        )}
        {canEdit && history}
        {shareOpen && currentLayoutId && (
          <ShareDialog
            layoutId={currentLayoutId}
            dashboardName={currentName}
            filters={filters}
            filterFields={filterFields}
            onClose={() => setShareOpen(false)}
          />
        )}
        {copyOpen && currentLayoutId && (
          <CopyDashboardDialog
            layoutId={currentLayoutId}
            dashboardName={currentName}
            targets={copyTargets}
            onClose={() => setCopyOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
