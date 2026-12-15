'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  COUNTRY_CODES,
  CURRENCIES,
  DATE_FORMATS,
  GOALS,
  INDUSTRIES,
  MONTHS,
  SIZE_BANDS,
  SYSTEM_OPTIONS,
} from '@koora/agent/organisationOptions';

const STEPS = ['Organisation', 'Contact', 'Settings', 'Context', 'Team'] as const;

const INPUT =
  'w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:border-teal-500 focus:outline-none';
const LABEL = 'block space-y-1.5 text-sm text-neutral-300';
const CHIP = 'rounded-full border px-3 py-1 text-xs transition-colors';
const CHIP_ON = 'border-teal-500 bg-teal-500/15 text-teal-200';
const CHIP_OFF = 'border-neutral-700 text-neutral-300 hover:border-neutral-500';
const PRIMARY =
  'rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50';
const SECONDARY = 'rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:border-neutral-500 disabled:opacity-50';

type Role = 'ADMIN' | 'MEMBER' | 'VIEWER';

interface Contact {
  name: string;
  email: string;
  phone: string;
  address: string;
}

const emptyContact = (): Contact => ({ name: '', email: '', phone: '', address: '' });

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function timeZones(current: string): string[] {
  const list = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return list.includes(current) ? list : [current, ...list];
}

const nullIfBlank = (v: string) => (v.trim() ? v.trim() : null);

function contactBody(c: Contact) {
  return { name: c.name.trim(), email: c.email.trim(), phone: nullIfBlank(c.phone), address: nullIfBlank(c.address) };
}

/**
 * The sign-up wizard (O1). Only the organisation's name is required; every
 * other step can be skipped and filled in later under Settings. Nothing is
 * saved until the last step, so leaving half-way leaves nothing behind.
 */
