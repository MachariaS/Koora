import { z } from 'zod';
import type { SupportMessageKind, SupportThreadStatus } from '@prisma/client';
import { prisma } from '@koora/db';
import { AdminError } from './admin';
import { recordAdminAction, type AdminActor } from './adminAudit';
import { activeSupportGrant, type SupportGrantView } from './supportAccess';
import { TeamError, canManage, type TeamActor } from './team';

/**
 * Help threads (O7). Anyone in an organisation opens a thread from the Help
 * button; Owners and Admins see all of their organisation's threads, everyone
 * else their own. Staff answer from the console inbox, where internal notes
 * stay with Koora.
 */

export const THREAD_STATUSES: Record<SupportThreadStatus, string> = {
  OPEN: 'Open',
  WAITING: 'Waiting on customer',
  CLOSED: 'Closed',
};
const statusKeys = Object.keys(THREAD_STATUSES) as [SupportThreadStatus, ...SupportThreadStatus[]];

const body = z.string().trim().min(1, 'Write a message.').max(5000);

export const threadCreateSchema = z
  .object({
    subject: z.string().trim().min(3, 'Add a subject.').max(150),
    message: body,
    pagePath: z
      .string()
      .max(300)
      .regex(/^\/[^\s]*$/, 'Not a page address.')
      .optional(),
    // Checked and stored by the route; only its presence matters here.
    screenshot: z.string().max(3_000_000).optional(),
  })
  .strict();

export const customerReplySchema = z.object({ message: body }).strict();

export const staffReplySchema = z
  .object({
    message: body,
    internal: z.boolean().default(false),
    status: z.enum(statusKeys).optional(),
  })
  .strict();

export const threadStatusSchema = z.object({ status: z.enum(statusKeys) }).strict();

export const savedReplySchema = z
  .object({
    title: z.string().trim().min(1, 'Name the reply.').max(100),
    body,
  })
  .strict();

export interface ThreadMessageView {
  id: string;
  kind: SupportMessageKind;
  authorName: string;
  body: string;
  hasScreenshot: boolean;
  createdAt: Date;
}

export interface ThreadSummary {
  id: string;
  subject: string;
  status: SupportThreadStatus;
  createdBy: string | null;
  lastMessageAt: Date;
  createdAt: Date;
  messageCount: number;
}

function messageView(m: { id: string; kind: SupportMessageKind; authorName: string; body: string; screenshotKey: string | null; createdAt: Date }): ThreadMessageView {
  return { id: m.id, kind: m.kind, authorName: m.authorName, body: m.body, hasScreenshot: Boolean(m.screenshotKey), createdAt: m.createdAt };
}

async function authorName(userId: string): Promise<{ name: string; email: string }> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  return { name: u?.name ?? u?.email ?? 'A team member', email: u?.email ?? '' };
}

// ── In the app ──

/** Opens a thread with its first message. */
export async function createThread(
  actor: TeamActor,
  input: Omit<z.infer<typeof threadCreateSchema>, 'screenshot'>,
  screenshotKey: string | null = null,
) {
  const who = await authorName(actor.id);
  const thread = await prisma.supportThread.create({
    data: {
      organisationId: actor.organisationId,
      createdById: actor.id,
      subject: input.subject,
      pagePath: input.pagePath ?? null,
      messages: {
        create: { kind: 'CUSTOMER', authorId: actor.id, authorName: who.name, body: input.message, screenshotKey },
      },
    },
    include: { organisation: { select: { name: true } } },
  });
  return { thread, organisationName: thread.organisation.name, authorName: who.name };
}

function visibleTo(actor: TeamActor) {
  return canManage(actor.role)
    ? { organisationId: actor.organisationId }
    : { organisationId: actor.organisationId, createdById: actor.id };
}

/** The threads someone in the organisation may see, newest activity first. */
export async function listOrgThreads(actor: TeamActor): Promise<ThreadSummary[]> {
  const threads = await prisma.supportThread.findMany({
    where: visibleTo(actor),
    orderBy: { lastMessageAt: 'desc' },
    take: 100,
    include: {
      createdBy: { select: { name: true, email: true } },
      _count: { select: { messages: { where: { kind: { not: 'NOTE' } } } } },
    },
  });
  return threads.map((t) => ({
    id: t.id,
    subject: t.subject,
    status: t.status,
    createdBy: t.createdBy?.name ?? t.createdBy?.email ?? null,
    lastMessageAt: t.lastMessageAt,
    createdAt: t.createdAt,
    messageCount: t._count.messages,
  }));
}

