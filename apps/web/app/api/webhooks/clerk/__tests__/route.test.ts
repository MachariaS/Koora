import { randomBytes } from 'node:crypto';
import { Webhook } from 'svix';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, hdrs } = vi.hoisted(() => ({
  db: { user: { create: vi.fn() } },
  hdrs: { current: new Headers() },
}));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('next/headers', () => ({ headers: async () => hdrs.current }));

import { POST } from '../route';

const secret = `whsec_${randomBytes(24).toString('base64')}`;

const event = {
  type: 'user.created',
  data: {
    id: 'user_prod_1',
    first_name: 'Ada',
    last_name: 'Lovelace',
    primary_email_address_id: 'e1',
    email_addresses: [{ id: 'e1', email_address: 'ada@example.com' }],
  },
};

function deliver(payload: unknown, signWith = secret) {
  const body = JSON.stringify(payload);
  const id = 'msg_1';
  const at = new Date();
  hdrs.current = new Headers({
    'svix-id': id,
    'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
    'svix-signature': new Webhook(signWith).sign(id, at, body),
  });
  return POST(new Request('http://localhost/api/webhooks/clerk', { method: 'POST', body }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CLERK_WEBHOOK_SECRET', secret);
});

describe('POST /api/webhooks/clerk', () => {
  it('creates the user on user.created', async () => {
    const res = await deliver(event);
    expect(res.status).toBe(200);
    expect(db.user.create).toHaveBeenCalledWith({
      data: { clerkId: 'user_prod_1', email: 'ada@example.com', name: 'Ada Lovelace' },
    });
  });

  it('acknowledges a user that already exists so Clerk stops retrying', async () => {
    db.user.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint'), { code: 'P2002' }));
    expect((await deliver(event)).status).toBe(200);
  });

  it('still fails on other database errors', async () => {
    db.user.create.mockRejectedValueOnce(new Error('connection lost'));
    await expect(deliver(event)).rejects.toThrow('connection lost');
  });

  it('rejects a payload signed with another secret', async () => {
    const res = await deliver(event, `whsec_${randomBytes(24).toString('base64')}`);
    expect(res.status).toBe(400);
    expect(db.user.create).not.toHaveBeenCalled();
  });
});
