// Browser calls for the dashboard agent (F2.1–F2.3). Types only from
// @koora/agent: its runtime code is server-side.

import type { VersionView } from '@koora/agent';
import type { LayoutConfig, WidgetInstance } from '@/lib/widgets/registry';
import type { AutonomyLevel } from '@koora/agent/autonomy';

export type { VersionView };

export interface AgentRunResult {
  message: string;
  version: VersionView;
  /** The person's autonomy level; at Suggest the preview is read-only. */
  autonomy?: AutonomyLevel;
  /** Item ids applied straight away at the person's autonomy level (F2.3). */
  autoApplied?: ApplyResponse;
  steps: number;
  toolCalls: number;
  stopReason: string;
}

export interface PendingChanges {
  versionId: string;
  itemIds: string[];
}

export interface ApplyResponse {
  version: VersionView;
  layout: { id: string; name: string; layoutConfig: LayoutConfig };
  created: boolean;
}

type AgentEvent =
  | { type: 'step'; tool: string; ok: boolean }
  | { type: 'result'; result: AgentRunResult }
  | { type: 'error'; message: string }
  | { type: 'done' };

export async function runAgentRequest(
  body: {
    prompt: string;
    layoutId: string | null;
    widgets: WidgetInstance[];
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    /** The proposal on screen, to carry on from. */
    pending?: PendingChanges;
    focusWidgetId?: string;
  },
  onStep: (tool: string, ok: boolean) => void,
): Promise<AgentRunResult> {
  const res = await fetch('/api/agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? 'The agent could not start.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: AgentRunResult | null = null;
  let error: string | null = null;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (!frame.startsWith('data: ')) continue;
      const event = JSON.parse(frame.slice(6)) as AgentEvent;
      if (event.type === 'step') onStep(event.tool, event.ok);
      else if (event.type === 'result') result = event.result;
      else if (event.type === 'error') error = event.message;
    }
  }

  if (error) throw new Error(error);
  if (!result) throw new Error('The agent stopped without an answer.');
  return result;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? 'Request failed.');
  return data;
}

export function applyChanges(
  versionId: string,
  body: {
    itemIds?: string[];
    layoutId: string | null;
    widgets: WidgetInstance[];
  },
): Promise<ApplyResponse> {
  return post(`/api/agent/versions/${versionId}/apply`, body);
}

export async function rejectChanges(versionId: string): Promise<VersionView> {
  return (await post<{ version: VersionView }>(`/api/agent/versions/${versionId}/reject`, {})).version;
}

export function undoChanges(
  versionId: string,
  body: { layoutId: string | null; widgets: WidgetInstance[] },
): Promise<ApplyResponse> {
  return post(`/api/agent/versions/${versionId}/undo`, body);
}

export async function listChanges(layoutId: string): Promise<VersionView[]> {
  const res = await fetch(`/api/agent/versions?layoutId=${encodeURIComponent(layoutId)}`);
  if (!res.ok) return [];
  return ((await res.json()) as { versions: VersionView[] }).versions;
}

const STEP_LABELS: Record<string, string> = {
  list_datasets: 'Looking at your data sources',
  describe_fields: 'Reading the fields',
  list_metrics: 'Checking available metrics',
  run_metric: 'Running a metric',
  get_dashboard: 'Reading the dashboard',
  create_dashboard: 'Starting a new dashboard',
  add_widget: 'Adding a widget',
  update_widget: 'Changing a widget',
  remove_widget: 'Removing a widget',
  reorder_widgets: 'Arranging widgets',
  find_values: 'Looking up the values in a field',
  discard_pending_changes: 'Starting over',
  propose_metric: 'Drafting a metric',
  schedule_report: 'Drafting a report schedule',
  explain_change: 'Breaking down the change',
  suggest_metrics: 'Looking for metrics you could track',
  check_data_quality: 'Checking your data for gaps',
  audit_dashboard: 'Checking the dashboard for problems',
};

export function stepLabel(tool: string): string {
  return STEP_LABELS[tool] ?? tool.replace(/_/g, ' ');
}
