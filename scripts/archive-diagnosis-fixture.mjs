// Pure synthetic fixture shared by the local UI server and browser tests.
export const currentRunId = '11111111-1111-4111-8111-111111111111';
export const legacyRunId = '22222222-2222-4222-8222-222222222222';
export const diagnosisRuns = [
  {
    id: currentRunId,
    source: 'kis',
    status: 'partial',
    date_from: '2026-11-01',
    date_to: '2026-11-27',
    started_at: '2026-11-27T10:00:00Z',
    finished_at: '2026-11-27T10:10:00Z',
    attempted: 61,
    succeeded: 60,
    failedCount: 1,
    rows_written: 580,
    failure_codes: ['005930'],
    extraSecret: 'FIXTURE-DO-NOT-FORWARD',
  },
  {
    id: legacyRunId,
    source: 'kis',
    status: 'failed',
    date_from: '2026-11-01',
    date_to: '2026-11-26',
    started_at: '2026-11-26T10:00:00Z',
    finished_at: '2026-11-26T10:10:00Z',
    attempted: 1,
    succeeded: 0,
    failedCount: 1,
    rows_written: 0,
    failure_codes: ['005930'],
  },
];
const codes = [
  '000660',
  '005930',
  '0139F0',
  ...Array.from({ length: 58 }, (_, i) => String(900000 + i)),
].sort();
const issues = Array.from({ length: 61 }, (_, i) => ({
  id: (9007199254740993n + BigInt(i)).toString(),
  code: i === 0 ? null : i % 2 ? '005930' : '0139F0',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-27',
  category: i % 2 ? 'timeout' : 'empty_result',
  stage: 'fetch',
  attempts: 3,
  retryable: i % 2 === 1,
  httpStatus: i % 2 ? 504 : null,
  observedAt: '2026-11-27T10:10:00Z',
  extraSecret: 'FIXTURE-DO-NOT-FORWARD',
}));
export function diagnosisFixture(id, kind, after = '', limit = 50) {
  if (id === legacyRunId)
    return kind === 'targets'
      ? { runId: id, available: false, items: [], total: 0, nextCursor: null }
      : {
          runId: id,
          source: 'kis',
          status: 'failed',
          diagnosticsVersion: 0,
          targetCount: 0,
          legacyUnknown: { category: 'unknown', failedCodes: ['005930'] },
          items: [],
          total: 0,
          nextCursor: null,
        };
  if (id !== currentRunId) return null;
  const items = (
    kind === 'targets'
      ? codes.filter((c) => c > after)
      : issues.filter((i) => BigInt(i.id) > BigInt(after || '0'))
  ).slice(0, limit);
  const more =
    kind === 'targets'
      ? codes.some((c) => c > (items.at(-1) ?? '~'))
      : items.length > 0 &&
        issues.some((i) => BigInt(i.id) > BigInt(items.at(-1).id));
  return kind === 'targets'
    ? {
        runId: id,
        available: true,
        items,
        total: codes.length,
        nextCursor: more ? items.at(-1) : null,
      }
    : {
        runId: id,
        source: 'kis',
        status: 'partial',
        diagnosticsVersion: 3,
        targetCount: codes.length,
        legacyUnknown: null,
        items,
        total: issues.length,
        nextCursor: more ? items.at(-1).id : null,
      };
}
