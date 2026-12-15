import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { parseBody } from '@/lib/validation';
import { requireOrgUser } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { copyLayoutSchema, organisationSpecificWidgets, undoCopySchema } from '@/lib/workspaces';

const MANAGER_ROLES = ['OWNER', 'ADMIN'] as const;

/** Organisations, of those asked for, where the caller is an Owner or Admin. */
async function managedOrganisations(userId: string, organisationIds: string[]) {
  return prisma.membership.findMany({
    where: { userId, organisationId: { in: organisationIds }, role: { in: [...MANAGER_ROLES] } },
    select: { organisationId: true, organisation: { select: { name: true } } },
  });
}

/**
 * Copies a dashboard of the caller's organisation to other organisations
 * they manage (F4.2), as each one's default dashboard. Nothing is copied
 * unless the caller is an Owner or Admin in every organisation named. Undo
 * with DELETE and the returned layout ids.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, copyLayoutSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;

  const source = await prisma.dashboardLayout.findUnique({ where: { id } });
  if (!source || source.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const targets = [...new Set(parsed.data.organisationIds)].filter((o) => o !== user.organisationId);
  if (targets.length === 0) {
    return NextResponse.json({ error: 'Choose an organisation other than this one.' }, { status: 422 });
  }
  const managed = await managedOrganisations(user.id, targets);
  if (managed.length !== targets.length) {
    return NextResponse.json(
      { error: 'You can only copy a dashboard to organisations where you are an Owner or Admin.' },
      { status: 403 },
    );
  }

  const config = source.layoutConfig as { widgets?: unknown } | null;
  const widgets = (Array.isArray(config?.widgets) ? config.widgets : []) as Parameters<typeof organisationSpecificWidgets>[0];
  const copies = await prisma.$transaction(
    managed.map((m) =>
      prisma.dashboardLayout.create({
        data: {
          organisationId: m.organisationId,
          createdByUserId: user.id,
          name: source.name,
          isDefault: true,
          layoutConfig: (source.layoutConfig ?? { widgets: [] }) as object,
        },
        select: { id: true, organisationId: true },
      }),
    ),
  );
  const names = new Map(managed.map((m) => [m.organisationId, m.organisation.name]));
  // Logged in the source organisation and in each one that received a copy.
  await audit(user, 'dashboard.copy', { type: 'dashboard', id: source.id, label: source.name }, {
    to: managed.map((m) => m.organisation.name),
  });
  for (const c of copies) {
    await audit({ id: user.id, organisationId: c.organisationId }, 'dashboard.create', {
      type: 'dashboard',
      id: c.id,
      label: source.name,
    }, { copiedFrom: 'another organisation' });
  }
  return NextResponse.json(
    {
      copies: copies.map((c) => ({ layoutId: c.id, organisationId: c.organisationId, organisationName: names.get(c.organisationId) })),
      organisationSpecific: organisationSpecificWidgets(widgets),
    },
    { status: 201 },
  );
}

/** Undoes a copy: deletes copies the caller made, in organisations they still manage. */
export async function DELETE(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, undoCopySchema);
  if ('error' in parsed) return parsed.error;

  const layouts = await prisma.dashboardLayout.findMany({
    where: { id: { in: parsed.data.layoutIds }, createdByUserId: user.id },
    select: { id: true, organisationId: true, name: true },
  });
  const managed = new Set(
    (await managedOrganisations(user.id, [...new Set(layouts.map((l) => l.organisationId))])).map((m) => m.organisationId),
  );
  const deletable = layouts.filter((l) => managed.has(l.organisationId)).map((l) => l.id);
  if (deletable.length !== parsed.data.layoutIds.length) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }
  await prisma.dashboardLayout.deleteMany({ where: { id: { in: deletable } } });
  for (const l of layouts) {
    await audit({ id: user.id, organisationId: l.organisationId }, 'dashboard.copy_undo', {
      type: 'dashboard',
      id: l.id,
      label: l.name,
    });
  }
  return NextResponse.json({ deleted: deletable.length });
}
