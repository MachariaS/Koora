import { saveImportFile } from '@koora/storage';
import { escapeHtml, sendEmail } from '@/lib/email';
import { SITE_URL } from '@/lib/site';

/** Help threads (O7): screenshots and the emails around a thread. */

export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

const TYPES: { mime: string; ext: string; magic: number[] }[] = [
  { mime: 'image/png', ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { mime: 'image/jpeg', ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  { mime: 'image/webp', ext: 'webp', magic: [0x52, 0x49, 0x46, 0x46] },
];

/**
 * Reads a screenshot sent as a data URL: PNG, JPEG or WebP, up to 2 MB, with
 * file contents that match the stated type.
 */
export function parseScreenshot(dataUrl: string): { data: Buffer; mime: string; ext: string } | { error: string } {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return { error: 'The screenshot must be a PNG, JPEG or WebP image.' };
  const type = TYPES.find((t) => t.mime === match[1])!;
  const data = Buffer.from(match[2]!, 'base64');
  if (data.length > MAX_SCREENSHOT_BYTES) return { error: 'The screenshot must be 2 MB or smaller.' };
  if (!type.magic.every((b, i) => data[i] === b)) return { error: 'The screenshot does not look like an image.' };
  return { data, mime: type.mime, ext: type.ext };
}

/** Stores a screenshot; the key is kept on the message. */
export async function saveScreenshot(organisationId: string, shot: { data: Buffer; ext: string }): Promise<string> {
  return saveImportFile(`support-${organisationId}.${shot.ext}`, shot.data);
}

export function screenshotMime(key: string): string {
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/** Where console links point: the admin host's root, or /admin on the app. */
export function consoleBaseUrl(): string {
  const host = process.env.ADMIN_HOST?.trim();
  return host ? `https://${host}` : `${SITE_URL}/admin`;
}

/** Tells Koora Support about a new thread or customer reply, if SUPPORT_INBOX_EMAIL is set. */
export async function notifySupportInbox(input: { organisationName: string; subject: string; author: string; message: string; threadId: string }) {
  const to = process.env.SUPPORT_INBOX_EMAIL?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  if (to.length === 0) return { sent: false, reason: 'no inbox' };
  const url = `${consoleBaseUrl()}/support/${input.threadId}`;
  return sendEmail({
    to,
    subject: `[${input.organisationName}] ${input.subject}`,
    text: `${input.author} wrote:\n\n${input.message}\n\nAnswer in the console: ${url}`,
    html: `<p>${escapeHtml(input.author)} wrote:</p><blockquote style="white-space:pre-wrap">${escapeHtml(input.message)}</blockquote><p><a href="${escapeHtml(url)}">Answer in the console</a></p>`,
  });
}

/** Emails a staff reply to the person who opened the thread. */
export async function emailStaffReply(input: { to: string; subject: string; organisationName: string; message: string; threadId: string }) {
  const url = `${SITE_URL}/help/${input.threadId}`;
  return sendEmail({
    to: [input.to],
    subject: `Re: ${input.subject}`,
    text: `Koora Support replied:\n\n${input.message}\n\nReply in Koora: ${url}\n(Replies to this email are not read yet; please answer in Koora.)`,
    html: `<p>Koora Support replied:</p><blockquote style="white-space:pre-wrap">${escapeHtml(input.message)}</blockquote><p><a href="${escapeHtml(url)}">Reply in Koora</a>. Replies to this email are not read yet; please answer in Koora.</p>`,
  });
}
