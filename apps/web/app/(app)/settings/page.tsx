'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AUTONOMY_INFO, AUTONOMY_LEVELS, autonomyRank, type AutonomyLevel } from '@koora/agent/autonomy';
import { CalculatedFieldsSection } from '@/components/settings/CalculatedFieldsSection';
import { DatasetLinksSection } from '@/components/settings/DatasetLinksSection';
import { DimensionsSection } from '@/components/settings/DimensionsSection';
import { TeamSection } from '@/components/settings/TeamSection';
import { DeleteOrganisationSection } from '@/components/settings/DeleteOrganisationSection';
import { BrandingSection } from '@/components/settings/BrandingSection';
import { AuditLogSection } from '@/components/settings/AuditLogSection';
import { SupportAccessSection } from '@/components/settings/SupportAccessSection';
import { OrganisationProfileSection } from '@/components/settings/OrganisationProfileSection';
import { useDates } from '@/components/DatePrefsProvider';

interface AutonomyState {
  level: AutonomyLevel;
  userLevel: AutonomyLevel | null;
  orgDefault: AutonomyLevel;
  orgMax: AutonomyLevel;
  canManageOrg: boolean;
}

interface Task {
  id: string;
  layoutId: string;
  layoutName: string;
  prompt: string;
  cadence: 'DAILY' | 'WEEKLY';
  dayOfWeek: number;
  hour: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
}

interface LayoutOption {
  id: string;
  name: string;
}

const TABS = [
  { key: 'profile', label: 'Profile', managersOnly: false },
  { key: 'contacts', label: 'Contacts', managersOnly: true },
  { key: 'preferences', label: 'Preferences', managersOnly: true },
  { key: 'members', label: 'Members', managersOnly: false },
  { key: 'data', label: 'Data sources', managersOnly: true },
  { key: 'agent', label: 'Agent', managersOnly: false },
  { key: 'billing', label: 'Billing', managersOnly: true },
  { key: 'security', label: 'Security', managersOnly: true },
  { key: 'danger', label: 'Danger zone', managersOnly: true },
] as const;

type TabKey = (typeof TABS)[number]['key'];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data as T;
}

function when(task: Pick<Task, 'cadence' | 'dayOfWeek' | 'hour'>): string {
  const time = `${String(task.hour).padStart(2, '0')}:00 UTC`;
  return task.cadence === 'DAILY' ? `Every day at ${time}` : `Every ${DAYS[task.dayOfWeek]} at ${time}`;
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-neutral-900" />}>
      <SettingsTabs />
    </Suspense>
  );
}

