import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseCollectionStatus,
  archiveTime,
  collectionStatusLabels,
} from './collection-status';
import { fetchArchiveCollectionStatus } from './archive-data';
const run = {
  status: 'success',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-27',
  startedAt: '2026-11-27T10:00:00Z',
  finishedAt: '2026-11-27T10:10:00Z',
  attempted: 30,
  succeeded: 30,
  rowsWritten: 600,
  failedCount: 0,
};
const data = {
  source: 'kis',
  exchange: 'KRX',
  adjusted: false,
  scope: 'stored-archive',
  checkedAt: '2026-11-27T10:11:00Z',
  latestRun: run,
  lastSuccessfulRun: run,
  latestStoredDate: '2026-11-27',
  lastCollectedAt: '2026-11-27T10:10:00Z',
};
afterEach(() => vi.unstubAllGlobals());
describe('private collection status contract', () => {
  it('accepts no runs and no stored bars independently', () => {
    expect(
      parseCollectionStatus({
        ...data,
        latestRun: null,
        lastSuccessfulRun: null,
        latestStoredDate: null,
        lastCollectedAt: null,
      }).latestRun,
    ).toBeNull();
    expect(
      parseCollectionStatus({
        ...data,
        latestRun: null,
        lastSuccessfulRun: null,
      }).latestStoredDate,
    ).toBe('2026-11-27');
  });
  it.each(Object.keys(collectionStatusLabels))(
    'keeps %s distinct from last success',
    (status) => {
      expect(
        parseCollectionStatus({ ...data, latestRun: { ...run, status } })
          .lastSuccessfulRun?.status,
      ).toBe('success');
    },
  );
  it('rejects mixed sources, incomplete or malformed responses', () => {
    for (const bad of [
      { ...data, source: 'fixture' },
      { ...data, exchange: 'NXT' },
      { ...data, adjusted: true },
      { ...data, scope: 'market' },
      { ...data, checkedAt: 'bad' },
      { ...data, latestStoredDate: '2026-02-30' },
      { ...data, lastCollectedAt: 'bad' },
      { ...data, latestRun: { ...run, status: 'unknown' } },
      { ...data, latestRun: { ...run, attempted: -1 } },
      { ...data, lastSuccessfulRun: { ...run, status: 'failed' } },
      {},
    ])
      expect(() => parseCollectionStatus(bad)).toThrow();
  });
  it('formats timestamps in KST across the UTC day boundary', () => {
    const text = archiveTime('2026-11-27T23:30:00Z');
    expect(text).toContain('28');
    expect(text).toContain('08:30:00');
    expect(archiveTime(null)).toBe('기록 없음');
  });
  it('uses the existing cancellable no-store BFF fetch', async () => {
    const fetch = vi.fn(async () => Response.json(data));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    await fetchArchiveCollectionStatus(signal);
    expect(fetch).toHaveBeenCalledWith(
      '/archive/data/collection-status',
      expect.objectContaining({
        signal,
        cache: 'no-store',
        credentials: 'same-origin',
      }),
    );
  });
});
