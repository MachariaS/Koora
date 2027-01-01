'use client';

import { useEffect, useState } from 'react';

interface Branding {
  name: string;
  brandLogoUrl: string | null;
  managedBy: string | null;
  clients: string[];
}

/**
 * Agency branding (F4.2): the logo an organisation puts on the weekly digest
 * and reports of the client organisations it manages, and which clients those are.
 * Owners and Admins can change it; undo puts the previous logo back.
 */
export function BrandingSection({
  onError,
  agencyOnly = false,
}: {
  onError: (message: string | null) => void;
  /** Show nothing unless the organisation manages clients or is managed (O2: the logo itself is edited in Profile). */
  agencyOnly?: boolean;
}) {
  const [data, setData] = useState<Branding | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [logo, setLogo] = useState('');
  const [busy, setBusy] = useState(false);
  const [previous, setPrevious] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const [brandingRes, teamRes] = await Promise.all([fetch('/api/organisation/branding'), fetch('/api/team')]);
      if (brandingRes.ok) {
        const json = (await brandingRes.json()) as Branding;
        setData(json);
        setLogo(json.brandLogoUrl ?? '');
      }
      if (teamRes.ok) setCanEdit(Boolean(((await teamRes.json()) as { canManage?: boolean }).canManage));
    })();
  }, []);

  async function save(value: string | null) {
    setBusy(true);
    onError(null);
    try {
      const res = await fetch('/api/organisation/branding', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandLogoUrl: value }),
      });
      const json = (await res.json().catch(() => ({}))) as { brandLogoUrl?: string | null; previous?: string | null; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not save the logo.');
      setData((d) => (d ? { ...d, brandLogoUrl: json.brandLogoUrl ?? null } : d));
      setLogo(json.brandLogoUrl ?? '');
      setPrevious(json.previous ?? null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save the logo.');
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;
  if (agencyOnly && data.clients.length === 0 && !data.managedBy) return null;
  const trimmed = logo.trim();
  const changed = trimmed !== (data.brandLogoUrl ?? '');

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Agency branding</h2>
        <p className="text-sm text-neutral-400">
          {data.clients.length > 0
            ? `${data.name} manages ${data.clients.join(', ')}. Their weekly digest and reports carry this logo and your name.`
            : 'Organisations you create as clients from the organisation menu carry this logo and your name on their weekly digest and reports.'}
          {data.managedBy ? ` ${data.name} is managed by ${data.managedBy}.` : ''}
        </p>
      </div>
      <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
        <label htmlFor="brand-logo" className="block text-xs text-neutral-400">
          Logo address (https://…, a PNG or JPG; a PDF cannot hold other kinds and shows your name instead)
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="brand-logo"
            value={logo}
            onChange={(e) => setLogo(e.target.value)}
            disabled={!canEdit || busy}
            placeholder="https://example.com/logo.png"
            className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-100 focus:border-teal-500 focus:outline-none disabled:opacity-60"
          />
          {canEdit && (
            <>
              <button
                onClick={() => void save(trimmed || null)}
                disabled={busy || !changed}
                className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-teal-500 disabled:opacity-40"
              >
                Save
              </button>
              {previous !== undefined && previous !== data.brandLogoUrl && (
                <button
                  onClick={() => void save(previous)}
                  disabled={busy}
                  className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:border-neutral-600"
                >
                  Undo
                </button>
              )}
            </>
          )}
        </div>
        {data.brandLogoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={data.brandLogoUrl} alt={`${data.name} logo`} className="h-10 max-w-[200px] rounded bg-white object-contain p-1" />
        )}
        {!canEdit && <p className="text-xs text-neutral-500">Only Owners and Admins can change the logo.</p>}
      </div>
    </section>
  );
}
