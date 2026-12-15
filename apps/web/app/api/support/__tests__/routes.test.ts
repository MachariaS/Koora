import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { requireOrgUser, agent, db, sendEmail, storage } = vi.hoisted(() => ({
  requireOrgUser: vi.fn(),
  agent: { createThread: vi.fn(), listOrgThreads: vi.fn(), getOrgThread: vi.fn(), customerReply: vi.fn(), orgScreenshotKey: vi.fn() },
  db: { organisation: { findUnique: vi.fn() } },
  sendEmail: vi.fn(),
  storage: { saveImportFile: vi.fn(), readImportFile: vi.fn() },
}));

vi.mock('@/lib/agent/session', async () => ({ ...(await vi.importActual<object>('@/lib/agent/session')), requireOrgUser }));
vi.mock('@koora/agent', async () => ({ ...(await vi.importActual<object>('@koora/agent')), ...agent }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@/lib/email', async () => ({ ...(await vi.importActual<object>('@/lib/email')), sendEmail }));
vi.mock('@koora/storage', () => storage);

import { TeamError } from '@koora/agent';
import { parseScreenshot } from '@/lib/support';
import { POST as openThread } from '../threads/route';
import { GET as getThread } from '../threads/[id]/route';
import { POST as reply } from '../threads/[id]/messages/route';

const member = { id: 'u2', organisationId: 'org1', role: 'MEMBER' };
const ctx = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const req = (method: string, body?: unknown) =>
  new NextRequest('https://app.koorahr.me/api/support/threads', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64')}`;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SUPPORT_INBOX_EMAIL = 'help@koorahr.me';
  requireOrgUser.mockResolvedValue(member);
  sendEmail.mockResolvedValue({ sent: true });
  storage.saveImportFile.mockResolvedValue('123-abc-support-org1.png');
  db.organisation.findUnique.mockResolvedValue({ name: 'Acme' });
  agent.createThread.mockResolvedValue({ thread: { id: 't1', subject: 'Import stuck' }, organisationName: 'Acme', authorName: 'Mo' });
});
afterEach(() => {
  delete process.env.SUPPORT_INBOX_EMAIL;
});

describe('screenshots (O7)', () => {
  it('takes PNG, JPEG and WebP data URLs whose bytes match, and nothing else', () => {
    expect(parseScreenshot(PNG)).toMatchObject({ mime: 'image/png', ext: 'png' });
    expect(parseScreenshot('data:image/svg+xml;base64,PHN2Zz4=')).toHaveProperty('error');
    expect(parseScreenshot(`data:image/jpeg;base64,${Buffer.from('<html>').toString('base64')}`)).toHaveProperty('error');
    const big = Buffer.alloc(2 * 1024 * 1024 + 1);
    big.set([0x89, 0x50, 0x4e, 0x47]);
    expect(parseScreenshot(`data:image/png;base64,${big.toString('base64')}`)).toEqual({ error: 'The screenshot must be 2 MB or smaller.' });
  });
});

describe('help thread routes (O7)', () => {
  it('opens a thread, stores the screenshot and tells the support inbox', async () => {
    const res = await openThread(req('POST', { subject: 'Import stuck', message: 'It hangs', pagePath: '/sources', screenshot: PNG }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ thread: { id: 't1' } });
    expect(storage.saveImportFile).toHaveBeenCalledWith('support-org1.png', expect.any(Buffer));
    expect(agent.createThread).toHaveBeenCalledWith(member, { subject: 'Import stuck', message: 'It hangs', pagePath: '/sources' }, '123-abc-support-org1.png');
    const email = sendEmail.mock.calls[0]![0];
    expect(email.to).toEqual(['help@koorahr.me']);
    expect(email.subject).toBe('[Acme] Import stuck');
    expect(email.text).toContain('/support/t1');
  });

  it('refuses a bad screenshot or bad input before saving anything', async () => {
    expect((await openThread(req('POST', { subject: 'Import stuck', message: 'x', screenshot: 'data:text/html;base64,PGI+' }))).status).toBe(422);
    expect((await openThread(req('POST', { subject: 'Import stuck', message: 'x', organisationId: 'org2' }))).status).toBe(422);
    expect(storage.saveImportFile).not.toHaveBeenCalled();
    expect(agent.createThread).not.toHaveBeenCalled();
  });

  it('sends no email when no support inbox is set', async () => {
    delete process.env.SUPPORT_INBOX_EMAIL;
    expect((await openThread(req('POST', { subject: 'Import stuck', message: 'x' }))).status).toBe(201);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('answers 404 for a thread the person cannot see', async () => {
    agent.getOrgThread.mockRejectedValue(new TeamError('Conversation not found.', 404));
    expect((await getThread(req('GET'), ctx({ id: 'other' }))).status).toBe(404);
    agent.customerReply.mockRejectedValue(new TeamError('Conversation not found.', 404));
    expect((await reply(req('POST', { message: 'Hi' }), ctx({ id: 'other' }))).status).toBe(404);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('a reply tells the support inbox', async () => {
    agent.customerReply.mockResolvedValue({ message: { id: 'm2', authorName: 'Mo', body: 'Still stuck' }, subject: 'Import stuck' });
    expect((await reply(req('POST', { message: 'Still stuck' }), ctx({ id: 't1' }))).status).toBe(201);
    expect(sendEmail.mock.calls[0]![0].text).toContain('Still stuck');
  });
});
