import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveBaseUrl, requestArchive } from './server';
import { GET } from '../../app/archive/data/[...path]/route';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function enabled() {
  vi.stubEnv('ENABLE_PRIVATE_ARCHIVE_UI', '1');
  vi.stubEnv('PRIVATE_ARCHIVE_API_URL', 'http://127.0.0.1:4400/api/archive');
}
describe('private archive boundary', () => {
  it('fails closed when disabled or misconfigured', async () => {
    vi.stubEnv('ENABLE_PRIVATE_ARCHIVE_UI', '0');
    expect(archiveBaseUrl()).toBeNull();
    expect((await requestArchive('stocks', '', 'Basic abc')).status).toBe(404);
    enabled();
    vi.stubEnv(
      'PRIVATE_ARCHIVE_API_URL',
      'http://user:secret@localhost:4400/api/archive',
    );
    expect(archiveBaseUrl()).toBeNull();
  });
  it('does not contact upstream without Basic authentication', async () => {
    enabled();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const response = await requestArchive('stocks', '', null);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('Basic');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('forwards credentials only to the configured upstream without redirects or caching', async () => {
    enabled();
    const fetch = vi.fn(async () => Response.json({ items: [], total: 0 }));
    vi.stubGlobal('fetch', fetch);
    const response = await requestArchive(
      'stocks',
      '?query=005930',
      'Basic test-only',
    );
    expect(fetch).toHaveBeenCalledWith(
      new URL('http://127.0.0.1:4400/api/archive/stocks?query=005930'),
      expect.objectContaining({
        redirect: 'error',
        cache: 'no-store',
        headers: {
          Authorization: 'Basic test-only',
          Accept: 'application/json',
        },
      }),
    );
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ items: [], total: 0 });
  });
  it('hides upstream errors and blocks unrelated routes and fixture selection', async () => {
    enabled();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('internal secret');
      }),
    );
    const response = await requestArchive('stocks', '', 'Basic test-only');
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('secret');
    expect(
      (
        await GET(
          new Request('http://localhost/archive/data/collection-runs'),
          { params: Promise.resolve({ path: ['collection-runs'] }) },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await GET(
          new Request('http://localhost/archive/data/stocks?source=fixture'),
          { params: Promise.resolve({ path: ['stocks'] }) },
        )
      ).status,
    ).toBe(400);
  });
});
