'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  COUNTRY_CODES,
  CURRENCIES,
  DATE_FORMATS,
  GOALS,
  INDUSTRIES,
  MONTHS,
  SIZE_BANDS,
  SYSTEM_OPTIONS,
  WEEKDAYS,
} from '@koora/agent/organisationOptions';

interface Contact {
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
}

interface Profile {
  id: string;
  name: string;
  legalName: string | null;
  website: string | null;
  logoUrl: string | null;
  industry: string | null;
  sizeBand: keyof typeof SIZE_BANDS | null;
  countries: string[];
  locations: string[];
  timezone: string;
  currency: string;
  fiscalYearStart: number;
  weekStart: number;
  dateFormat: keyof typeof DATE_FORMATS;
  systemsUsed: { hr?: string | null; ats?: string | null; payroll?: string | null };
  goals: string[];
  contacts: { primary: Contact | null; billing: Contact | null } | null;
}

type Section = 'profile' | 'contacts' | 'preferences' | 'context';

const INPUT =
  'w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-teal-500 focus:outline-none disabled:opacity-60';
const LABEL = 'block space-y-1.5 text-sm text-neutral-300';
const CHIP = 'rounded-full border px-3 py-1 text-xs transition-colors disabled:cursor-default';
const CHIP_ON = 'border-teal-500 bg-teal-500/15 text-teal-200';
const CHIP_OFF = 'border-neutral-700 text-neutral-300 hover:border-neutral-500';
const PRIMARY = 'rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50';
const BUTTON = 'rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50';

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const blankToNull = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

/** What each section sends, built from a profile, so undo can send the previous one back. */
function sectionData(section: Section, p: Profile): unknown {
  switch (section) {
    case 'profile':
      return {
        name: p.name.trim(),
        legalName: blankToNull(p.legalName),
        website: blankToNull(p.website),
        logoUrl: blankToNull(p.logoUrl),
        industry: p.industry || null,
        sizeBand: p.sizeBand || null,
        countries: p.countries,
        locations: p.locations.map((l) => l.trim()).filter(Boolean),
      };
    case 'contacts': {
      const c = (x: Contact | null | undefined) =>
        x && (x.name.trim() || x.email.trim())
          ? { name: x.name.trim(), email: x.email.trim(), phone: blankToNull(x.phone), address: blankToNull(x.address) }
          : null;
      return { primary: c(p.contacts?.primary), billing: c(p.contacts?.billing) };
    }
    case 'preferences':
      return { timezone: p.timezone, currency: p.currency, fiscalYearStart: p.fiscalYearStart, weekStart: p.weekStart, dateFormat: p.dateFormat };
    case 'context':
      return {
        systemsUsed: { hr: p.systemsUsed.hr || null, ats: p.systemsUsed.ats || null, payroll: p.systemsUsed.payroll || null },
        goals: p.goals,
      };
  }
}

/**
 * One tab of the organisation's details (O2): Profile, Contacts or
 * Preferences (with what the organisation uses Koora for). Owners and Admins
 * edit; everyone else sees the profile read-only. Each save can be undone.
 */
