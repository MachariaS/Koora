// Outgoing email for alerts and digests. Sends through Resend's HTTP API when
// RESEND_API_KEY and EMAIL_FROM are set; otherwise logs that it would have
// sent, without addresses or content, so nothing personal reaches the logs.

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: Array<{ filename: string; content: Uint8Array }>;
  /** The provider drops a repeat with the same key, so a retried job cannot send twice. */
  idempotencyKey?: string;
}

export interface EmailResult {
  sent: boolean;
  reason?: string;
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

/** The web app's address, for links in emails. */
export function appUrl(path = ''): string {
  const base = (process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  return `${base}${path}`;
}

export async function sendEmail(message: EmailMessage, fetchImpl: typeof fetch = fetch): Promise<EmailResult> {
  if (message.to.length === 0) return { sent: false, reason: 'no recipients' };
  if (!emailConfigured()) {
    console.log(`[email] not sent (RESEND_API_KEY or EMAIL_FROM not set): "${message.subject}" to ${message.to.length} recipient(s)`);
    return { sent: false, reason: 'not configured' };
  }
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
      ...(message.attachments?.length
        ? { attachments: message.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') })) }
        : {}),
    }),
  });
  if (!res.ok) {
    const reason = `Resend responded ${res.status}`;
    console.error(`[email] ${reason} for "${message.subject}"`);
    return { sent: false, reason };
  }
  return { sent: true };
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
