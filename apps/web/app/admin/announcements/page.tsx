import { prisma } from '@koora/db';
import { listAnnouncements } from '@koora/agent';
import { AnnouncementForm, EndAnnouncementButton } from '@/components/admin/ConsoleActions';
import { consoleUser, formatDateTime } from '@/lib/console';

const STATE_STYLE = { live: 'text-teal-300', scheduled: 'text-amber-300', ended: 'text-neutral-500' } as const;

/** Banners shown at the top of the app, to everyone or one organisation (O5). */
export default async function AnnouncementsPage() {
  await consoleUser();
  const [rows, organisations] = await Promise.all([
    listAnnouncements(),
    prisma.organisation.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  return (
    <main className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-white">Announcements</h1>
        <p className="mt-1 text-sm text-neutral-400">
          A banner at the top of every page in the app, between its start and end. Times are UTC in the list.
        </p>
      </header>
      <AnnouncementForm organisations={organisations} />
      <ul className="space-y-3">
        {rows.map((a) => (
          <li key={a.id} className="rounded-2xl border border-neutral-800 p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="text-neutral-100">{a.message}</p>
              {a.state !== 'ended' && <EndAnnouncementButton id={a.id} />}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              <span className={STATE_STYLE[a.state]}>{a.state}</span> · {a.tone === 'WARNING' ? 'warning' : 'information'} ·{' '}
              {a.organisation ?? 'every organisation'} · {formatDateTime(a.startsAt)} to {formatDateTime(a.endsAt)}
              {a.createdBy && ` · by ${a.createdBy}`}
            </p>
          </li>
        ))}
        {rows.length === 0 && <p className="text-sm text-neutral-500">No announcements in the last 30 days.</p>}
      </ul>
    </main>
  );
}
