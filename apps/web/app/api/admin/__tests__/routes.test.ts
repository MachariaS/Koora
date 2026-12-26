import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requirePlatformUser, agent, db, clerk, sendInviteEmail, sendEmail, queue } = vi.hoisted(() => ({
  requirePlatformUser: vi.fn(),
  agent: {
    addAdminNote: vi.fn(),
    deleteAdminNote: vi.fn(),
    setFeatureFlag: vi.fn(),
    extendInvite: vi.fn(),
    createAnnouncement: vi.fn(),
    setAnnouncementEnd: vi.fn(),
    recordAdminAction: vi.fn(),
    requestSupportAccess: vi.fn(),
    openSupportData: vi.fn(),
    authoriseSupportSync: vi.fn(),
    staffReply: vi.fn(),
    setThreadStatus: vi.fn(),
    consoleScreenshotKey: vi.fn(),
    createSavedReply: vi.fn(),
    deleteSavedReply: vi.fn(),
  },
  db: { user: { findUnique: vi.fn() }, fieldMapping: { count: vi.fn() }, importRun: { findFirst: vi.fn() } },
  clerk: { getSessionList: vi.fn(), revokeSession: vi.fn() },
  sendInviteEmail: vi.fn(),
  sendEmail: vi.fn(),
  queue: { add: vi.fn() },
}));