export function OnboardingWizard({ defaultName, defaultEmail }: { defaultName: string; defaultEmail: string }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefillNote, setPrefillNote] = useState<string | null>(null);

  // Step 1
  const [website, setWebsite] = useState('');
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [industry, setIndustry] = useState('');
  const [sizeBand, setSizeBand] = useState('');
  const [countries, setCountries] = useState<string[]>(['KE']);
  const [locations, setLocations] = useState('');
  // Step 2
  const [primary, setPrimary] = useState<Contact>({ ...emptyContact(), name: defaultName, email: defaultEmail });
  const [separateBilling, setSeparateBilling] = useState(false);
  const [billing, setBilling] = useState<Contact>(emptyContact());
  // Step 3
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Nairobi');
  const [currency, setCurrency] = useState('KES');
  const [fiscalYearStart, setFiscalYearStart] = useState(1);
  const [dateFormat, setDateFormat] = useState<keyof typeof DATE_FORMATS>('DMY');
  // Step 4
  const [systems, setSystems] = useState<{ hr: string; ats: string; payroll: string }>({ hr: '', ats: '', payroll: '' });
  const [goals, setGoals] = useState<string[]>([]);
  // Step 5
  const [invites, setInvites] = useState<{ email: string; role: Role }[]>([{ email: '', role: 'MEMBER' }]);

  const zones = useMemo(() => timeZones(timezone), [timezone]);

  async function prefill() {
    setError(null);
    setPrefillNote(null);
    setBusy(true);
    try {
      const res = await fetch('/api/onboarding/prefill', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ website }),
      });
      const body = await res.json();
      if (!res.ok) {
        setPrefillNote(body.error ?? 'We could not read that website. Fill in the details yourself.');
        return;
      }
      const found: string[] = [];
      if (body.name && !name) {
        setName(body.name);
        found.push('name');
      }
      if (body.logoUrl && !logoUrl) {
        setLogoUrl(body.logoUrl);
        found.push('logo');
      }
      if (body.industry && !industry) {
        setIndustry(body.industry);
        found.push('industry');
      }
      if (!/^https?:\/\//i.test(website)) setWebsite(`https://${website}`);
      setPrefillNote(found.length ? `Filled in the ${found.join(', ')} from the website. Check them before you go on.` : 'Nothing to fill in from that website.');
    } finally {
      setBusy(false);
    }
  }

  function toggle(list: string[], value: string, set: (v: string[]) => void) {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  function canContinue(): string | null {
    if (step === 0 && name.trim().length < 2) return 'Give the organisation a name.';
    if (step === 1 && (primary.name.trim() || primary.email.trim()) && !(primary.name.trim() && primary.email.trim())) {
      return 'Add both a name and an email for the contact, or leave both blank.';
    }
    if (step === 1 && separateBilling && !(billing.name.trim() && billing.email.trim())) {
      return 'Add a name and an email for the billing contact.';
    }
    return null;
  }

  function next() {
    const problem = canContinue();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  async function finish() {
    const problem = canContinue();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(true);
    const w = website.trim();
    const body = {
      organisation: {
        name: name.trim(),
        legalName: nullIfBlank(legalName),
        website: w ? (/^https?:\/\//i.test(w) ? w : `https://${w}`) : null,
        logoUrl: nullIfBlank(logoUrl),
        industry: industry || null,
        sizeBand: sizeBand || null,
        countries,
        locations: locations
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean),
      },
      contacts: {
        primary: primary.name.trim() && primary.email.trim() ? contactBody(primary) : null,
        billing: separateBilling ? contactBody(billing) : null,
      },
      preferences: { timezone, currency, fiscalYearStart, dateFormat },
      context: {
        systemsUsed: { hr: systems.hr || null, ats: systems.ats || null, payroll: systems.payroll || null },
        goals,
      },
      invites: invites.filter((i) => i.email.trim()).map((i) => ({ email: i.email.trim(), role: i.role })),
    };
    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok) {
        setError(result.error ?? 'Something went wrong. Try again.');
        if (res.status === 409) router.replace('/dashboard');
        return;
      }
      const suggested: string[] = result.suggestedConnectors ?? [];
      router.replace(`/data-sources?welcome=1${suggested.length ? `&suggested=${suggested.join(',')}` : ''}`);
      router.refresh();
    } catch {
      setError('Could not reach Koora. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  const last = step === STEPS.length - 1;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-teal-400">Set up Koora</p>
        <h1 className="text-2xl font-semibold text-white">Tell us about your organisation</h1>
        <p className="text-sm text-neutral-400">
          Only the name is required. You can skip the rest and change any of it later in Settings.
        </p>
      </header>

      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => (i < step ? setStep(i) : undefined)}
              disabled={i > step}
              aria-current={i === step ? 'step' : undefined}
              className={`${CHIP} ${i === step ? CHIP_ON : i < step ? CHIP_OFF : 'border-neutral-800 text-neutral-600'}`}
            >
              {i + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      <section className="space-y-5 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-6">
        {step === 0 && (
          <>
            <div className="space-y-1.5">
              <label htmlFor="website" className="text-sm text-neutral-300">
                Website <span className="text-neutral-500">(optional)</span>
              </label>
              <div className="flex gap-2">
                <input
                  id="website"
                  className={INPUT}
                  placeholder="https://example.co.ke"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
                <button type="button" className={SECONDARY} disabled={busy || website.trim().length < 4} onClick={() => void prefill()}>
                  Fill in from website
                </button>
              </div>
              {prefillNote && <p className="text-xs text-neutral-400">{prefillNote}</p>}
            </div>
            <label className={LABEL}>
              <span>Organisation name</span>
              <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
            </label>
            <label className={LABEL}>
              <span>
                Legal name <span className="text-neutral-500">(if different)</span>
              </span>
              <input className={INPUT} value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={120} />
            </label>
            <label className={LABEL}>
              <span>
                Logo address <span className="text-neutral-500">(https://, optional)</span>
              </span>
              <div className="flex items-center gap-3">
                <input className={INPUT} value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} maxLength={500} />
                {logoUrl.startsWith('https://') && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoUrl} alt="" className="h-9 w-9 shrink-0 rounded bg-white object-contain p-0.5" />
                )}
              </div>
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={LABEL}>
                <span>Industry</span>
                <select className={INPUT} value={industry} onChange={(e) => setIndustry(e.target.value)}>
                  <option value="">Choose…</option>
                  {INDUSTRIES.map((i) => (
                    <option key={i}>{i}</option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>Number of employees</span>
                <select className={INPUT} value={sizeBand} onChange={(e) => setSizeBand(e.target.value)}>
                  <option value="">Choose…</option>
                  {Object.entries(SIZE_BANDS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm text-neutral-300">Countries you employ people in</legend>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                {COUNTRY_CODES.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={countries.includes(code)}
                    onClick={() => toggle(countries, code, setCountries)}
                    className={`${CHIP} ${countries.includes(code) ? CHIP_ON : CHIP_OFF}`}
                  >
                    {countryName(code)}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className={LABEL}>
              <span>
                Main locations <span className="text-neutral-500">(comma-separated, e.g. Nairobi, Mombasa)</span>
              </span>
              <input className={INPUT} value={locations} onChange={(e) => setLocations(e.target.value)} />
            </label>
          </>
        )}

        {step === 1 && (
          <>
            <ContactFields title="Primary contact" value={primary} onChange={setPrimary} />
            <label className="flex items-center gap-2 text-sm text-neutral-300">
              <input type="checkbox" checked={separateBilling} onChange={(e) => setSeparateBilling(e.target.checked)} />
              Billing goes to someone else
            </label>
            {separateBilling && <ContactFields title="Billing contact" value={billing} onChange={setBilling} />}
          </>
        )}

        {step === 2 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={LABEL}>
              <span>Time zone</span>
              <select className={INPUT} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              <span>Currency</span>
              <select className={INPUT} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              <span>Fiscal year starts in</span>
              <select className={INPUT} value={fiscalYearStart} onChange={(e) => setFiscalYearStart(Number(e.target.value))}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              <span>Date format</span>
              <select className={INPUT} value={dateFormat} onChange={(e) => setDateFormat(e.target.value as keyof typeof DATE_FORMATS)}>
                {Object.entries(DATE_FORMATS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {step === 3 && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              {(
                [
                  ['hr', 'HR system'],
                  ['ats', 'Recruiting (ATS)'],
                  ['payroll', 'Payroll'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className={LABEL}>
                  <span>{label}</span>
                  <select className={INPUT} value={systems[key]} onChange={(e) => setSystems({ ...systems, [key]: e.target.value })}>
                    <option value="">Choose…</option>
                    {SYSTEM_OPTIONS[key].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm text-neutral-300">What do you want to see first?</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(GOALS).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={goals.includes(key)}
                    onClick={() => toggle(goals, key, setGoals)}
                    className={`${CHIP} ${goals.includes(key) ? CHIP_ON : CHIP_OFF}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-neutral-500">This picks your first dashboard. You can add others any time.</p>
            </fieldset>
          </>
        )}

        {step === 4 && (
          <div className="space-y-3">
            <p className="text-sm text-neutral-400">
              Invite colleagues now, or later from Settings → Team. They join when they sign in with that email.
            </p>
            {invites.map((invite, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className={INPUT}
                  type="email"
                  placeholder="colleague@example.co.ke"
                  value={invite.email}
                  onChange={(e) => setInvites(invites.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))}
                />
                <select
                  className={`${INPUT} w-32`}
                  value={invite.role}
                  onChange={(e) => setInvites(invites.map((x, j) => (j === i ? { ...x, role: e.target.value as Role } : x)))}
                >
                  <option value="ADMIN">Admin</option>
                  <option value="MEMBER">Member</option>
                  <option value="VIEWER">Viewer</option>
                </select>
              </div>
            ))}
            {invites.length < 20 && (
              <button type="button" className="text-xs text-teal-300 hover:text-teal-200" onClick={() => setInvites([...invites, { email: '', role: 'MEMBER' }])}>
                + Add another
              </button>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300 ring-1 ring-red-500/30">
            {error}
          </p>
        )}
      </section>

      <div className="flex items-center justify-between">
        <button type="button" className={SECONDARY} disabled={busy || step === 0} onClick={() => setStep((s) => s - 1)}>
          Back
        </button>
        <div className="flex gap-2">
          {step > 0 && !last && (
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setStep((s) => s + 1)}>
              Skip
            </button>
          )}
          {last ? (
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void finish()}>
              {busy ? 'Setting up…' : 'Create organisation'}
            </button>
          ) : (
            <button type="button" className={PRIMARY} disabled={busy} onClick={next}>
              Continue
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ContactFields({ title, value, onChange }: { title: string; value: Contact; onChange: (c: Contact) => void }) {
  const set = (key: keyof Contact) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [key]: e.target.value });
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-white">{title}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          <span>Name</span>
          <input className={INPUT} value={value.name} onChange={set('name')} maxLength={120} />
        </label>
        <label className={LABEL}>
          <span>Work email</span>
          <input className={INPUT} type="email" value={value.email} onChange={set('email')} maxLength={200} />
        </label>
        <label className={LABEL}>
          <span>Phone</span>
          <input className={INPUT} type="tel" value={value.phone} onChange={set('phone')} maxLength={40} />
        </label>
        <label className={LABEL}>
          <span>Address</span>
          <input className={INPUT} value={value.address} onChange={set('address')} maxLength={300} />
        </label>
      </div>
    </fieldset>
  );
}
