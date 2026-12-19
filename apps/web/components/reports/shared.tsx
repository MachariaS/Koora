'use client';

import { useState } from 'react';

export async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data as T;
}

export const message = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.');

export const PRIMARY = 'h-[38px] rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50';
export const SECONDARY = 'h-[38px] rounded-xl border border-neutral-700 px-4 text-xs font-medium text-neutral-200 transition hover:border-neutral-600 disabled:opacity-50';
export const FIELD = 'rounded-xl border border-neutral-800 bg-neutral-950/60 px-3 text-sm text-neutral-200 [color-scheme:dark] focus:outline-none focus:ring-1 focus:ring-teal-500';

export interface Member {
  email: string;
  name: string | null;
}

/** Picks who a report goes to: people in the organisation, or any other address. */
export function Recipients({ value, members, onChange }: { value: string[]; members: Member[]; onChange: (next: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const known = new Map(members.map((m) => [m.email.toLowerCase(), m]));
  const add = (email: string) => {
    const clean = email.trim().toLowerCase();
    if (clean && !value.includes(clean)) onChange([...value, clean]);
  };
  const free = members.filter((m) => !value.includes(m.email.toLowerCase()));
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed.trim());
  return (
    <fieldset>
      <legend className="text-xs font-medium text-neutral-300">Goes to</legend>
      {value.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {value.map((email) => {
            const member = known.get(email);
            return (
              <li key={email} className="flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-950/60 py-1 pl-3 pr-1 text-xs text-neutral-200">
                <span>{member?.name || email}</span>
                {!member && <span className="text-amber-300">Outside your organisation</span>}
                <button type="button" aria-label={`Remove ${email}`} onClick={() => onChange(value.filter((e) => e !== email))} className="rounded px-1.5 py-0.5 text-neutral-500 hover:text-neutral-200">×</button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {free.length > 0 && (
          <select aria-label="Add a member" value="" onChange={(e) => add(e.target.value)} className={`${FIELD} h-[38px]`}>
            <option value="">Add a member…</option>
            {free.map((m) => <option key={m.email} value={m.email}>{m.name ? `${m.name} (${m.email})` : m.email}</option>)}
          </select>
        )}
        <input
          type="email"
          aria-label="Add another email address"
          placeholder="Another email address"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (valid) { add(typed); setTyped(''); }
          }}
          className={`${FIELD} h-[38px] w-56`}
        />
        <button type="button" disabled={!valid} onClick={() => { add(typed); setTyped(''); }} className={SECONDARY}>Add</button>
      </div>
      <p className="mt-2 text-xs text-neutral-500">People outside your organisation get the PDF only, with no link into Koora.</p>
    </fieldset>
  );
}