function SettingsTabs() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [autonomy, setAutonomy] = useState<AutonomyState | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [layouts, setLayouts] = useState<LayoutOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, t, l] = await Promise.all([
        send<AutonomyState>('/api/settings/autonomy', 'GET'),
        send<{ tasks: Task[] }>('/api/agent/tasks', 'GET'),
        send<{ layouts: LayoutOption[] }>('/api/dashboard/layouts', 'GET'),
      ]);
      setAutonomy(a);
      setTasks(t.tasks);
      setLayouts(l.layouts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load settings.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // On a phone the tab bar scrolls, so the chosen tab is brought into view.
  const tabsRef = useRef<HTMLElement>(null);
  const loaded = autonomy !== null;
  useEffect(() => {
    tabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [searchParams, loaded]);

  async function saveAutonomy(update: Partial<Pick<AutonomyState, 'userLevel' | 'orgDefault' | 'orgMax'>>) {
    setSaving(true);
    setError(null);
    try {
      setAutonomy(await send<AutonomyState>('/api/settings/autonomy', 'PATCH', update));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  if (!autonomy) {
    return (
      <main className="space-y-6">
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        {error ? (
          <p className="text-sm text-red-400">{error}</p>
        ) : (
          <div className="h-40 animate-pulse rounded-2xl bg-neutral-900" />
        )}
      </main>
    );
  }

  const allowed = AUTONOMY_LEVELS.filter((l) => autonomyRank(l) <= autonomyRank(autonomy.orgMax));
  const visible = TABS.filter((t) => autonomy.canManageOrg || !t.managersOnly);
  const requested = searchParams.get('tab');
  const tab: TabKey = visible.find((t) => t.key === requested)?.key ?? 'profile';

  function selectTab(key: TabKey) {
    setError(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', key);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  return (
    // The tab bar uses the full width so the last tab is never cut off; sections keep a reading width (K16).
    <main className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="mt-1 text-sm text-neutral-400">Your organisation, its people and what the agent may do.</p>
      </div>

      <nav ref={tabsRef} aria-label="Settings sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-neutral-800 pb-px">
        {visible.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => selectTab(t.key)}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === t.key
                ? `${t.key === 'danger' ? 'border-red-500 text-red-300' : 'border-teal-500 text-white'}`
                : 'border-transparent text-neutral-400 hover:text-neutral-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="max-w-3xl space-y-8">

      {error && (
        <p className="rounded-xl bg-red-500/10 px-4 py-2 text-sm text-red-300 ring-1 ring-red-500/30">{error}</p>
      )}

      {(tab === 'profile' || tab === 'contacts' || tab === 'preferences') && (
        <OrganisationProfileSection key={tab} tab={tab} onError={setError} />
      )}
      {tab === 'profile' && <BrandingSection onError={setError} agencyOnly />}

      {tab === 'members' && <TeamSection onError={setError} />}

      {tab === 'data' && (
        <>
          <section className="flex items-center justify-between gap-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
            <div>
              <h2 className="text-base font-semibold text-white">Connected systems</h2>
              <p className="text-sm text-neutral-400">Connect, sync and map your HR, recruiting and payroll systems.</p>
            </div>
            <Link
              href="/data-sources"
              className="shrink-0 rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:border-neutral-600"
            >
              Open data sources
            </Link>
          </section>
          <MetricsSection onError={setError} />
          <CalculatedFieldsSection onError={setError} />
          <DatasetLinksSection onError={setError} />
          <DimensionsSection onError={setError} />
        </>
      )}

      {tab === 'agent' && (
        <>
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-white">Agent autonomy</h2>
            <div className="space-y-2">
              <LevelOption
                checked={autonomy.userLevel === null}
                disabled={saving}
                onSelect={() => void saveAutonomy({ userLevel: null })}
                label={`Organisation default (${AUTONOMY_INFO[autonomy.orgDefault].label})`}
                description="Follow whatever your organisation sets."
              />
              {allowed.map((l) => (
                <LevelOption
                  key={l}
                  checked={autonomy.userLevel === l}
                  disabled={saving}
                  onSelect={() => void saveAutonomy({ userLevel: l })}
                  label={AUTONOMY_INFO[l].label}
                  description={AUTONOMY_INFO[l].description}
                />
              ))}
            </div>
            <p className="text-xs text-neutral-500">
              New metrics, removed widgets and anything sent outside Koora always wait for your review, whatever the level.
              {autonomy.orgMax !== 'SCHEDULED' &&
                ` Your organisation allows up to ${AUTONOMY_INFO[autonomy.orgMax].label}.`}
            </p>
          </section>

          {autonomy.canManageOrg && (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold text-white">Organisation limits</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <LevelSelect
                  label="Default for members"
                  value={autonomy.orgDefault}
                  options={allowed}
                  disabled={saving}
                  onChange={(v) => void saveAutonomy({ orgDefault: v })}
                />
                <LevelSelect
                  label="Maximum anyone may choose"
                  value={autonomy.orgMax}
                  options={[...AUTONOMY_LEVELS]}
                  disabled={saving}
                  onChange={(v) => void saveAutonomy({ orgMax: v })}
                />
              </div>
            </section>
          )}

          <DigestSection onError={setError} />

          <TasksSection
            enabled={autonomy.level === 'SCHEDULED'}
            tasks={tasks}
            layouts={layouts}
            onChange={setTasks}
            onError={setError}
          />
        </>
      )}

      {tab === 'billing' && (
        <section className="space-y-2 rounded-xl border border-dashed border-neutral-800 p-6">
          <h2 className="text-lg font-semibold text-white">Billing</h2>
          <p className="text-sm text-neutral-400">
            Plans and invoices will appear here. During the pilot there is nothing to pay; write to us from Help if you
            need an invoice or a quote.
          </p>
        </section>
      )}

      {tab === 'security' && (
        <>
          <SupportAccessSection />
          <AuditLogSection />
        </>
      )}

      {tab === 'danger' && (
        <>
          <p className="text-sm text-neutral-400">
            To hand the organisation to someone else, use Transfer ownership on the{' '}
            <button type="button" className="text-teal-300 underline-offset-2 hover:underline" onClick={() => selectTab('members')}>
              Members
            </button>{' '}
            tab.
          </p>
          <DeleteOrganisationSection />
        </>
      )}
      </div>
    </main>
  );
}

function LevelOption(props: {
  checked: boolean;
  disabled: boolean;
  onSelect: () => void;
  label: string;
  description: string;
}) {
  return (
    <label
      className={`flex cursor-pointer gap-3 rounded-xl border px-4 py-3 ${
        props.checked
          ? 'border-teal-500/60 bg-teal-500/5'
          : 'border-neutral-800 bg-neutral-900/60 hover:border-neutral-700'
      }`}
    >
      <input
        type="radio"
        name="autonomy"
        className="mt-1 accent-teal-500"
        checked={props.checked}
        disabled={props.disabled}
        onChange={props.onSelect}
      />
      <span>
        <span className="block text-sm font-medium text-neutral-100">{props.label}</span>
        <span className="block text-xs text-neutral-400">{props.description}</span>
      </span>
    </label>
  );
}

function LevelSelect(props: {
  label: string;
  value: AutonomyLevel;
  options: AutonomyLevel[];
  disabled: boolean;
  onChange: (v: AutonomyLevel) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-neutral-400">{props.label}</span>
      <select
        className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100"
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value as AutonomyLevel)}
      >
        {props.options.map((l) => (
          <option key={l} value={l}>
            {AUTONOMY_INFO[l].label}
          </option>
        ))}
      </select>
    </label>
  );
}

function TasksSection(props: {
  enabled: boolean;
  tasks: Task[];
  layouts: LayoutOption[];
  onChange: (tasks: Task[]) => void;
  onError: (message: string | null) => void;
}) {
  const dates = useDates();
  const [draft, setDraft] = useState({
    layoutId: '',
    prompt: '',
    cadence: 'WEEKLY' as Task['cadence'],
    dayOfWeek: 1,
    hour: 6,
  });
  const [busy, setBusy] = useState(false);
  const layoutId = draft.layoutId || props.layouts[0]?.id || '';

  async function run(fn: () => Promise<Task[]>) {
    setBusy(true);
    props.onError(null);
    try {
      props.onChange(await fn());
    } catch (err) {
      props.onError(err instanceof Error ? err.message : 'Could not save the task.');
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    run(async () => {
      const { task } = await send<{ task: Task }>('/api/agent/tasks', 'POST', {
        ...draft,
        layoutId,
      });
      setDraft((d) => ({ ...d, prompt: '' }));
      return [...props.tasks, task];
    });

  const toggle = (t: Task) =>
    run(async () => {
      const { task } = await send<{ task: Task }>(`/api/agent/tasks/${t.id}`, 'PATCH', { enabled: !t.enabled });
      return props.tasks.map((x) => (x.id === t.id ? task : x));
    });

  const remove = (t: Task) =>
    run(async () => {
      await send(`/api/agent/tasks/${t.id}`, 'DELETE');
      return props.tasks.filter((x) => x.id !== t.id);
    });

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Scheduled tasks</h2>
        <p className="text-sm text-neutral-400">
          Prompts the agent runs for you on a schedule. Safe changes are applied with undo; the rest wait in the
          dashboard’s change history.
        </p>
      </div>

      {!props.enabled && (
        <p className="rounded-xl border border-dashed border-neutral-800 p-4 text-sm text-neutral-500">
          Choose the Scheduled level above to run tasks.
          {props.tasks.length > 0 && ' Your existing tasks are paused until then.'}
        </p>
      )}

      {props.tasks.map((t) => (
        <div key={t.id} className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-neutral-100">“{t.prompt}”</p>
              <p className="mt-1 text-xs text-neutral-500">
                {t.layoutName} · {when(t)}
                {!t.enabled && ' · Paused'}
              </p>
              {t.lastRunAt && (
                <p className="mt-1 text-xs text-neutral-500">
                  Last run{' '}
                  {dates.dateTime(t.lastRunAt, 'medium')}
                  : {t.lastStatus}
                </p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                onClick={() => void toggle(t)}
                disabled={busy}
                className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
              >
                {t.enabled ? 'Pause' : 'Resume'}
              </button>
              <button
                onClick={() => void remove(t)}
                disabled={busy}
                className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-red-300 hover:border-red-500/50 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      ))}

      {props.enabled && (
        <div className="space-y-3 rounded-xl border border-neutral-800 p-4">
          {props.layouts.length === 0 ? (
            <p className="text-sm text-neutral-500">Save a dashboard first, then schedule tasks for it.</p>
          ) : (
            <>
              <textarea
                className="w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600"
                rows={2}
                maxLength={1000}
                placeholder="e.g. Check this dashboard for empty widgets and missing comparisons"
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
              />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <select
                  aria-label="Dashboard"
                  className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
                  value={layoutId}
                  onChange={(e) => setDraft({ ...draft, layoutId: e.target.value })}
                >
                  {props.layouts.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="How often"
                  className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
                  value={draft.cadence}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      cadence: e.target.value as Task['cadence'],
                    })
                  }
                >
                  <option value="WEEKLY">Weekly</option>
                  <option value="DAILY">Daily</option>
                </select>
                {draft.cadence === 'WEEKLY' && (
                  <select
                    aria-label="Day"
                    className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
                    value={draft.dayOfWeek}
                    onChange={(e) => setDraft({ ...draft, dayOfWeek: Number(e.target.value) })}
                  >
                    {DAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Hour (UTC)"
                  className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
                  value={draft.hour}
                  onChange={(e) => setDraft({ ...draft, hour: Number(e.target.value) })}
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00 UTC
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => void add()}
                  disabled={busy || !draft.prompt.trim() || !layoutId}
                  className="ml-auto rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500 disabled:opacity-50"
                >
                  Add task
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface OrgMetric {
  id: string;
  key: string;
  name: string;
  description: string;
  fieldsUsed: string[];
  archived: boolean;
  formula: string | null;
  filters: string[];
  window: string | null;
  error: string | null;
  createdAt: string;
}

function MetricsSection(props: { onError: (message: string | null) => void }) {
  const dates = useDates();
  const [metrics, setMetrics] = useState<OrgMetric[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { onError } = props;

  useEffect(() => {
    send<{ metrics: OrgMetric[] }>('/api/metrics?archived=1', 'GET')
      .then((d) => setMetrics(d.metrics))
      .catch((err) => onError(err instanceof Error ? err.message : 'Could not load metrics.'));
  }, [onError]);

  async function setArchived(m: OrgMetric, archived: boolean) {
    setBusy(m.id);
    onError(null);
    try {
      const { metric } = await send<{ metric: OrgMetric }>(`/api/metrics/${m.id}`, 'PATCH', { archived });
      setMetrics((list) => list?.map((x) => (x.id === m.id ? metric : x)) ?? null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Metrics</h2>
        <p className="text-sm text-neutral-400">
          Metrics your organisation approved. Ask the agent to propose one, for example “Track engineering hires in
          the last 90 days as a metric”; it is checked against your data and saved only when you approve it.
        </p>
      </div>
      {metrics === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : metrics.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-800 p-4 text-sm text-neutral-500">
          No approved metrics yet.
        </p>
      ) : (
        metrics.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 ${m.archived ? 'opacity-60' : ''}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-neutral-100">
                  {m.name}
                  {m.archived && <span className="ml-2 text-xs font-normal text-neutral-500">Archived</span>}
                </p>
                <p className="text-xs text-neutral-400">{m.description}</p>
                {m.formula && <p className="text-xs text-neutral-300">{m.formula}</p>}
                {m.filters.length > 0 && <p className="text-xs text-neutral-500">Filters: {m.filters.join('; ')}</p>}
                {m.window && <p className="text-xs text-neutral-500">Period: {m.window}</p>}
                {m.error && <p className="text-xs text-amber-300">No longer runs: {m.error}</p>}
                <p className="text-xs text-neutral-600">
                  Fields: {m.fieldsUsed.join(', ')} · Approved {dates.date(m.createdAt, 'medium')}
                </p>
              </div>
              <button
                onClick={() => void setArchived(m, !m.archived)}
                disabled={busy === m.id || (m.archived && m.error !== null)}
                className="shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
              >
                {m.archived ? 'Restore' : 'Archive'}
              </button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

interface DigestState {
  enabled: boolean;
  dayOfWeek: number;
  hour: number;
  recipients: string[];
  nextSendAt: string | null;
  lastSentAt: string | null;
  lastStatus: string | null;
  members: Array<{ email: string; name: string | null }>;
}

function DigestSection(props: { onError: (message: string | null) => void }) {
  const dates = useDates();
  const [digest, setDigest] = useState<DigestState | null>(null);
  const [draft, setDraft] = useState<Pick<DigestState, 'enabled' | 'dayOfWeek' | 'hour' | 'recipients'> | null>(null);
  const [busy, setBusy] = useState(false);
  const { onError } = props;

  const load = useCallback(
    (d: DigestState) => {
      setDigest(d);
      setDraft({ enabled: d.enabled, dayOfWeek: d.dayOfWeek, hour: d.hour, recipients: d.recipients });
    },
    [],
  );

  useEffect(() => {
    send<{ digest: DigestState }>('/api/settings/digest', 'GET')
      .then((d) => load(d.digest))
      .catch((err) => onError(err instanceof Error ? err.message : 'Could not load the digest settings.'));
  }, [load, onError]);

  async function save() {
    if (!draft) return;
    setBusy(true);
    onError(null);
    try {
      load((await send<{ digest: DigestState }>('/api/settings/digest', 'PUT', draft)).digest);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (email: string) =>
    setDraft((d) =>
      d && { ...d, recipients: d.recipients.includes(email) ? d.recipients.filter((r) => r !== email) : [...d.recipients, email] },
    );

  const dirty =
    digest !== null &&
    draft !== null &&
    (draft.enabled !== digest.enabled ||
      draft.dayOfWeek !== digest.dayOfWeek ||
      draft.hour !== digest.hour ||
      [...draft.recipients].sort().join() !== [...digest.recipients].sort().join());

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Weekly digest</h2>
        <p className="text-sm text-neutral-400">
          An email with headcount and the metrics that moved most, each with a short explanation and a link to its
          chart. It names no one. You can also ask the agent, for example “Email me a weekly digest on Mondays”.
        </p>
      </div>
      {digest === null || draft === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : (
        <div className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
          <label className="flex items-center gap-2 text-sm text-neutral-200">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            Send the weekly digest
          </label>
          <div className="flex flex-wrap gap-2 text-sm">
            <select
              aria-label="Day"
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
              value={draft.dayOfWeek}
              onChange={(e) => setDraft({ ...draft, dayOfWeek: Number(e.target.value) })}
            >
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Hour (UTC)"
              className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-neutral-100"
              value={draft.hour}
              onChange={(e) => setDraft({ ...draft, hour: Number(e.target.value) })}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00 UTC
                </option>
              ))}
            </select>
          </div>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-xs text-neutral-500">Recipients (Koora users in your organisation)</legend>
            {digest.members.map((m) => (
              <label key={m.email} className="flex items-center gap-2 text-sm text-neutral-300">
                <input type="checkbox" checked={draft.recipients.includes(m.email.toLowerCase())} onChange={() => toggle(m.email.toLowerCase())} />
                {m.name ? `${m.name} (${m.email})` : m.email}
              </label>
            ))}
          </fieldset>
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-neutral-500">
              {digest.enabled && digest.nextSendAt
                ? `Next: ${dates.dateTime(digest.nextSendAt, 'medium')}`
                : 'Off'}
              {digest.lastStatus && ` · Last: ${digest.lastStatus}`}
            </p>
            <button
              onClick={() => void save()}
              disabled={busy || !dirty || (draft.enabled && draft.recipients.length === 0)}
              className="shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
