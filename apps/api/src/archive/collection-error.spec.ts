import { describe, it, expect, vi } from 'vitest';
import {
  CollectionError,
  httpFailure,
  retryAfter,
  withCollectionRetry,
  abortable,
} from './collection-error';
import { KisClient } from './kis-client';
import { collectDaily } from './collector';
import type { ArchiveRepository } from './archive.repository';
describe('bounded collection retry', () => {
  it.each([
    'network',
    'timeout',
    'rate_limit',
    'upstream_unavailable',
  ] as const)('retries %s at most three times', async (category) => {
    const op = vi.fn(async () => {
      throw new CollectionError(category, 'fetch');
    });
    const wait = vi.fn(async () => {});
    await expect(
      withCollectionRetry(op, { wait, random: () => 1 }),
    ).rejects.toMatchObject({ category, attempts: 3 });
    expect(op).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls.map((c) => c[0])).toEqual([750, 1250]);
  });
  it.each([
    'authentication',
    'configuration',
    'invalid_response',
    'business_unknown',
    'database',
    'empty_result',
    'unknown',
    'cancelled',
  ] as const)('does not retry %s', async (category) => {
    const op = vi.fn(async () => {
      throw new CollectionError(category, 'fetch');
    });
    const wait = vi.fn(async () => {});
    await expect(withCollectionRetry(op, { wait })).rejects.toMatchObject({
      category,
      attempts: 1,
    });
    expect(op).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });
  it('returns success after a transient error without adding another retry layer', async () => {
    const op = vi
      .fn()
      .mockRejectedValueOnce(new CollectionError('network', 'fetch'))
      .mockResolvedValue('ok');
    expect(
      await withCollectionRetry(op, { wait: async () => {}, random: () => 0 }),
    ).toBe('ok');
    expect(op).toHaveBeenCalledTimes(2);
  });
  it('honors Retry-After at the cap and stops above it', async () => {
    const wait = vi.fn(async () => {});
    const op = vi.fn(async () => {
      throw httpFailure(429, 'fetch', 30001);
    });
    await expect(withCollectionRetry(op, { wait })).rejects.toMatchObject({
      attempts: 1,
    });
    expect(wait).not.toHaveBeenCalled();
    const next = vi
      .fn()
      .mockRejectedValueOnce(httpFailure(503, 'fetch', 30000))
      .mockResolvedValue([]);
    await withCollectionRetry(next, { wait });
    expect(wait).toHaveBeenCalledWith(30000, undefined);
  });
  it('parses seconds and HTTP dates without exposing the header', () => {
    expect(retryAfter('2')).toBe(2000);
    expect(
      retryAfter(
        'Wed, 01 Jan 2031 00:00:01 GMT',
        Date.parse('2031-01-01T00:00:00Z'),
      ),
    ).toBe(1000);
    expect(retryAfter('secret-sentinel')).toBeUndefined();
  });
  it.each([
    [401, 'authentication'],
    [403, 'authentication'],
    [429, 'rate_limit'],
    [503, 'upstream_unavailable'],
    [400, 'business_unknown'],
  ] as const)('classifies HTTP %s', (status, category) => {
    expect(httpFailure(status, 'token')).toMatchObject({
      category,
      stage: 'token',
      httpStatus: status,
    });
  });
  it('sanitizes unknown errors without inspecting their message or cause', async () => {
    const op = vi.fn(async () => {
      throw Error('SECRET_SENTINEL');
    });
    try {
      await withCollectionRetry(op);
    } catch (e) {
      expect(JSON.stringify(e) + String(e)).not.toContain('SECRET_SENTINEL');
      expect(e).toMatchObject({ category: 'unknown', attempts: 1 });
    }
    expect(op).toHaveBeenCalledTimes(1);
  });
  it('cancels before the first attempt and during retry waiting', async () => {
    const c = new AbortController();
    c.abort('SECRET_SENTINEL');
    const op = vi.fn(async () => 1);
    await expect(
      withCollectionRetry(op, { signal: c.signal }),
    ).rejects.toMatchObject({ category: 'cancelled' });
    expect(op).not.toHaveBeenCalled();
    const second = new AbortController();
    const fail = vi.fn(async () => {
      throw httpFailure(503, 'fetch');
    });
    await expect(
      withCollectionRetry(fail, {
        signal: second.signal,
        wait: async () => {
          second.abort('SECRET_SENTINEL');
        },
      }),
    ).rejects.toMatchObject({ category: 'cancelled' });
    expect(fail).toHaveBeenCalledTimes(1);
  });
  it('cancels an in-flight waiter and consumes a late producer rejection', async () => {
    let reject!: (e: Error) => void;
    const task = new Promise<number>((_, r) => {
      reject = r;
    });
    const c = new AbortController();
    const pending = abortable(task, c.signal);
    c.abort();
    await expect(pending).rejects.toMatchObject({ category: 'cancelled' });
    reject(Error('SECRET_SENTINEL'));
    await Promise.resolve();
  });
  it('does not refetch provider data after a DB write failure and releases the lock', async () => {
    const query = vi.fn(async () => ({ rows: [{ locked: true }] }));
    const release = vi.fn();
    const repo = {
      pool: { connect: async () => ({ query, release }) },
      seed: vi.fn(async () => {}),
      writeBars: vi.fn(async () => {
        throw Error('SECRET_SENTINEL');
      }),
    } as unknown as ArchiveRepository;
    const daily = vi.fn(async () => [
      {
        date: '2026-11-24',
        open: 100,
        high: 110,
        low: 90,
        close: 100,
        volume: 0,
      },
    ]);
    const result = await collectDaily(
      repo,
      { source: 'fixture', daily },
      [{ code: '005930', name: 'fixture', market: 'KOSPI', sector: 'test' }],
      '2026-11-24',
      '2026-11-24',
    );
    expect(result.status).toBe('failed');
    expect(daily).toHaveBeenCalledTimes(1);
    expect(repo.writeBars).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(false);
    expect(JSON.stringify(result)).not.toContain('SECRET_SENTINEL');
  });
});
describe('KIS boundary classification without real requests', () => {
  it('keeps a token HTTP failure distinct and strips its body', async () => {
    const request = vi.fn(
      async () => new Response('SECRET_SENTINEL', { status: 401 }),
    );
    await expect(
      new KisClient(
        'fixture-key',
        'fixture-secret',
        request,
        async () => {},
      ).daily('005930', '2026-11-24', '2026-11-24'),
    ).rejects.toMatchObject({
      category: 'authentication',
      stage: 'token',
      httpStatus: 401,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('does not classify unknown business codes as transient', async () => {
    const request = vi.fn(async (input) =>
      Response.json(
        String(input).endsWith('tokenP')
          ? {
              access_token: 'fixture-token',
              access_token_token_expired: '2099-01-01 00:00:00',
            }
          : { rt_cd: '1', msg_cd: 'SECRET_SENTINEL' },
      ),
    );
    await expect(
      new KisClient('fixture', 'fixture', request, async () => {}).daily(
        '005930',
        '2026-11-24',
        '2026-11-24',
      ),
    ).rejects.toMatchObject({ category: 'business_unknown', stage: 'fetch' });
  });
  it('cancels before token issuance', async () => {
    const request = vi.fn();
    const c = new AbortController();
    c.abort();
    await expect(
      new KisClient('fixture', 'fixture', request, async () => {}).daily(
        '005930',
        '2026-11-24',
        '2026-11-24',
        c.signal,
      ),
    ).rejects.toMatchObject({ category: 'cancelled' });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('request deadline and normalized response', () => {
  it('classifies its own deadline without retaining the abort reason', async () => {
    const deadline = new AbortController();
    const spy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    try {
      const request: typeof fetch = async () => {
        deadline.abort('SECRET_SENTINEL');
        throw Error('SECRET_SENTINEL');
      };
      await expect(
        new KisClient('fixture', 'fixture', request, async () => {}).daily(
          '005930',
          '2026-11-24',
          '2026-11-24',
        ),
      ).rejects.toMatchObject({ category: 'timeout', stage: 'token' });
    } finally {
      spy.mockRestore();
    }
  });
  it('keeps invalid OHLCV at normalize stage', async () => {
    const request: typeof fetch = async (input) =>
      Response.json(
        String(input).endsWith('tokenP')
          ? {
              access_token: 'fixture-token',
              access_token_token_expired: '2099-01-01 00:00:00',
            }
          : { rt_cd: '0', output2: [{ stck_bsop_date: 'SECRET_SENTINEL' }] },
      );
    await expect(
      new KisClient('fixture', 'fixture', request, async () => {}).daily(
        '005930',
        '2026-11-24',
        '2026-11-24',
      ),
    ).rejects.toMatchObject({
      category: 'invalid_response',
      stage: 'normalize',
      retryable: false,
    });
  });
  it('rejects loose non-HTTP Retry-After date formats', () => {
    expect(retryAfter('1.5')).toBeUndefined();
    expect(retryAfter('-1')).toBeUndefined();
  });
});

describe('body transport versus JSON syntax', () => {
  it('retries a broken HTTP-200 body stream using the cached token', async () => {
    let quotes = 0;
    const request: typeof fetch = async (input) => {
      if (String(input).endsWith('tokenP'))
        return Response.json({
          access_token: 'fixture-token',
          access_token_token_expired: '2099-01-01 00:00:00',
        });
      quotes++;
      if (quotes === 1)
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode('{'));
              c.error(new TypeError('SECRET_SENTINEL'));
            },
          }),
        );
      return Response.json({ rt_cd: '0', output2: [] });
    };
    const client = new KisClient('fixture', 'fixture', request, async () => {});
    expect(
      await withCollectionRetry(
        () => client.daily('005930', '2026-11-24', '2026-11-24'),
        { wait: async () => {} },
      ),
    ).toEqual([]);
    expect(quotes).toBe(2);
  });
  it('does not retry syntactically invalid JSON', async () => {
    const request = vi.fn(async () => new Response('{SECRET_SENTINEL'));
    try {
      await withCollectionRetry(() =>
        new KisClient('fixture', 'fixture', request, async () => {}).daily(
          '005930',
          '2026-11-24',
          '2026-11-24',
        ),
      );
      throw Error('Expected rejection');
    } catch (e) {
      expect(e).toMatchObject({
        category: 'invalid_response',
        stage: 'token',
        attempts: 1,
      });
      expect(String(e) + JSON.stringify(e)).not.toContain('SECRET_SENTINEL');
    }
    expect(request).toHaveBeenCalledTimes(1);
  });
});
