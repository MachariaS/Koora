import { afterEach, describe, expect, it, vi } from 'vitest';
import { escapeHtml, sendEmail } from '../email';

const message = { to: ['a@example.com'], subject: 'Hello', text: 'Body' };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('sendEmail', () => {
  it('logs instead of sending when no provider is configured', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const fetchImpl = vi.fn();
    expect(await sendEmail(message, fetchImpl)).toEqual({ sent: false, reason: 'not configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts to Resend when configured', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('EMAIL_FROM', 'Koora <alerts@example.com>');
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await sendEmail(message, fetchImpl as unknown as typeof fetch)).toEqual({ sent: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(init.body as string)).toMatchObject({ from: 'Koora <alerts@example.com>', to: ['a@example.com'], subject: 'Hello' });
  });

  it('reports a provider error without throwing', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('EMAIL_FROM', 'alerts@example.com');
    const fetchImpl = vi.fn(async () => new Response('no', { status: 422 }));
    expect(await sendEmail(message, fetchImpl as unknown as typeof fetch)).toEqual({ sent: false, reason: 'Resend responded 422' });
  });

  it('skips an empty recipient list', async () => {
    expect(await sendEmail({ ...message, to: [] })).toEqual({ sent: false, reason: 'no recipients' });
  });
});

describe('escapeHtml', () => {
  it('escapes markup', () => {
    expect(escapeHtml('<b>"x" & y</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt;');
  });
});
