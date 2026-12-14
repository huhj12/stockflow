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
        await GET(new Request('http://localhost/archive/data/recovery-apply'), {
          params: Promise.resolve({ path: ['recovery-apply'] }),
        })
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

describe('read-only diagnosis BFF', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const call = (segments: string[], query = '') =>
    GET(
      new Request(
        'http://localhost/archive/data/' + segments.join('/') + query,
        { headers: { Authorization: 'Basic fixture-only' } },
      ),
      { params: Promise.resolve({ path: segments }) },
    );
  it('forces KIS before history selection and strips fields outside the view contract', async () => {
    enabled();
    const upstream = vi.fn<typeof fetch>(async () =>
      Response.json([
        {
          id,
          source: 'kis',
          status: 'failed',
          date_from: '2026-11-01',
          date_to: '2026-11-27',
          started_at: '2026-11-27T10:00:00Z',
          finished_at: null,
          attempted: 1,
          succeeded: 0,
          failedCount: 1,
          rows_written: 0,
          failure_codes: ['SECRET'],
          raw: 'SECRET',
        },
      ]),
    );
    vi.stubGlobal('fetch', upstream);
    const r = await call(['collection-runs']);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(String(upstream.mock.calls[0][0])).toContain(
      'collection-runs?source=kis',
    );
    expect(await r.text()).not.toContain('SECRET');
  });
  it('rejects malformed routes, duplicated options, fixture source and write paths before upstream', async () => {
    enabled();
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    for (const [segments, query, status] of [
      [['collection-runs', 'bad', 'issues'], '', 404],
      [['collection-runs', id, 'apply'], '', 404],
      [['collection-runs'], '?source=fixture', 400],
      [['collection-runs'], '?source=kis&source=kis', 400],
      [['collection-runs', id, 'issues'], '?after=9223372036854775808', 400],
      [['collection-runs', id, 'targets'], '?after=5930', 400],
      [['collection-runs', id, 'issues'], '?limit=1&limit=2', 400],
    ] as const)
      expect((await call([...segments], query)).status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('fails closed on an upstream response for a different run', async () => {
    enabled();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          runId: '22222222-2222-4222-8222-222222222222',
          raw: 'SECRET',
        }),
      ),
    );
    const r = await call(['collection-runs', id, 'issues']);
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain('SECRET');
  });
});