async function orgThread(actor: TeamActor, threadId: string) {
  const thread = await prisma.supportThread.findFirst({ where: { id: threadId, ...visibleTo(actor) } });
  if (!thread) throw new TeamError('Conversation not found.', 404);
  return thread;
}

/** One thread as the organisation sees it: internal notes left out. */
export async function getOrgThread(actor: TeamActor, threadId: string) {
  const thread = await orgThread(actor, threadId);
  const messages = await prisma.supportMessage.findMany({
    where: { threadId, kind: { not: 'NOTE' } },
    orderBy: { createdAt: 'asc' },
  });
  return { ...thread, messages: messages.map(messageView) };
}

/** A customer's reply. Reopens the thread. */
export async function customerReply(actor: TeamActor, threadId: string, message: string, screenshotKey: string | null = null) {
  const thread = await orgThread(actor, threadId);
  const who = await authorName(actor.id);
  const now = new Date();
  const [created] = await prisma.$transaction([
    prisma.supportMessage.create({
      data: { threadId, kind: 'CUSTOMER', authorId: actor.id, authorName: who.name, body: message, screenshotKey, createdAt: now },
    }),
    prisma.supportThread.update({ where: { id: threadId }, data: { status: 'OPEN', lastMessageAt: now } }),
  ]);
  return { message: messageView(created), subject: thread.subject };
}

/** The storage key of a screenshot the person may see, or a 404. */
export async function orgScreenshotKey(actor: TeamActor, threadId: string, messageId: string): Promise<string> {
  await orgThread(actor, threadId);
  const m = await prisma.supportMessage.findFirst({ where: { id: messageId, threadId, kind: { not: 'NOTE' } } });
  if (!m?.screenshotKey) throw new TeamError('Screenshot not found.', 404);
  return m.screenshotKey;
}

// ── In the console ──

export interface InboxThread extends ThreadSummary {
  organisationId: string;
  organisationName: string;
  lastMessage: { kind: SupportMessageKind; authorName: string; body: string } | null;
}

export const inboxFilterSchema = z.object({
  status: z.enum(statusKeys).optional(),
  organisationId: z.string().min(1).optional(),
});

/** The console inbox, newest activity first; the page groups it by organisation. */
export async function listInbox(filter: z.infer<typeof inboxFilterSchema> = {}, take = 200): Promise<InboxThread[]> {
  const threads = await prisma.supportThread.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.organisationId ? { organisationId: filter.organisationId } : {}),
    },
    orderBy: { lastMessageAt: 'desc' },
    take,
    include: {
      organisation: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
      messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { kind: true, authorName: true, body: true } },
      _count: { select: { messages: true } },
    },
  });
  return threads.map((t) => ({
    id: t.id,
    subject: t.subject,
    status: t.status,
    createdBy: t.createdBy?.name ?? t.createdBy?.email ?? null,
    lastMessageAt: t.lastMessageAt,
    createdAt: t.createdAt,
    messageCount: t._count.messages,
    organisationId: t.organisationId,
    organisationName: t.organisation.name,
    lastMessage: t.messages[0] ?? null,
  }));
}

export interface ConsoleThread {
  id: string;
  subject: string;
  status: SupportThreadStatus;
  pagePath: string | null;
  organisationId: string;
  organisationName: string;
  createdBy: { name: string | null; email: string } | null;
  createdAt: Date;
  messages: ThreadMessageView[];
  grant: SupportGrantView | null;
}

