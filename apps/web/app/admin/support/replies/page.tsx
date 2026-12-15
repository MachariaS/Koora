import Link from 'next/link';
import { listSavedReplies } from '@koora/agent';
import { DeleteSavedReplyButton, SavedReplyForm } from '@/components/admin/ConsoleActions';
import { consoleUser, formatDate } from '@/lib/console';

/** Saved replies for the support inbox (O7), shared by all staff. */
export default async function SavedRepliesPage() {
  await consoleUser();
  const replies = await listSavedReplies();
  return (
    <main className="max-w-3xl space-y-6">
      <Link href="/admin/support" className="text-sm text-neutral-400 hover:text-neutral-200">
        ← Support
      </Link>
      <h1 className="text-2xl font-semibold text-white">Saved replies</h1>
      <SavedReplyForm />
      <ul className="space-y-3">
        {replies.map((r) => (
          <li key={r.id} className="rounded-xl border border-neutral-800 p-4">
            <p className="flex items-center justify-between gap-3 text-sm text-white">
              {r.title}
              <DeleteSavedReplyButton id={r.id} />
            </p>
            <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-300">{r.body}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {r.createdBy?.name ?? r.createdBy?.email ?? 'Former staff'} · {formatDate(r.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
