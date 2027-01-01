import { auth } from '@clerk/nextjs/server';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { WorkbookReview } from '@/components/imports/WorkbookReview';
import { describeWorkbook, inKoora, loadWorkbook } from '@/lib/workbooks';
import { BackToImports } from '../../[id]/BackToImports';

/** Every chosen tab of a workbook on one screen, imported together (F4). */
export default async function WorkbookPage({ params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId: userId }, select: { organisationId: true, role: true } });
  const { id } = await params;
  const runs = user?.organisationId ? await loadWorkbook(user.organisationId, id) : [];
  if (runs.length === 0) notFound();

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <div>
        <BackToImports />
        <h1 className="mt-3 text-2xl font-semibold text-white">Review your workbook</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Check what each tab holds, then import them all. Koora brings in people first, then jobs, applications and offers, then
          everything else.
        </p>
      </div>
      <WorkbookReview
        workbookId={id}
        initial={describeWorkbook(runs, await inKoora(user!.organisationId!))}
        canImport={user!.role === 'OWNER' || user!.role === 'ADMIN'}
      />
    </main>
  );
}