/** One thread for staff: every message and note, and the organisation's grant. */
export async function getConsoleThread(threadId: string): Promise<ConsoleThread | null> {
  const t = await prisma.supportThread.findUnique({
    where: { id: threadId },
    include: {
      organisation: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
      messages: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!t) return null;
  return {
    id: t.id,
    subject: t.subject,
    status: t.status,
    pagePath: t.pagePath,
    organisationId: t.organisationId,
    organisationName: t.organisation.name,
    createdBy: t.createdBy,
    createdAt: t.createdAt,
    messages: t.messages.map(messageView),
    grant: await activeSupportGrant(t.organisationId),
  };
}

async function consoleThreadRow(threadId: string) {
  const t = await prisma.supportThread.findUnique({
    where: { id: threadId },
    include: { createdBy: { select: { email: true } }, organisation: { select: { name: true } } },
  });
  if (!t) throw new AdminError('Conversation not found.', 404);
  return t;
}

/**
 * A staff reply or internal note. A reply moves the thread to the status
 * given, or to Waiting on customer, and returns whom to email; a note
 * changes nothing the customer sees.
 */
export async function staffReply(staff: AdminActor, threadId: string, input: z.infer<typeof staffReplySchema>) {
  const thread = await consoleThreadRow(threadId);
  const now = new Date();
  const kind: SupportMessageKind = input.internal ? 'NOTE' : 'STAFF';
  const status = input.status ?? (input.internal ? thread.status : 'WAITING');
  const [created] = await prisma.$transaction([
    prisma.supportMessage.create({
      data: { threadId, kind, authorId: staff.id, authorName: staff.name ?? staff.email, body: input.message, createdAt: now },
    }),
    prisma.supportThread.update({
      where: { id: threadId },
      data: { status, ...(input.internal ? {} : { lastMessageAt: now }) },
    }),
  ]);
  await recordAdminAction(staff, input.internal ? 'thread.note' : 'thread.reply', {
    organisationId: thread.organisationId,
    target: { type: 'thread', id: threadId, label: thread.subject },
    details: { status },
  });
  return {
    message: messageView(created),
    status,
    subject: thread.subject,
    organisationName: thread.organisation.name,
    recipient: input.internal ? null : (thread.createdBy?.email ?? null),
  };
}

/** Changes a thread's status; returns the previous one for undo. */
export async function setThreadStatus(staff: AdminActor, threadId: string, status: SupportThreadStatus) {
  const thread = await consoleThreadRow(threadId);
  await prisma.supportThread.update({ where: { id: threadId }, data: { status } });
  await recordAdminAction(staff, 'thread.status', {
    organisationId: thread.organisationId,
    target: { type: 'thread', id: threadId, label: thread.subject },
    details: { previous: thread.status, status },
  });
  return { previous: thread.status, status };
}

/** A screenshot's storage key for staff; looking is logged. */
export async function consoleScreenshotKey(staff: AdminActor, threadId: string, messageId: string): Promise<string> {
  const thread = await consoleThreadRow(threadId);
  const m = await prisma.supportMessage.findFirst({ where: { id: messageId, threadId } });
  if (!m?.screenshotKey) throw new AdminError('Screenshot not found.', 404);
  await recordAdminAction(staff, 'thread.screenshot', {
    organisationId: thread.organisationId,
    target: { type: 'thread', id: threadId, label: thread.subject },
    details: { messageId },
  });
  return m.screenshotKey;
}

// ── Saved replies ──

export async function listSavedReplies() {
  return prisma.supportSavedReply.findMany({
    orderBy: { title: 'asc' },
    include: { createdBy: { select: { name: true, email: true } } },
  });
}

export async function createSavedReply(staff: AdminActor, input: z.infer<typeof savedReplySchema>) {
  const reply = await prisma.supportSavedReply.create({ data: { ...input, createdById: staff.id } });
  await recordAdminAction(staff, 'reply.save', { target: { type: 'saved_reply', id: reply.id, label: reply.title } });
  return reply;
}

/** Deletes a saved reply; returns it so the console can undo. */
export async function deleteSavedReply(staff: AdminActor, id: string) {
  const reply = await prisma.supportSavedReply.findUnique({ where: { id } });
  if (!reply) throw new AdminError('Saved reply not found.', 404);
  await prisma.supportSavedReply.delete({ where: { id } });
  await recordAdminAction(staff, 'reply.delete', { target: { type: 'saved_reply', id, label: reply.title } });
  return { title: reply.title, body: reply.body };
}
