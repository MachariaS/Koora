// Outgoing email from the web app (team invites, F3.6). Sends through
// Resend's HTTP API when RESEND_API_KEY and EMAIL_FROM are set; otherwise it
// reports that nothing was sent, so the caller can show a link to share by
// hand. Logs never carry addresses or content. Mirrors apps/worker/src/lib/email.ts.

export interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  html?: string;
}

export interface EmailResult {
  sent: boolean;
  reason?: string;
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(message: EmailMessage, fetchImpl: typeof fetch = fetch): Promise<EmailResult> {
  if (message.to.length === 0) return { sent: false, reason: 'no recipients' };
  if (!emailConfigured()) return { sent: false, reason: 'not configured' };
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    if (!res.ok) {
      console.error(`[email] Resend responded ${res.status} for "${message.subject}"`);
      return { sent: false, reason: `Resend responded ${res.status}` };
    }
    return { sent: true };
  } catch {
    console.error(`[email] could not reach Resend for "${message.subject}"`);
    return { sent: false, reason: 'unreachable' };
  }
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
