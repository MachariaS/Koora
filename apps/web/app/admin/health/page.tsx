import { systemHealth } from '@koora/agent';
import { consoleUser } from '@/lib/console';
import { queueCounts } from '@/lib/queues';

function bytes(n: number | null): string {
  if (n === null) return 'Unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

function Stat({ label, value, note, bad }: { label: string; value: string; note?: string; bad?: boolean }) {
  return (
    <div className="rounded-2xl border border-neutral-800 p-4">
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${bad ? 'text-red-400' : 'text-white'}`}>{value}</p>
      {note && <p className="mt-1 text-xs text-neutral-500">{note}</p>}
    </div>
  );
}

/** Queues, syncs, imports, agent use and database size across Koora (O5). */
export default async function HealthPage() {
  await consoleUser();
  const [health, queues] = await Promise.all([systemHealth(), queueCounts()]);
  const imports = queues?.find((q) => q.name === 'imports') ?? null;
  const dlq = queues?.find((q) => q.name === 'imports-dlq') ?? null;
  const deadLetters = dlq ? dlq.waiting + dlq.active + dlq.delayed + dlq.failed : 0;

  return (
    <main className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-white">System health</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Read when the page loads. API errors and slow routes live in the error tracker and Vercel, not here yet.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Import queue"
          value={imports ? String(imports.waiting + imports.active + imports.delayed) : 'Unreachable'}
          note={imports ? `${imports.active} running, ${imports.waiting} waiting, ${imports.delayed} delayed` : 'Redis did not answer within two seconds.'}
          bad={!imports}
        />
        <Stat
          label="Failed jobs"
          value={imports && dlq ? String(imports.failed + deadLetters) : '—'}
          note={imports && dlq ? `${imports.failed} failed, ${deadLetters} in the dead-letter queue` : undefined}
          bad={!!imports && imports.failed + deadLetters > 0}
        />
        <Stat
          label="Imports, 7 days"
          value={String(health.imports7d.total)}
          note={`${health.imports7d.failed} failed`}
          bad={health.imports7d.failed > 0}
        />
        <Stat
          label="Agent, 7 days"
          value={String(health.agent7d.proposals)}
          note={`proposals, ${health.agent7d.applied} applied. Token cost is not tracked yet.`}
        />
        <Stat label="Database size" value={bytes(health.databaseBytes)} />
        <Stat label="Organisations" value={String(health.organisations)} />
        <Stat label="People" value={String(health.users)} />
      </section>

      <section>
        <h2 className="text-lg font-semibold text-white">Sync failure rate by connector</h2>
        <p className="mt-1 text-sm text-neutral-400">A source counts as failing when its last sync failed.</p>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
            <thead className="bg-neutral-900 text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">Connector</th>
                <th className="px-4 py-3 text-right font-medium">Sources</th>
                <th className="px-4 py-3 text-right font-medium">Failing</th>
                <th className="px-4 py-3 text-right font-medium">Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800 text-neutral-200">
              {health.syncByConnector.map((r) => (
                <tr key={r.kind}>
                  <td className="px-4 py-3">{r.kind}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.sources}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.failing}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${r.failureRate > 0 ? 'text-red-400' : ''}`}>
                    {Math.round(r.failureRate * 100)}%
                  </td>
                </tr>
              ))}
              {health.syncByConnector.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-neutral-500">
                    No sources connected anywhere yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
