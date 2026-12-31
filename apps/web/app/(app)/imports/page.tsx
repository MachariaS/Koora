import Link from 'next/link';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { ImportsList } from '@/components/data-sources/ImportsList';
import { IMPORTS_PAGE_SIZE, listImports } from '@/lib/importHistory';
import { getDatePrefs } from '@/lib/datePrefs';

export default async function ImportsPage() {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId: userId }, select: { organisationId: true } });
  const imports = user?.organisationId ? await listImports(user.organisationId) : [];

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Imports</h1>
          <p className="text-sm text-neutral-400">
            Every file upload and sync, newest first.
            {imports.length === IMPORTS_PAGE_SIZE && ` Showing the latest ${IMPORTS_PAGE_SIZE}.`}
          </p>
        </div>
        <Link
          href="/data-sources"
          className="shrink-0 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500"
        >
          Add data
        </Link>
      </div>
      <ImportsList imports={imports} datePrefs={await getDatePrefs(user?.organisationId)} />
    </main>
  );
}
