import Link from 'next/link';
import { ADMIN_ACTIONS, adminLogActors, adminLogFilterSchema, listAdminLog } from '@koora/agent';
import { consoleUser, formatDateTime } from '@/lib/console';

const SELECT = 'rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm text-neutral-100';

function detailText(details: unknown): string {
  if (!details || typeof details !== 'object') return '';
  return Object.entries(details as Record<string, unknown>)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(', ');
}

/** Every staff action in the console: who, what, when and why (O8). */
export default async function ConsoleLogPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleUser();
  const raw = Object.fromEntries(
    Object.entries(await searchParams).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''),
  );
  const parsed = adminLogFilterSchema.safeParse(raw);
  const filter = parsed.success ? parsed.data : {};
  const [rows, actors] = await Promise.all([listAdminLog(filter), adminLogActors()]);

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-white">Console log</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Every action Koora staff take here, with the reason given for opening an organisation. Entries are kept after an
          organisation is deleted and cannot be edited.
        </p>
      </header>
      <form method="get" className="flex flex-wrap items-end gap-2">
        <select name="actorId" defaultValue={raw.actorId ?? ''} className={SELECT} aria-label="Staff member">
          <option value="">Anyone</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <select name="action" defaultValue={raw.action ?? ''} className={SELECT} aria-label="Action">
          <option value="">Any action</option>
          {Object.entries(ADMIN_ACTIONS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {raw.organisationId && <input type="hidden" name="organisationId" value={raw.organisationId} />}
        <button className="rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500">Filter</button>
        <Link href="/admin/log" className="px-2 py-1.5 text-sm text-neutral-400 hover:text-neutral-200">
          Clear
        </Link>
      </form>
      {raw.organisationId && <p className="text-sm text-neutral-400">One organisation only.</p>}
      <div className="overflow-x-auto rounded-2xl border border-neutral-800">
        <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
          <thead className="bg-neutral-900 text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-medium">When (UTC)</th>
              <th className="px-4 py-3 font-medium">Who</th>
              <th className="px-4 py-3 font-medium">What</th>
              <th className="px-4 py-3 font-medium">Organisation</th>
              <th className="px-4 py-3 font-medium">Reason and details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800 text-neutral-200">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-400">{formatDateTime(r.createdAt)}</td>
                <td className="px-4 py-3">{r.actor}</td>
                <td className="px-4 py-3">
                  {r.label}
                  {r.target && <span className="text-neutral-400"> · {r.target}</span>}
                </td>
                <td className="px-4 py-3">
                  {r.organisationId ? (
                    <Link href={`/admin/log?organisationId=${r.organisationId}`} className="text-teal-300 hover:underline">
                      {r.organisationName ?? r.organisationId}
                    </Link>
                  ) : (
                    <span className="text-neutral-500">—</span>
                  )}
                </td>
                <td className="px-4 py-3 text-neutral-400">
                  {r.reason}
                  {r.reason && r.details ? ' · ' : ''}
                  {detailText(r.details)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-neutral-500">
                  Nothing logged yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length === 200 && <p className="text-sm text-neutral-500">Showing the newest 200. Filter to see older entries.</p>}
    </main>
  );
}
