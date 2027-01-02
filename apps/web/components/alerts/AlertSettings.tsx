'use client';

import { useState } from 'react';
import type { AlertsPageView } from '@koora/agent';
import { ALERT_SENSITIVITIES, type AlertSensitivity } from '@koora/agent/organisationOptions';
import { call, message } from '@/components/reports/shared';

const LEVELS = Object.entries(ALERT_SENSITIVITIES) as Array<[AlertSensitivity, (typeof ALERT_SENSITIVITIES)[AlertSensitivity]]>;

/** How easily alerts come, for everyone, and what is this person's own: emails and what they muted. */
export function AlertSettings({ view, manager, onChanged }: { view: AlertsPageView; manager: boolean; onChanged: () => void }) {
  // What was just chosen shows at once; the server's answer follows.
  const [sensitivity, setSensitivity] = useState(view.sensitivity);
  const [emails, setEmails] = useState(view.emails);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(what: string, request: () => Promise<unknown>, undo?: () => void) {
    setBusy(what);
    setError(null);
    try {
      await request();
      onChanged();
    } catch (err) {
      undo?.();
      setError(message(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-5 rounded-2xl border border-neutral-800 bg-neutral-900/40 p-5">
      <fieldset disabled={!manager || busy !== null}>
        <legend className="text-sm font-semibold text-white">How many alerts</legend>
        <p className="mt-1 text-xs text-neutral-500">{manager ? 'For everyone in your organisation.' : 'For everyone in your organisation. An Owner or Admin can change it.'}</p>
        <div className="mt-3 space-y-2.5">
          {LEVELS.map(([key, { label, note }]) => (
            <label key={key} className={`flex items-start gap-2.5 text-sm ${manager ? 'cursor-pointer' : ''}`}>
              <input
                type="radio"
                name="sensitivity"
                value={key}
                checked={sensitivity === key}
                onChange={() => {
                  const before = sensitivity;
                  setSensitivity(key);
                  void save('sensitivity', () => call('/api/alerts/settings', 'PUT', { sensitivity: key }), () => setSensitivity(before));
                }}
                className="mt-0.5 accent-teal-500"
              />
              <span>
                <span className="text-neutral-200">{label}</span>
                <span className="block text-xs leading-relaxed text-neutral-500">{note}</span>
              </span>
            </label>
          ))}
        </div>
        {busy === 'sensitivity' && <p role="status" className="mt-2 text-xs text-neutral-400">Checking your dashboards again…</p>}
      </fieldset>

      <div className="border-t border-neutral-800 pt-4">
        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={emails}
            disabled={busy !== null}
            onChange={(e) => {
              const on = e.target.checked;
              setEmails(on);
              void save('emails', () => call('/api/alerts', 'PATCH', { emails: on }), () => setEmails(!on));
            }}
            className="mt-0.5 accent-teal-500"
          />
          <span>
            <span className="text-neutral-200">Email me new alerts</span>
            <span className="block text-xs leading-relaxed text-neutral-500">In the morning, and only when there is something new.</span>
          </span>
        </label>
      </div>

      <div className="border-t border-neutral-800 pt-4">
        <h2 className="text-sm font-semibold text-white">Muted for you</h2>
        {view.mutes.length === 0 ? (
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">Nothing. To mute something, use the button on an alert, or the bell on a dashboard card.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {view.mutes.map(({ key, label }) => (
              <li key={key} className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0 break-words text-neutral-300">{label}</span>
                <button
                  type="button"
                  disabled={busy !== null}
                  aria-label={`Unmute ${label}`}
                  onClick={() => void save(key, () => call('/api/alerts/mutes', 'POST', { key, muted: false }))}
                  className="shrink-0 text-xs font-medium text-teal-300 hover:text-teal-200 disabled:opacity-50"
                >
                  Unmute
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </section>
  );
}
