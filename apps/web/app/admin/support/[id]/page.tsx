import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SUPPORT_SCOPES, THREAD_STATUSES, getConsoleThread, listSavedReplies } from '@koora/agent';
import { RequestAccessForm, StaffReplyForm, ThreadStatusButtons } from '@/components/admin/ConsoleActions';
import { consoleUser, formatDateTime } from '@/lib/console';

const KIND_STYLE = {
  CUSTOMER: 'border-neutral-800',
  STAFF: 'border-teal-900 bg-teal-950/30',
  NOTE: 'border-amber-900 bg-amber-950/30',
} as const;

/** One help thread (O7): the conversation, internal notes, the grant, and the reply box. */
export default async function SupportThreadPage({ params }: { params: Promise<{ id: string }> }) {
  await consoleUser();
  const { id } = await params;
  const [thread, savedReplies] = await Promise.all([getConsoleThread(id), listSavedReplies()]);
  if (!thread) notFound();

  return (
    <main className="space-y-6">
      <Link href="/admin/support" className="text-sm text-neutral-400 hover:text-neutral-200">
        ← Support
      </Link>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-white">{thread.subject}</h1>
        <p className="text-sm text-neutral-400">
          <Link href={`/admin/organisations/${thread.organisationId}?why=support&detail=${encodeURIComponent(thread.subject)}`} className="text-teal-300 hover:underline">
            {thread.organisationName}
          </Link>{' '}
          · {thread.createdBy ? `${thread.createdBy.name ?? ''} ${thread.createdBy.email}`.trim() : 'Former member'} ·{' '}
          {formatDateTime(thread.createdAt)}
          {thread.pagePath && <> · asked from <code className="text-neutral-300">{thread.pagePath}</code></>}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-2 text-sm">
          <span className="text-neutral-300">{THREAD_STATUSES[thread.status]}</span>
          <ThreadStatusButtons threadId={thread.id} current={thread.status} />
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <ol className="space-y-3">
            {thread.messages.map((m) => (
              <li key={m.id} className={`rounded-xl border p-4 ${KIND_STYLE[m.kind]}`}>
                <p className="text-xs text-neutral-400">
                  {m.kind === 'NOTE' ? `Internal note · ${m.authorName}` : m.kind === 'STAFF' ? `${m.authorName} (Koora)` : m.authorName} ·{' '}
                  {formatDateTime(m.createdAt)}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-100">{m.body}</p>
                {m.hasScreenshot && (
                  <a
                    href={`/api/admin/support/threads/${thread.id}/messages/${m.id}/screenshot`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-xs text-teal-300 hover:underline"
                  >
                    Open screenshot (logged)
                  </a>
                )}
              </li>
            ))}
          </ol>
          <StaffReplyForm threadId={thread.id} savedReplies={savedReplies.map((r) => ({ id: r.id, title: r.title, body: r.body }))} />
        </div>

        <aside className="space-y-3 rounded-2xl border border-neutral-800 p-5 text-sm">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-400">Support access</h2>
          {thread.grant ? (
            <>
              <p>
                <span className="text-teal-300">{SUPPORT_SCOPES[thread.grant.scope].label}</span> until {formatDateTime(thread.grant.expiresAt)}
              </p>
              <Link href={`/admin/organisations/${thread.organisationId}/data?kind=employees`} className="text-teal-300 hover:underline">
                Open their data
              </Link>
            </>
          ) : (
            <>
              <p className="text-neutral-400">No access. The request below emails their Owner and Admins.</p>
              <RequestAccessForm organisationId={thread.organisationId} defaultReason={`Help thread: ${thread.subject}`.slice(0, 500)} />
            </>
          )}
        </aside>
      </div>
    </main>
  );
}
