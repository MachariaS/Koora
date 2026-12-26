'use client';

type ClerkWindow = { Clerk?: { session?: { getToken: (o?: { skipCache?: boolean }) => Promise<string | null> } | null } };

/** Asks Clerk for a new session token, which also renews the session cookie the API reads. */
async function refreshSession(): Promise<void> {
  try {
    await (window as unknown as ClerkWindow).Clerk?.session?.getToken({ skipCache: true });
  } catch {
    // The retry below answers 401 again, and the page says so.
  }
}

/**
 * fetch() for the app's own API. When the session token has expired the API
 * answers 401 (K12): the session is refreshed and the request sent once more.
 * The body must be a string or absent, so it can be sent twice.
 */
export async function sessionFetch(input: string, init?: RequestInit & { body?: string }): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  await refreshSession();
  return fetch(input, init);
}
