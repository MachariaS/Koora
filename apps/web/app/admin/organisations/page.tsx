import Link from 'next/link';
import {
  ACTIVATION_STAGES,
  COUNTRY_CODES,
  INDUSTRIES,
  SIZE_BANDS,
  listOrganisations,
  organisationFilterSchema,
} from '@koora/agent';
import { consoleUser, formatDate } from '@/lib/console';

const SELECT = 'rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm text-neutral-100';
const STAGE_LABEL = Object.fromEntries(ACTIVATION_STAGES.map((s) => [s.step, s.label]));

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every organisation, searchable and filtered (O5). Metadata and counts only. */
export default async function OrganisationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleUser();
  const raw = Object.fromEntries(
    Object.entries(await searchParams).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''),
  );
  const parsed = organisationFilterSchema.safeParse(raw);
  const filter = parsed.success ? parsed.data : {};
  const orgs = await listOrganisations(filter);

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-white">Organisations</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Last active is the latest action a person took that reached the organisation’s audit log. Every organisation is on the
          pilot plan until plans arrive.
        </p>
      </header>

      <form className="flex flex-wrap items-end gap-2" method="get">
        <input
          name="q"
          defaultValue={raw.q ?? ''}
          placeholder="Name, website or ID"
          className="w-56 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100"
        />
        <select name="industry" defaultValue={raw.industry ?? ''} className={SELECT} aria-label="Sector">
          <option value="">Any sector</option>
          {INDUSTRIES.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <select name="sizeBand" defaultValue={raw.sizeBand ?? ''} className={SELECT} aria-label="Size">
          <option value="">Any size</option>
          {Object.entries(SIZE_BANDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select name="country" defaultValue={raw.country ?? ''} className={SELECT} aria-label="Country">
          <option value="">Any country</option>
          {COUNTRY_CODES.map((c) => (
            <option key={c} value={c}>
              {countryName(c)}
            </option>
          ))}
        </select>
        <select name="stage" defaultValue={raw.stage ?? ''} className={SELECT} aria-label="Activation stage">
          <option value="">Any stage</option>
          {ACTIVATION_STAGES.map((s) => (
            <option key={s.step} value={s.step}>
              {s.label}
            </option>
          ))}
        </select>
        <select name="active" defaultValue={raw.active ?? ''} className={SELECT} aria-label="Last active">
          <option value="">Any activity</option>
          <option value="week">Active this week</option>
          <option value="month">Active in 30 days</option>
          <option value="dormant">Nothing for 30 days</option>
        </select>
        <label className="text-xs text-neutral-500">
          Signed up from
          <input type="date" name="signedUpFrom" defaultValue={raw.signedUpFrom ?? ''} className={`${SELECT} ml-1`} />
        </label>
        <label className="text-xs text-neutral-500">
          to
          <input type="date" name="signedUpTo" defaultValue={raw.signedUpTo ?? ''} className={`${SELECT} ml-1`} />
        </label>
        <button className="rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500">Filter</button>
        <Link href="/admin/organisations" className="px-2 py-1.5 text-sm text-neutral-400 hover:text-neutral-200">
          Clear
        </Link>
      </form>
      {!parsed.success && <p className="text-sm text-amber-300">Some filters were not understood and were left out.</p>}

      <p className="text-sm text-neutral-500">
        {orgs.length} organisation{orgs.length === 1 ? '' : 's'}
        {orgs.length === 500 && ' (the newest 500)'}
      </p>
      <div className="overflow-x-auto rounded-2xl border border-neutral-800">
        <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
          <thead className="bg-neutral-900 text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-medium">Organisation</th>
              <th className="px-4 py-3 font-medium">Sector</th>
              <th className="px-4 py-3 font-medium">Size</th>
              <th className="px-4 py-3 font-medium">Countries</th>
              <th className="px-4 py-3 font-medium">Signed up</th>
              <th className="px-4 py-3 font-medium">Stage</th>
              <th className="px-4 py-3 font-medium">Last active</th>
              <th className="px-4 py-3 text-right font-medium">Members</th>
              <th className="px-4 py-3 text-right font-medium">Sources</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800 text-neutral-200">
            {orgs.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-3">
                  <Link href={`/admin/organisations/${o.id}`} className="text-teal-300 hover:underline">
                    {o.name}
                  </Link>
                </td>
                <td className="px-4 py-3 text-neutral-400">{o.industry ?? '—'}</td>
                <td className="px-4 py-3 text-neutral-400">{o.sizeBand ? SIZE_BANDS[o.sizeBand] : '—'}</td>
                <td className="px-4 py-3 text-neutral-400">{o.countries.join(', ') || '—'}</td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-400">{formatDate(o.createdAt)}</td>
                <td className="px-4 py-3 text-neutral-400">{o.stage ? STAGE_LABEL[o.stage] : '—'}</td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-400">{formatDate(o.lastActiveAt)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{o.members}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {o.sources}
                  {o.failingSources > 0 && <span className="ml-1 text-red-400">({o.failingSources} failing)</span>}
                </td>
              </tr>
            ))}
            {orgs.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-neutral-500">
                  No organisations match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
