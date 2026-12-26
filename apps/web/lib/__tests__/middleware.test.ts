import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The handler itself, without Clerk around it; route matching is Clerk's own.
vi.mock('@clerk/nextjs/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@clerk/nextjs/server')>()),
  clerkMiddleware: (handler: unknown) => handler,
}));

import middleware from '../../middleware';

type Handler = (auth: unknown, request: NextRequest) => Promise<Response | undefined>;
const handle = middleware as unknown as Handler;

const session = { userId: null as string | null };
const protect = vi.fn();
const auth = Object.assign(async () => session, { protect });
const call = (path: string) => handle(auth, new NextRequest(`http://localhost${path}`));

beforeEach(() => {
  session.userId = null;
  protect.mockReset();
  delete process.env.ADMIN_HOST;
});

describe('middleware (K12)', () => {
  it('answers an API call without a session with a 401, not a 404', async () => {
    const res = await call('/api/data-sources');
    expect(res?.status).toBe(401);
    expect(await res!.json()).toEqual({ error: 'Your session has ended. Sign in again.' });
    expect(protect).not.toHaveBeenCalled();
  });

  it('lets a signed-in API call through', async () => {
    session.userId = 'user_1';
    expect(await call('/api/data-sources')).toBeUndefined();
    expect(protect).toHaveBeenCalled();
  });

  it('still sends a page without a session to sign in', async () => {
    await call('/data-sources');
    expect(protect).toHaveBeenCalled();
  });

  it('leaves public API routes alone', async () => {
    expect(await call('/api/public/push/src1')).toBeUndefined();
    expect(await call('/api/health')).toBeUndefined();
    expect(protect).not.toHaveBeenCalled();
  });
});
