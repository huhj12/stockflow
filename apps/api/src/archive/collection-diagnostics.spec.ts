import { describe, it, expect, vi } from 'vitest';
import { diagnosisPage, recordIssue } from './collection-diagnostics';
import { CollectionError } from './collection-error';
import { collectDaily } from './collector';
import type { PoolClient } from 'pg';
import type { ArchiveRepository } from './archive.repository';
const id = '11111111-1111-4111-8111-111111111111';
describe('diagnostic query limits', () => {
  it('keeps bigint cursors as strings', () => {
    expect(diagnosisPage(id, '100', '9223372036854775807')).toEqual({
      id,
      limit: 100,
      after: '9223372036854775807',
    });
    expect(diagnosisPage(id, undefined, undefined).limit).toBe(50);
    expect(diagnosisPage(id, '1', '0139F0', true).after).toBe('0139F0');
  });
  it.each([
    [null, undefined, undefined],
    [id, '0', undefined],
    [id, '101', undefined],
    [id, ['1'], undefined],
    [id, undefined, ['1']],
    [id, undefined, '-1'],
    [id, undefined, '9223372036854775808'],
    [id, undefined, '01'],
    ['bad', undefined, undefined],
  ])('rejects invalid input %#', (i, l, a) => {
    expect(() => diagnosisPage(i, l, a)).toThrow();
  });
  it('rejects lowercase or incomplete target codes', () => {
    expect(() => diagnosisPage(id, '1', '0139f0', true)).toThrow();
  });
});
describe('safe issue writes', () => {
  it('does not inspect or store an upstream message/cause', async () => {
    const query = vi.fn(async () => ({}));
    const client = { query } as unknown as PoolClient;
    await recordIssue(
      client,
      id,
      '005930',
      '2026-11-01',
      '2026-11-01',
      Error('SECRET_SENTINEL', { cause: 'SECRET_SENTINEL' }),
      1,
    );
    expect(JSON.stringify(query.mock.calls)).not.toContain('SECRET_SENTINEL');
    expect(query.mock.calls[0][1]).toEqual([
      id,
      '005930',
      '2026-11-01',
      '2026-11-01',
      'unknown',
      'fetch',
      1,
      false,
      null,
    ]);
  });
  it('stores only typed diagnostic fields', async () => {
    const query = vi.fn(async () => ({}));
    await recordIssue(
      { query } as unknown as PoolClient,
      id,
      null,
      '2026-11-01',
      '2026-11-01',
      new CollectionError('authentication', 'token', 401),
      1,
    );
    expect(query.mock.calls[0][1]).toEqual([
      id,
      null,
      '2026-11-01',
      '2026-11-01',
      'authentication',
      'token',
      1,
      false,
      401,
    ]);
  });
  it('aborts if diagnostic persistence fails and releases its lock', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('INSERT INTO archive_collection_issues'))
        throw Error('SECRET_SENTINEL');
      return { rows: [{ locked: true }] };
    });
    const release = vi.fn();
    const repo = {
      pool: { connect: async () => ({ query, release }) },
      seed: vi.fn(async () => {}),
      writeBars: vi.fn(),
    } as unknown as ArchiveRepository;
    const daily = vi.fn(async () => {
      throw new CollectionError('authentication', 'token');
    });
    await expect(
      collectDaily(
        repo,
        { source: 'fixture', daily },
        [{ code: '005930', name: 'fixture', market: 'KOSPI', sector: 'test' }],
        '2026-11-01',
        '2026-11-01',
      ),
    ).rejects.toThrow('Collection failed');
    expect(daily).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(false);
  });
});