vi.mock('@/lib/platform', () => ({ requirePlatformUser }));
vi.mock('@koora/agent', async () => ({ ...(await vi.importActual<object>('@koora/agent')), ...agent }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@clerk/nextjs/server', () => ({ clerkClient: async () => ({ sessions: clerk }) }));
vi.mock('@/lib/invite-email', () => ({ sendInviteEmail }));
vi.mock('@/lib/email', async () => ({ ...(await vi.importActual<object>('@/lib/email')), sendEmail }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));

import { AdminError } from '@koora/agent';
import { POST as addNote } from '../organisations/[id]/notes/route';
import { DELETE as deleteNote } from '../organisations/[id]/notes/[noteId]/route';
import { PUT as setFlag } from '../organisations/[id]/flags/route';
import { POST as resendInvite } from '../invites/[id]/resend/route';
import { POST as signOut } from '../users/[id]/sign-out/route';
import { POST as createAnnouncement } from '../announcements/route';
import { PATCH as endAnnouncement } from '../announcements/[id]/route';
import { POST as requestAccess } from '../organisations/[id]/access-requests/route';
import { GET as openData } from '../organisations/[id]/data/[kind]/route';
import { POST as supportSync } from '../organisations/[id]/sources/[sourceId]/sync/route';
import { PATCH as threadStatus } from '../support/threads/[id]/route';
import { POST as threadReply } from '../support/threads/[id]/messages/route';
import { GET as threadScreenshot } from '../support/threads/[id]/messages/[messageId]/screenshot/route';
import { POST as saveReply } from '../support/replies/route';
import { DELETE as deleteReply } from '../support/replies/[id]/route';

const STAFF = { id: 'staff1', email: 'staff@koorahr.me', name: 'Staff', platformRole: 'SUPPORT' };
const ctx = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const req = (method: string, body?: unknown) =>
  new NextRequest('https://admin.koorahr.me/api/admin/x', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

// Every console route, called the way the console calls it.
const calls: [string, () => Promise<Response>][] = [
  ['add note', () => addNote(req('POST', { body: 'Called them.' }), ctx({ id: 'org1' }))],
  ['delete note', () => deleteNote(req('DELETE'), ctx({ id: 'org1', noteId: 'n1' }))],
  ['set flag', () => setFlag(req('PUT', { key: 'agent', enabled: false }), ctx({ id: 'org1' }))],
  ['resend invite', () => resendInvite(req('POST'), ctx({ id: 'inv1' }))],
  ['sign out', () => signOut(req('POST'), ctx({ id: 'u1' }))],
  [
    'create announcement',
    () =>
      createAnnouncement(
        req('POST', { organisationId: null, message: 'Maintenance tonight.', tone: 'INFO', startsAt: '2026-12-16T00:00:00Z', endsAt: '2026-12-17T00:00:00Z' }),
      ),
  ],
  ['end announcement', () => endAnnouncement(req('PATCH', { endsAt: 'now' }), ctx({ id: 'a1' }))],
  ['request access', () => requestAccess(req('POST', { scope: 'VIEW', reason: 'Ticket 12' }), ctx({ id: 'org1' }))],
  ['open data', () => openData(req('GET'), ctx({ id: 'org1', kind: 'employees' }))],
  ['support sync', () => supportSync(req('POST'), ctx({ id: 'org1', sourceId: 's1' }))],
  ['thread status', () => threadStatus(req('PATCH', { status: 'CLOSED' }), ctx({ id: 't1' }))],
  ['thread reply', () => threadReply(req('POST', { message: 'Fixed.' }), ctx({ id: 't1' }))],
  ['thread screenshot', () => threadScreenshot(req('GET'), ctx({ id: 't1', messageId: 'm1' }))],
  ['save reply', () => saveReply(req('POST', { title: 'Hi', body: 'Hello' }))],
  ['delete reply', () => deleteReply(req('DELETE'), ctx({ id: 'r1' }))],
];

beforeEach(() => {
  vi.clearAllMocks();
  requirePlatformUser.mockResolvedValue(STAFF);
  agent.recordAdminAction.mockResolvedValue({});
  sendEmail.mockResolvedValue({ sent: true });
  queue.add.mockResolvedValue({ id: 'job1' });
  db.fieldMapping.count.mockResolvedValue(0);
});

describe('console API routes (O5, O8)', () => {
  it.each(calls)('%s: answers 404 to someone without a platform role, and does nothing', async (_name, call) => {
    requirePlatformUser.mockResolvedValue(NextResponse.json({ error: 'Not found.' }, { status: 404 }));
    const res = await call();
    expect(res.status).toBe(404);
    for (const fn of Object.values(agent)) expect(fn).not.toHaveBeenCalled();
    expect(clerk.revokeSession).not.toHaveBeenCalled();
  });

  it.each(calls)('%s: answers 403 to staff without two-step verification', async (_name, call) => {
    requirePlatformUser.mockResolvedValue(NextResponse.json({ error: 'Turn on two-step verification.' }, { status: 403 }));
    expect((await call()).status).toBe(403);
    for (const fn of Object.values(agent)) expect(fn).not.toHaveBeenCalled();
  });

  it('adds a note as the staff member', async () => {
    agent.addAdminNote.mockResolvedValue({ id: 'n1' });
    const res = await addNote(req('POST', { body: '  Called them.  ' }), ctx({ id: 'org1' }));
    expect(res.status).toBe(201);
    expect(agent.addAdminNote).toHaveBeenCalledWith('staff1', 'org1', { body: 'Called them.' });
    expect(agent.recordAdminAction).toHaveBeenCalledWith(STAFF, 'note.add', { organisationId: 'org1', target: { type: 'note', id: 'n1' } });
  });

  it('refuses bad bodies with 422', async () => {
    expect((await addNote(req('POST', { body: '' }), ctx({ id: 'org1' }))).status).toBe(422);
    expect((await setFlag(req('PUT', { key: 'everything', enabled: true }), ctx({ id: 'org1' }))).status).toBe(422);
    const backwards = { organisationId: null, message: 'Hi', startsAt: '2026-12-17T00:00:00Z', endsAt: '2026-12-16T00:00:00Z' };
    expect((await createAnnouncement(req('POST', backwards))).status).toBe(422);
    expect((await endAnnouncement(req('PATCH', { endsAt: 'later' }), ctx({ id: 'a1' }))).status).toBe(422);
    expect(agent.addAdminNote).not.toHaveBeenCalled();
    expect(agent.setFeatureFlag).not.toHaveBeenCalled();
    expect(agent.createAnnouncement).not.toHaveBeenCalled();
  });

  it('returns the previous flag value for undo', async () => {
    agent.setFeatureFlag.mockResolvedValue({ previous: true, enabled: false });
    const res = await setFlag(req('PUT', { key: 'agent', enabled: false }), ctx({ id: 'org1' }));
    expect(await res.json()).toEqual({ previous: true, enabled: false });
    expect(agent.setFeatureFlag).toHaveBeenCalledWith('staff1', 'org1', { key: 'agent', enabled: false });
    expect(agent.recordAdminAction).toHaveBeenCalledWith(STAFF, 'flag.set', {
      organisationId: 'org1',
      target: { type: 'flag', id: 'agent', label: 'agent' },
      details: { previous: true, enabled: false },
    });
  });

  it('maps an unknown organisation to 404', async () => {
    agent.setFeatureFlag.mockRejectedValue(new AdminError('Organisation not found.', 404));
    expect((await setFlag(req('PUT', { key: 'agent', enabled: false }), ctx({ id: 'nope' }))).status).toBe(404);
    expect(agent.recordAdminAction).not.toHaveBeenCalled();
  });

  it('resends an invite with a link to the app, not the console host', async () => {
    agent.extendInvite.mockResolvedValue({
      id: 'inv1',
      organisationId: 'org1',
      email: 'new@example.com',
      role: 'MEMBER',
      expiresAt: new Date('2026-12-22T00:00:00Z'),
      invitedBy: { name: 'Owner', email: 'owner@example.com' },
    });
    sendInviteEmail.mockResolvedValue({ emailed: true, signUpUrl: 'https://koorahr.me/sign-up' });
    const res = await resendInvite(req('POST'), ctx({ id: 'inv1' }));
    expect(res.status).toBe(200);
    expect(agent.extendInvite).toHaveBeenCalledWith('inv1', 7);
    const [base, orgId, invite] = sendInviteEmail.mock.calls[0];
    expect(base.url).not.toContain('admin.');
    expect(orgId).toBe('org1');
    expect(invite).toMatchObject({ email: 'new@example.com', invitedBy: 'Owner', revoked: false });
    expect(agent.recordAdminAction).toHaveBeenCalledWith(STAFF, 'invite.resend', expect.objectContaining({ organisationId: 'org1' }));
  });

  it('signs a person out only for a super admin', async () => {
    db.user.findUnique.mockResolvedValue({ clerkId: 'clerk_9', email: 'person@example.com' });
    clerk.getSessionList.mockResolvedValue({ data: [{ id: 's1' }, { id: 's2' }] });
    const res = await signOut(req('POST'), ctx({ id: 'u1' }));
    expect(requirePlatformUser).toHaveBeenCalledWith({ superAdmin: true });
    expect(await res.json()).toEqual({ signedOut: 2 });
    expect(clerk.getSessionList).toHaveBeenCalledWith({ userId: 'clerk_9', status: 'active' });
    expect(clerk.revokeSession).toHaveBeenCalledTimes(2);
    expect(agent.recordAdminAction).toHaveBeenCalledWith(STAFF, 'user.sign_out', {
      target: { type: 'user', id: 'u1', label: 'person@example.com' },
      details: { sessions: 2 },
    });
  });

  it('ends an announcement now and returns the old end for undo', async () => {
    const previous = new Date('2026-12-20T00:00:00Z');
    agent.setAnnouncementEnd.mockResolvedValue({ previous, announcement: { organisationId: null, message: 'Maintenance tonight.' } });
    const res = await endAnnouncement(req('PATCH', { endsAt: 'now' }), ctx({ id: 'a1' }));
    expect((await res.json()).previous).toBe(previous.toISOString());
    const end = agent.setAnnouncementEnd.mock.calls[0][1] as Date;
    expect(Math.abs(end.getTime() - Date.now())).toBeLessThan(5000);
    expect(agent.recordAdminAction).toHaveBeenCalledWith(STAFF, 'announcement.end', expect.objectContaining({ organisationId: null }));
  });

  it('emails an access request to the Owner and Admins, linking to the app', async () => {
    agent.requestSupportAccess.mockResolvedValue({ request: { id: 'r1' }, organisationName: 'Acme', recipients: ['o@acme.co', 'a@acme.co'] });
    const res = await requestAccess(req('POST', { scope: 'SETUP', reason: 'Ticket 12: sync fails' }), ctx({ id: 'org1' }));
    expect(res.status).toBe(201);
    expect(agent.requestSupportAccess).toHaveBeenCalledWith(STAFF, 'org1', { scope: 'SETUP', reason: 'Ticket 12: sync fails' });
    const email = sendEmail.mock.calls[0]![0];
    expect(email.to).toEqual(['o@acme.co', 'a@acme.co']);
    expect(email.text).toContain('/settings?tab=security');
    expect(email.text).not.toContain('admin.');
    expect((await requestAccess(req('POST', { scope: 'VIEW', reason: 'x' }), ctx({ id: 'org1' }))).status).toBe(422);
  });

  it('passes a refusal through as 403, and an unknown data kind as 404', async () => {
    agent.openSupportData.mockRejectedValue(new AdminError('No access.', 403));
    expect((await openData(req('GET'), ctx({ id: 'org1', kind: 'employees' }))).status).toBe(403);
    expect((await openData(req('GET'), ctx({ id: 'org1', kind: 'payroll' }))).status).toBe(404);
    expect(agent.openSupportData).toHaveBeenCalledTimes(1);
  });

  it('queues a sync only once the grant check passes', async () => {
    agent.authoriseSupportSync.mockRejectedValueOnce(new AdminError('Needs set-up access.', 403));
    expect((await supportSync(req('POST'), ctx({ id: 'org1', sourceId: 's1' }))).status).toBe(403);
    expect(queue.add).not.toHaveBeenCalled();

    agent.authoriseSupportSync.mockResolvedValue({ kind: 'GREENHOUSE', name: 'GH', organisationId: 'org1' });
    const res = await supportSync(req('POST'), ctx({ id: 'org1', sourceId: 's1' }));
    expect(await res.json()).toEqual({ jobId: 'job1', jobName: 'connector-sync' });
    expect(queue.add).toHaveBeenCalledWith('connector-sync', { dataSourceId: 's1' }, {});
  });

  it('syncs a table mapped to a dataset rather than looking for people columns', async () => {
    agent.authoriseSupportSync.mockResolvedValue({ kind: 'AIRTABLE', name: 'Visits', organisationId: 'org1' });
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'COMPLETE', metadata: { sheet: true, datasetTarget: { datasetId: 'd1' } } });
    const res = await supportSync(req('POST'), ctx({ id: 'org1', sourceId: 's1' }));
    expect(await res.json()).toMatchObject({ jobName: 'connector-sync' });
  });

  it('emails a staff reply to whoever asked, and never emails an internal note', async () => {
    agent.staffReply.mockResolvedValue({ message: { id: 'm2' }, status: 'WAITING', subject: 'Import stuck', organisationName: 'Acme', recipient: 'mo@acme.co' });
    const res = await threadReply(req('POST', { message: 'Re-share the sheet.' }), ctx({ id: 't1' }));
    expect(res.status).toBe(201);
    expect((await res.json()).emailed).toBe(true);
    expect(agent.staffReply).toHaveBeenCalledWith(STAFF, 't1', { message: 'Re-share the sheet.', internal: false });
    const email = sendEmail.mock.calls[0]![0];
    expect(email.to).toEqual(['mo@acme.co']);
    expect(email.text).toContain('/help/t1');

    sendEmail.mockClear();
    agent.staffReply.mockResolvedValue({ message: { id: 'm3' }, status: 'WAITING', subject: 'Import stuck', organisationName: 'Acme', recipient: null });
    const note = await threadReply(req('POST', { message: 'Big sheet.', internal: true }), ctx({ id: 't1' }));
    expect((await note.json()).emailed).toBe(false);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('passes a missing thread through as 404 and rejects an unknown status', async () => {
    agent.setThreadStatus.mockRejectedValue(new AdminError('Conversation not found.', 404));
    expect((await threadStatus(req('PATCH', { status: 'CLOSED' }), ctx({ id: 'nope' }))).status).toBe(404);
    expect((await threadStatus(req('PATCH', { status: 'SNOOZED' }), ctx({ id: 't1' }))).status).toBe(422);
    expect(agent.setThreadStatus).toHaveBeenCalledTimes(1);
  });
});