export function OrganisationProfileSection({ tab, onError }: { tab: 'profile' | 'contacts' | 'preferences'; onError: (msg: string | null) => void }) {
  const [saved, setSaved] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<Profile | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<{ section: Section; previous: Profile } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/organisation/profile');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      onError(body.error ?? 'Could not load the organisation’s details.');
      return;
    }
    setSaved(body.profile);
    setDraft(body.profile);
    setCanEdit(body.canEdit);
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const zones = useMemo(() => {
    const list = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return draft && !list.includes(draft.timezone) ? [draft.timezone, ...list] : list;
  }, [draft]);

  async function save(section: Section, data: unknown, isUndo = false) {
    if (!saved) return;
    setBusy(true);
    onError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/organisation/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ section, data }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        onError(body.error ?? 'Could not save.');
        return;
      }
      setSaved(body.profile);
      setDraft(body.profile);
      if (isUndo) {
        setUndo(null);
        setNotice('Change undone.');
      } else if (body.changed.length) {
        setUndo({ section, previous: body.previous });
        setNotice('Saved.');
      } else {
        setNotice('Nothing changed.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (!draft || !saved) return <div className="h-40 animate-pulse rounded-2xl bg-neutral-900" />;

  const readOnly = !canEdit || busy;
  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft({ ...draft, [key]: value });
  const toggle = (key: 'countries' | 'goals', value: string) =>
    set(key, draft[key].includes(value) ? draft[key].filter((v) => v !== value) : [...draft[key], value]);
  const dirty = (section: Section) => JSON.stringify(sectionData(section, draft)) !== JSON.stringify(sectionData(section, saved));

  const footer = (section: Section) =>
    canEdit && (
      <div className="flex items-center gap-3">
        <button type="button" className={PRIMARY} disabled={busy || !dirty(section)} onClick={() => void save(section, sectionData(section, draft))}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {dirty(section) && (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => setDraft(saved)}>
            Discard changes
          </button>
        )}
      </div>
    );

  return (
    <div className="space-y-6">
      {!canEdit && (
        <p className="text-sm text-neutral-400">Only Owners and Admins can change the organisation’s details.</p>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs text-neutral-300">
          <span>{notice}</span>
          {undo && (
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void save(undo.section, sectionData(undo.section, undo.previous), true)}>
              Undo
            </button>
          )}
        </div>
      )}

      {tab === 'profile' && (
        <section className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={LABEL}>
              <span>Organisation name</span>
              <input className={INPUT} disabled={readOnly} value={draft.name} maxLength={80} onChange={(e) => set('name', e.target.value)} />
            </label>
            <label className={LABEL}>
              <span>Legal name</span>
              <input className={INPUT} disabled={readOnly} value={draft.legalName ?? ''} maxLength={120} onChange={(e) => set('legalName', e.target.value)} />
            </label>
            <label className={LABEL}>
              <span>Website</span>
              <input className={INPUT} disabled={readOnly} value={draft.website ?? ''} placeholder="https://" onChange={(e) => set('website', e.target.value)} />
            </label>
            <label className={LABEL}>
              <span>Logo address (also used on branded reports)</span>
              <div className="flex items-center gap-3">
                <input className={INPUT} disabled={readOnly} value={draft.logoUrl ?? ''} placeholder="https://" onChange={(e) => set('logoUrl', e.target.value)} />
                {draft.logoUrl?.startsWith('https://') && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={draft.logoUrl} alt="" className="h-9 w-9 shrink-0 rounded bg-white object-contain p-0.5" />
                )}
              </div>
            </label>
            <label className={LABEL}>
              <span>Industry</span>
              <select className={INPUT} disabled={readOnly} value={draft.industry ?? ''} onChange={(e) => set('industry', e.target.value || null)}>
                <option value="">Not set</option>
                {INDUSTRIES.map((i) => (
                  <option key={i}>{i}</option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              <span>Number of employees</span>
              <select
                className={INPUT}
                disabled={readOnly}
                value={draft.sizeBand ?? ''}
                onChange={(e) => set('sizeBand', (e.target.value || null) as Profile['sizeBand'])}
              >
                <option value="">Not set</option>
                {Object.entries(SIZE_BANDS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm text-neutral-300">Countries</legend>
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
              {[...new Set([...draft.countries, ...COUNTRY_CODES])].map((code) => (
                <button
                  key={code}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={draft.countries.includes(code)}
                  onClick={() => toggle('countries', code)}
                  className={`${CHIP} ${draft.countries.includes(code) ? CHIP_ON : CHIP_OFF}`}
                >
                  {countryName(code)}
                </button>
              ))}
            </div>
          </fieldset>
          <label className={LABEL}>
            <span>Main locations (comma-separated)</span>
            <input
              className={INPUT}
              disabled={readOnly}
              value={draft.locations.join(', ')}
              onChange={(e) => set('locations', e.target.value.split(','))}
            />
          </label>
          {footer('profile')}
        </section>
      )}

      {tab === 'contacts' && draft.contacts && (
        <section className="space-y-6">
          {(['primary', 'billing'] as const).map((kind) => {
            const c = draft.contacts?.[kind] ?? { name: '', email: '', phone: null, address: null };
            const update = (key: keyof Contact, value: string) =>
              set('contacts', { primary: draft.contacts?.primary ?? null, billing: draft.contacts?.billing ?? null, [kind]: { ...c, [key]: value } });
            return (
              <fieldset key={kind} className="space-y-3">
                <legend className="text-sm font-medium text-white">{kind === 'primary' ? 'Primary contact' : 'Billing contact'}</legend>
                {kind === 'billing' && <p className="text-xs text-neutral-500">Leave blank when billing goes to the primary contact.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={LABEL}>
                    <span>Name</span>
                    <input className={INPUT} disabled={readOnly} value={c.name} onChange={(e) => update('name', e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    <span>Work email</span>
                    <input className={INPUT} disabled={readOnly} type="email" value={c.email} onChange={(e) => update('email', e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    <span>Phone</span>
                    <input className={INPUT} disabled={readOnly} type="tel" value={c.phone ?? ''} onChange={(e) => update('phone', e.target.value)} />
                  </label>
                  <label className={LABEL}>
                    <span>Address</span>
                    <input className={INPUT} disabled={readOnly} value={c.address ?? ''} onChange={(e) => update('address', e.target.value)} />
                  </label>
                </div>
              </fieldset>
            );
          })}
          {footer('contacts')}
        </section>
      )}

      {tab === 'preferences' && (
        <>
          <section className="space-y-4">
            <h3 className="text-base font-semibold text-white">Dates and money</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={LABEL}>
                <span>Time zone</span>
                <select className={INPUT} disabled={readOnly} value={draft.timezone} onChange={(e) => set('timezone', e.target.value)}>
                  {zones.map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>Currency</span>
                <select className={INPUT} disabled={readOnly} value={draft.currency} onChange={(e) => set('currency', e.target.value)}>
                  {[...new Set([draft.currency, ...CURRENCIES])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>Fiscal year starts in</span>
                <select className={INPUT} disabled={readOnly} value={draft.fiscalYearStart} onChange={(e) => set('fiscalYearStart', Number(e.target.value))}>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>Week starts on</span>
                <select className={INPUT} disabled={readOnly} value={draft.weekStart} onChange={(e) => set('weekStart', Number(e.target.value))}>
                  {WEEKDAYS.map((d, i) => (
                    <option key={d} value={i + 1}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>Date format</span>
                <select
                  className={INPUT}
                  disabled={readOnly}
                  value={draft.dateFormat}
                  onChange={(e) => set('dateFormat', e.target.value as Profile['dateFormat'])}
                >
                  {Object.entries(DATE_FORMATS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-xs text-neutral-500">Dates across Koora use this format and time zone. The weekly hiring report covers seven days from the day your week starts.</p>
            {footer('preferences')}
          </section>

          <section className="space-y-4">
            <h3 className="text-base font-semibold text-white">Systems and goals</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  ['hr', 'HR system'],
                  ['ats', 'Recruiting (ATS)'],
                  ['payroll', 'Payroll'],
                ] as const
              ).map(([key, label]) => {
                const value = draft.systemsUsed[key] ?? '';
                const options: readonly string[] = SYSTEM_OPTIONS[key];
                return (
                  <label key={key} className={LABEL}>
                    <span>{label}</span>
                    <select
                      className={INPUT}
                      disabled={readOnly}
                      value={value}
                      onChange={(e) => set('systemsUsed', { ...draft.systemsUsed, [key]: e.target.value || null })}
                    >
                      <option value="">Not set</option>
                      {(value && !options.includes(value) ? [value, ...options] : options).map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(GOALS).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={draft.goals.includes(key)}
                  onClick={() => toggle('goals', key)}
                  className={`${CHIP} ${draft.goals.includes(key) ? CHIP_ON : CHIP_OFF}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {footer('context')}
          </section>
        </>
      )}
    </div>
  );
}
