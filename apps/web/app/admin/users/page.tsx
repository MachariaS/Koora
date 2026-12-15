import Link from 'next/link';
import { ROLE_LABELS, findUsers, recordAdminAction } from '@koora/agent';
import { ForceSignOutButton, ResendInviteButton } from '@/components/admin/ConsoleActions';
import { consoleUser, formatDate } from '@/lib/console';

/** People by email, with their organisations and waiting invites (O5). */
export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const staff = await consoleUser();
  const q = (await searchParams).q?.trim() ?? '';
  const rows = q.length >= 2 ? await findUsers(q) : [];
  // People's emails are personal data: every search is logged (O8).
  if (q.length >= 2) await recordAdminAction(staff, 'user.search', { details: { query: q, results: rows.length } });

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-white">Users</h1>
        <p className="mt-1 text-sm text-neutral-400">Search by email. Invites nobody has accepted yet show up too.</p>
      </header>
      <form method="get" className="flex gap-2">
        <input
          name="q"
          defaultValue={q}
          placeholder="Email, or part of one"
          className="w-80 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100"
        />
        <button className="rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500">Search</button>
      </form>
      {q.length === 1 && <p className="text-sm text-neutral-500">Type at least two characters.</p>}
      {q.length >= 2 && rows.length === 0 && <p className="text-sm text-neutral-500">Nobody matches “{q}”.</p>}
      <ul className="space-y-3">
        {rows.map((u) => (
          <li key={u.id} className="rounded-2xl border border-neutral-800 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-medium text-white">{u.email}</span>
                {u.name && <span className="text-neutral-400"> · {u.name}</span>}
                {u.platformRole !== 'NONE' && <span className="ml-2 rounded bg-neutral-800 px-1.5 py-0.5 text-xs text-teal-300">Koora staff</span>}
                <p className="text-xs text-neutral-500">
                  {u.clerkId ? `Joined ${formatDate(u.createdAt)}` : 'Has not signed up yet'}
                </p>
              </div>
              {u.clerkId && staff.platformRole === 'SUPER_ADMIN' && <ForceSignOutButton userId={u.id} email={u.email} />}
            </div>
            {u.organisations.length > 0 && (
              <ul className="mt-3 space-y-1">
                {u.organisations.map((o) => (
                  <li key={o.id}>
                    <Link href={`/admin/organisations/${o.id}`} className="text-teal-300 hover:underline">
                      {o.name}
                    </Link>
                    <span className="text-neutral-400"> · {ROLE_LABELS[o.role]}</span>
                    {o.active && <span className="text-neutral-500"> · current</span>}
                  </li>
                ))}
              </ul>
            )}
            {u.invites.length > 0 && (
              <ul className="mt-3 space-y-1">
                {u.invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-3">
                    <span>
                      Invited to{' '}
                      <Link href={`/admin/organisations/${i.organisationId}`} className="text-teal-300 hover:underline">
                        {i.organisation}
                      </Link>{' '}
                      as {ROLE_LABELS[i.role]} ·{' '}
                      {i.expired ? <span className="text-amber-300">expired {formatDate(i.expiresAt)}</span> : `until ${formatDate(i.expiresAt)}`}
                    </span>
                    <ResendInviteButton inviteId={i.id} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
