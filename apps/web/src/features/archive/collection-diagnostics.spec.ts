import { describe, it, expect } from 'vitest';
import {
  parseCollectionRuns,
  parseDiagnosisPage,
  parseTargetPage,
  isIssueCursor,
} from './collection-diagnostics';
const id = '11111111-1111-4111-8111-111111111111';
const run = {
  id,
  source: 'kis',
  status: 'partial',
  date_from: '2026-11-01',
  date_to: '2026-11-27',
  started_at: '2026-11-27T10:00:00Z',
  finished_at: null,
  attempted: 2,
  succeeded: 1,
  failedCount: 1,
  rows_written: 3,
  failure_codes: ['SECRET'],
  unexpected: 'SECRET',
};
const issue = {
  id: '9007199254740993',
  code: '005930',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-27',
  category: 'timeout',
  stage: 'fetch',
  attempts: 3,
  retryable: true,
  httpStatus: 504,
  observedAt: '2026-11-27T10:10:00Z',
  rawMessage: 'SECRET',
};
const page = {
  runId: id,
  source: 'kis',
  status: 'partial',
  diagnosticsVersion: 3,
  targetCount: 2,
  legacyUnknown: null,
  items: [issue],
  total: 2,
  nextCursor: issue.id,
};
describe('collection diagnosis response contracts', () => {
  it('projects only the history fields required by the personal screen', () => {
    const parsed = parseCollectionRuns([run]);
    expect(parsed[0].id).toBe(id);
    expect(parsed[0].failedCount).toBe(1);
    expect(JSON.stringify(parsed)).not.toContain('SECRET');
    expect(parseCollectionRuns([])).toEqual([]);
  });
  it.each([
    { source: 'fixture' },
    { id: 'bad' },
    { status: 'other' },
    { attempted: -1 },
    { date_from: '2026-02-30' },
    { started_at: 'yesterday' },
  ])('rejects invalid history %#', (patch) =>
    expect(() => parseCollectionRuns([{ ...run, ...patch }])).toThrow(),
  );
  it('rejects duplicate IDs and oversized history', () => {
    expect(() => parseCollectionRuns([run, run])).toThrow();
    expect(() =>
      parseCollectionRuns(Array.from({ length: 51 }, () => run)),
    ).toThrow();
  });
  it('preserves bigint IDs as strings and strips raw errors', () => {
    const v = parseDiagnosisPage(page, id);
    expect(v.items[0].id).toBe('9007199254740993');
    expect(v.nextCursor).toBe('9007199254740993');
    expect(v.items[0].code).toBe('005930');
    expect(JSON.stringify(v)).not.toContain('SECRET');
  });
  it.each(['01', '-1', '9223372036854775808', 'not-a-cursor'])(
    'rejects invalid cursors %s',
    (v) => expect(isIssueCursor(v)).toBe(false),
  );
  it('rejects wrong run/source, repeated IDs and cursor reversal', () => {
    for (const p of [
      { ...page, runId: '22222222-2222-4222-8222-222222222222' },
      { ...page, source: 'fixture' },
      { ...page, items: [issue, issue] },
      { ...page, nextCursor: '0' },
    ])
      expect(() => parseDiagnosisPage(p, id)).toThrow();
    expect(() => parseDiagnosisPage(page, id, issue.id)).toThrow();
  });
  it.each([
    { category: 'RAW_SECRET' },
    { attempts: 4 },
    { httpStatus: 999 },
    { code: '5930' },
    { dateTo: '2026-02-30' },
  ])('rejects malformed issue %#', (patch) =>
    expect(() =>
      parseDiagnosisPage({ ...page, items: [{ ...issue, ...patch }] }, id),
    ).toThrow(),
  );
  it('allows run-level issues without a code', () =>
    expect(
      parseDiagnosisPage({ ...page, items: [{ ...issue, code: null }] }, id)
        .items[0].code,
    ).toBeNull());
  it('keeps legacy unknown distinct from a classified empty page', () => {
    const legacy = parseDiagnosisPage(
      {
        ...page,
        diagnosticsVersion: 0,
        legacyUnknown: { category: 'unknown', failedCodes: ['005930'] },
        items: [],
        total: 0,
        nextCursor: null,
      },
      id,
    );
    expect(legacy.legacyUnknown?.failedCodes).toEqual(['005930']);
    expect(() =>
      parseDiagnosisPage({ ...page, diagnosticsVersion: 0 }, id),
    ).toThrow();
  });
  it('distinguishes missing target snapshot from an available empty one', () => {
    for (const available of [true, false])
      expect(
        parseTargetPage(
          { runId: id, available, items: [], total: 0, nextCursor: null },
          id,
        ).available,
      ).toBe(available);
  });
  it('keeps leading zeroes, alphanumeric codes and increasing target cursors', () => {
    const t = {
      runId: id,
      available: true,
      items: ['005930', '0139F0'],
      total: 3,
      nextCursor: '0139F0',
    };
    expect(parseTargetPage(t, id).items).toEqual(['005930', '0139F0']);
    expect(() =>
      parseTargetPage({ ...t, items: ['0139F0', '005930'] }, id),
    ).toThrow();
    expect(() => parseTargetPage(t, id, '0139F0')).toThrow();
    expect(() => parseTargetPage({ ...t, available: false }, id)).toThrow();
  });
});
