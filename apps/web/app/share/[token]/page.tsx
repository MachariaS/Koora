import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { MEMBER_ACCESS } from '@koora/analytics';
import { prisma, recordAudit } from '@koora/db';
import { StaticDashboard } from '@/components/dashboard/StaticDashboard';
import { PrintButton } from '@/components/dashboard/PrintButton';
import { SharePasswordForm } from '@/components/dashboard/SharePasswordForm';
import { resolveShare, shareUnlocked, unlockCookieName } from '@/lib/shares';
import { filterLabels } from '@/lib/filterFields';
import { currentFilters, describeFilters } from '@/lib/widgets/query';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate } from '@/lib/dates';
import { DatePrefsProvider } from '@/components/DatePrefsProvider';

// A read-only shared dashboard (F4.3), open to anyone with the link and, when
// set, the password. Data comes from /api/public/share/[token]/widgets, which
// reads with Member access, so restricted fields never show here.

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Shared dashboard',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-200 [color-scheme:dark]">
      <div className="mx-auto max-w-[1440px] px-6 py-8">{children}</div>
    </div>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <Frame>
      <main className="flex min-h-[60vh] items-center justify-center">
        <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-8 text-center">
          <h1 className="text-lg font-semibold text-white">{title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-500">{body}</p>
        </div>
      </main>
    </Frame>
  );
}

export default async function SharedDashboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const resolved = await resolveShare(token);
  if ('unavailable' in resolved) {
    return (
      <Notice
        title="This link is not available"
        body="It may have expired or been turned off. Ask the person who shared it for a new link."
      />
    );
  }
  const { share } = resolved;

  const cookie = (await cookies()).get(unlockCookieName(share.id))?.value;
  if (!shareUnlocked(share, cookie)) {
    return (
      <Frame>
        <main className="flex min-h-[60vh] items-center justify-center">
          <SharePasswordForm token={token} dashboardName={share.layoutName} />
        </main>
      </Frame>
    );
  }

  await prisma.shareLink.update({
    where: { id: share.id },
    data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
  });
  // Viewers are anonymous: one entry per link per hour, without who opened it.
  await recordAudit(prisma, {
    organisationId: share.organisationId,
    actorType: 'PUBLIC',
    actorLabel: 'Someone with the link',
    action: 'share.view',
    target: { type: 'share', id: share.id, label: share.layoutName },
    dedupeMinutes: 60,
  });

  const filters = currentFilters(share.filters);
  const labels = await filterLabels(share.organisationId, filters.filters, MEMBER_ACCESS);
  const datePrefs = await getDatePrefs(share.organisationId);
  const expires = formatDate(share.expiresAt, datePrefs, 'long');

  return (
    <Frame>
      <main className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-teal-400">{share.organisationName}</p>
            <h1 className="mt-1 text-2xl font-semibold text-white">{share.layoutName}</h1>
            <p className="mt-1 text-sm text-neutral-400">
              {describeFilters(filters, labels)} · Read-only view shared from Koora
            </p>
          </div>
          <div className="flex items-center gap-3 print:hidden">
            <p className="text-xs text-neutral-500">Link works until {expires}</p>
            <PrintButton label="Download PDF" />
          </div>
        </header>
        <DatePrefsProvider prefs={datePrefs}>
          <StaticDashboard
            widgets={share.widgets}
            filters={filters}
            layoutId={null}
            dataUrlBase={`/api/public/share/${token}/widgets`}
            hideNamedPeople
          />
        </DatePrefsProvider>
      </main>
    </Frame>
  );
}
