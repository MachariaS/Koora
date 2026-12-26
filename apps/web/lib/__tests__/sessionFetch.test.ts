import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionFetch } from '../sessionFetch';

const fetchMock = vi.fn();
const getToken = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  getToken.mockReset().mockResolvedValue('token');
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', { Clerk: { session: { getToken } } });
});
afterEach(() => vi.unstubAllGlobals());

const answer = (status: number) => new Response('{}', { status });

describe('sessionFetch (K12)', () => {
  it('refreshes the session and tries once more after a 401', async () => {
    fetchMock.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    const res = await sessionFetch('/api/data-sources');
    expect(res.status).toBe(200);
    expect(getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after one retry, so the page can say it could not load', async () => {
    fetchMock.mockResolvedValue(answer(401));
    expect((await sessionFetch('/api/data-sources')).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry other answers', async () => {
    fetchMock.mockResolvedValue(answer(500));
    expect((await sessionFetch('/api/data-sources')).status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getToken).not.toHaveBeenCalled();
  });

  it('still retries when the refresh itself fails', async () => {
    getToken.mockRejectedValue(new Error('offline'));
    fetchMock.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    expect((await sessionFetch('/api/x', { method: 'POST', body: '{}' })).status).toBe(200);
    expect(fetchMock.mock.calls[1]).toEqual(['/api/x', { method: 'POST', body: '{}' }]);
  });
});
