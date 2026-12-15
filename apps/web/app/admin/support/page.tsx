import Link from 'next/link';
import { THREAD_STATUSES, inboxFilterSchema, listInbox, type InboxThread } from '@koora/agent';
import { consoleUser, formatDateTime } from '@/lib/console';

const STATUS_STYLE = { OPEN: 'text-teal-300', WAITING: 'text-amber-300', CLOSED: 'text-neutral-500' } as const;

/** The support inbox (O7): help threads grouped by organisation, newest activity first. */
export default async function SupportInboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleUser();
  const raw = await searchParams;
  const status = typeof raw.status === 'string' ? raw.status : 'OPEN';
  const parsed = inboxFilterSchema.safeParse({
    status: status === 'all' ? undefined : status,
    organisationId: typeof raw.organisationId === 'string' && raw.organisationId ? raw.organisationId : undefined,
  });
  const threads = await listInbox(parsed.success ? parsed.data : {});

  const groups = new Map<string, { name: string; threads: InboxThread[] }>();
  for (const t of threads) {
    const g = groups.get(t.organisationId) ?? { name: t.organisationName, threads: [] };
    g.threads.push(t);
    groups.set(t.organisationId, g);
  }

  const tabs = [...Object.entries(THREAD_STATUSES), ['all', 'All']] as [string, string][];
  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Support</h1>
          <p className="mt-1 text-sm text-neutral-400">Questions sent from the Help button, by organisation.</p>
        </div>
        <Link href="/admin/support/replies" className="text-sm text-teal-300 hover:underline">
          Saved replies
        </Link>
      </header>
      <nav className="flex gap-4 text-sm" aria-label="Status">
        {tabs.map(([key, label]) => (
          <Link
            key={key}
            href={`/admin/support?status=${key}`}
            aria-current={key === status ? 'page' : undefined}
            className={key === status ? 'text-white' : 'text-neutral-400 hover:text-neutral-200'}
          >
            {label}
          </Link>
        ))}
      </nav>
      {groups.size === 0 && <p className="text-sm text-neutral-500">Nothing here.</p>}
      {[...groups.entries()].map(([orgId, g]) => (
        <section key={orgId} className="rounded-2xl border border-neutral-800">
          <h2 className="border-b border-neutral-800 px-4 py-2 text-sm font-semibold text-neutral-300">
            {g.name} <span className="font-normal text-neutral-500">· {g.threads.length}</span>
          </h2>
          <ul className="divide-y divide-neutral-900">
            {g.threads.map((t) => (
              <li key={t.id}>
                <Link href={`/admin/support/${t.id}`} className="block px-4 py-3 hover:bg-neutral-900/60">
                  <span className="flex justify-between gap-4">
                    <span className="truncate text-white">{t.subject}</span>
                    <span className={`shrink-0 text-xs ${STATUS_STYLE[t.status]}`}>{THREAD_STATUSES[t.status]}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-neutral-500">
                    {t.lastMessage ? `${t.lastMessage.kind === 'NOTE' ? 'Note' : t.lastMessage.authorName}: ${t.lastMessage.body}` : ''}
                  </span>
                  <span className="block text-xs text-neutral-600">
                    {t.createdBy ?? 'Former member'} · {t.messageCount} messages · {formatDateTime(t.lastMessageAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
