import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  createSavedReply,
  createThread,
  customerReply,
  deleteSavedReply,
  getConsoleThread,
  getOrgThread,
  listInbox,
  listOrgThreads,
  orgScreenshotKey,
  setThreadStatus,
  staffReply,
  staffReplySchema,
  threadCreateSchema,
} from '../supportThreads';
import type { TeamActor } from '../team';

describe('help thread input (O7, no database)', () => {
  it('needs a subject and message, takes a page path, and nothing else', () => {
    expect(threadCreateSchema.safeParse({ subject: 'Import stuck', message: 'It hangs', pagePath: '/sources' }).success).toBe(true);
    expect(threadCreateSchema.safeParse({ subject: 'Hi', message: 'x' }).success).toBe(false);
    expect(threadCreateSchema.safeParse({ subject: 'Import stuck', message: 'x', pagePath: 'https://evil.example' }).success).toBe(false);
    expect(threadCreateSchema.safeParse({ subject: 'Import stuck', message: 'x', organisationId: 'other' }).success).toBe(false);
    expect(staffReplySchema.parse({ message: 'Done' })).toEqual({ message: 'Done', internal: false });
  });
});

describe.skipIf(!hasTestDatabase)('help threads (O7)', () => {
  let orgId: string;
  let otherOrgId: string;
  let staffOrg: string;
  let admin: TeamActor;
  let member: TeamActor;
  let member2: TeamActor;
  let outsider: TeamActor;
  let memberEmail: string;
  let staff: { id: string; name: string | null; email: string };
  let threadId: string;
  let otherThreadId: string;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Asking Org')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other Org')).id;
    staffOrg = (await createTestOrg(prisma, 'Koora')).id;
    const a = await createTestUser(prisma, { organisationId: orgId, role: 'ADMIN', name: 'Ada Admin' });
    const m = await createTestUser(prisma, { organisationId: orgId, role: 'MEMBER', name: 'Mo Member' });
    const m2 = await createTestUser(prisma, { organisationId: orgId, role: 'MEMBER', name: 'Mia Member' });
    const x = await createTestUser(prisma, { organisationId: otherOrgId, role: 'OWNER' });
    admin = { id: a.id, organisationId: orgId, role: 'ADMIN' };
    member = { id: m.id, organisationId: orgId, role: 'MEMBER' };
    member2 = { id: m2.id, organisationId: orgId, role: 'MEMBER' };
    outsider = { id: x.id, organisationId: otherOrgId, role: 'OWNER' };
    memberEmail = m.email;
    const s = await createTestUser(prisma, { organisationId: staffOrg, role: 'OWNER', name: 'Sam Staff' });
    staff = { id: s.id, name: s.name, email: s.email };
  });

  afterAll(async () => {
    await prisma.supportSavedReply.deleteMany({ where: { createdById: staff.id } });
    await prisma.adminAuditEvent.deleteMany({ where: { actorId: staff.id } });
    for (const id of [orgId, otherOrgId, staffOrg]) {
      await prisma.supportThread.deleteMany({ where: { organisationId: id } });
      await prisma.membership.deleteMany({ where: { organisationId: id } });
      await prisma.user.deleteMany({ where: { organisationId: id } });
      await deleteTestOrg(prisma, id);
    }
  });

  it('opens a thread with its first message and the page it came from', async () => {
    const { thread, organisationName, authorName } = await createThread(
      member,
      { subject: 'Import stuck', message: 'The sheet import hangs', pagePath: '/sources' },
      'support-key.png',
    );
    threadId = thread.id;
    expect(organisationName).toBe('Asking Org');
    expect(authorName).toBe('Mo Member');
    expect(thread.status).toBe('OPEN');
    expect(thread.pagePath).toBe('/sources');
    otherThreadId = (await createThread(outsider, { subject: 'Other question', message: 'Hello' })).thread.id;
  });

  it('shows members their own threads and managers every thread in the org', async () => {
    await createThread(member2, { subject: 'Dashboard question', message: 'How?' });
    expect((await listOrgThreads(member)).map((t) => t.subject)).toEqual(['Import stuck']);
    expect((await listOrgThreads(admin)).map((t) => t.subject).sort()).toEqual(['Dashboard question', 'Import stuck']);
    await expect(getOrgThread(member2, threadId)).rejects.toMatchObject({ status: 404 });
  });

  it('never shows one organisation another organisation’s thread', async () => {
    await expect(getOrgThread(admin, otherThreadId)).rejects.toMatchObject({ status: 404 });
    await expect(customerReply(admin, otherThreadId, 'sneaky')).rejects.toMatchObject({ status: 404 });
    expect((await listOrgThreads(outsider)).map((t) => t.id)).toEqual([otherThreadId]);
  });

  it('a staff reply waits on the customer and is emailed to whoever asked', async () => {
    const r = await staffReply(staff, threadId, { message: 'Try re-sharing the sheet', internal: false });
    expect(r.status).toBe('WAITING');
    expect(r.recipient).toBe(memberEmail);
    expect(r.organisationName).toBe('Asking Org');
  });

  it('an internal note keeps the status, emails no one and is hidden from the org', async () => {
    const r = await staffReply(staff, threadId, { message: 'Sheet has 40k rows', internal: true });
    expect(r.status).toBe('WAITING');
    expect(r.recipient).toBeNull();
    const seen = await getOrgThread(member, threadId);
    expect(seen.messages.map((m) => m.kind)).toEqual(['CUSTOMER', 'STAFF']);
    expect(seen.messages.some((m) => m.body.includes('40k'))).toBe(false);
    expect((await listOrgThreads(member))[0].messageCount).toBe(2);
    const full = await getConsoleThread(threadId);
    expect(full?.messages.map((m) => m.kind)).toEqual(['CUSTOMER', 'STAFF', 'NOTE']);
    expect(full?.grant).toBeNull();
  });

  it('a customer reply reopens the thread', async () => {
    await customerReply(member, threadId, 'Still stuck');
    expect((await getOrgThread(member, threadId)).status).toBe('OPEN');
    expect((await listInbox({ status: 'OPEN' })).some((t) => t.id === threadId)).toBe(true);
  });

  it('only shows a screenshot to people who can see the thread', async () => {
    const first = (await getOrgThread(member, threadId)).messages[0];
    expect(first.hasScreenshot).toBe(true);
    expect(await orgScreenshotKey(member, threadId, first.id)).toBe('support-key.png');
    await expect(orgScreenshotKey(outsider, threadId, first.id)).rejects.toMatchObject({ status: 404 });
  });

  it('changes status with the previous one returned for undo, and logs every staff action', async () => {
    expect(await setThreadStatus(staff, threadId, 'CLOSED')).toEqual({ previous: 'OPEN', status: 'CLOSED' });
    await expect(setThreadStatus(staff, 'missing', 'OPEN')).rejects.toMatchObject({ status: 404 });
    const actions = (
      await prisma.adminAuditEvent.findMany({ where: { actorId: staff.id, organisationId: orgId }, orderBy: { createdAt: 'asc' } })
    ).map((e) => e.action);
    expect(actions).toEqual(['thread.reply', 'thread.note', 'thread.status']);
  });

  it('saves and deletes replies, returning the deleted one for undo', async () => {
    const saved = await createSavedReply(staff, { title: 'Re-share', body: 'Please re-share the sheet.' });
    expect(await deleteSavedReply(staff, saved.id)).toEqual({ title: 'Re-share', body: 'Please re-share the sheet.' });
    await expect(deleteSavedReply(staff, saved.id)).rejects.toMatchObject({ status: 404 });
    const actions = (await prisma.adminAuditEvent.findMany({ where: { actorId: staff.id, organisationId: null } })).map((e) => e.action);
    expect(actions.sort()).toEqual(['reply.delete', 'reply.save']);
  });
});
