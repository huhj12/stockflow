import { describe, expect, it } from 'vitest';
import { assessRollbackData } from './rollback-data-policy.mjs';
import { captureRollbackSnapshot } from './capture-rollback-snapshot.mjs';
const h = 'a'.repeat(32),
  changed = 'b'.repeat(32);
const added = [
  'archive_collection_targets',
  'archive_collection_issues',
  'archive_recovery_claims',
];
function evidence() {
  const table = (name, rows = 1) => ({
    schema: 'public',
    table: name,
    rows,
    baseRows: rows,
    hash: h,
    baseHash: h,
  });
  const backup = {
    schemaVersion: 2,
    versions: [1, 2],
    diagnosticRunCount: 0,
    tables: [
      'archive_schema_versions',
      'archive_stocks',
      'archive_daily_candles',
      'archive_collection_runs',
      'user_extension',
    ].map((t) => table(t, t === 'archive_schema_versions' ? 2 : 1)),
  };
  const baseline = structuredClone(backup);
  baseline.schemaVersion = 4;
  baseline.versions = [1, 2, 3, 4];
  baseline.tables.find((t) => t.table === 'archive_schema_versions').hash =
    changed;
  baseline.tables.find((t) => t.table === 'archive_schema_versions').rows = 4;
  baseline.tables.find((t) => t.table === 'archive_collection_runs').hash =
    changed;
  baseline.tables.push(...added.map((t) => table(t, 0)));
  return {
    backup,
    restored: structuredClone(backup),
    baseline,
    current: structuredClone(baseline),
  };
}
const row = (s, name) => s.tables.find((t) => t.table === name);
function change(s, name) {
  row(s, name).hash = 'c'.repeat(32);
  row(s, name).baseHash = 'c'.repeat(32);
}
describe('restored v2 rollback data policy', () => {
  it('accepts only the known write-free migration and never authorizes cutover', () => {
    const e = evidence(),
      original = structuredClone(e);
    expect(assessRollbackData(e)).toEqual({
      decision: 'data-matches-write-frozen-window',
      reason: null,
      authorizesCutover: false,
    });
    expect(e).toEqual(original);
  });
  it.each([undefined, null, {}, { backup: {} }])(
    'blocks incomplete evidence %#',
    (value) =>
      expect(assessRollbackData(value).reason).toBe('invalid-evidence'),
  );
  it('rejects future and skipped schema versions', () => {
    const e = evidence();
    e.current.versions = [1, 2, 4, 5];
    expect(assessRollbackData(e).decision).toBe('blocked');
  });
  it('rejects duplicate table evidence', () => {
    const e = evidence();
    e.current.tables.push(e.current.tables[0]);
    expect(assessRollbackData(e).reason).toBe('invalid-evidence');
  });
  it('rejects missing tables and invalid counts or digests', () => {
    for (const update of [
      (e) => e.current.tables.splice(0, 1),
      (e) => (e.current.tables[0].rows = -1),
      (e) => (e.current.tables[0].hash = 'not-a-hash'),
    ]) {
      const e = evidence();
      update(e);
      expect(assessRollbackData(e).decision).toBe('blocked');
    }
  });
  it('requires the restored clone to match the original backup', () => {
    const e = evidence();
    change(e.restored, 'archive_daily_candles');
    expect(assessRollbackData(e).reason).toBe('restore-mismatch');
  });
  it('rejects changes already present at the migration baseline', () => {
    const e = evidence();
    change(e.baseline, 'archive_daily_candles');
    e.current = structuredClone(e.baseline);
    expect(assessRollbackData(e).reason).toBe('migration-baseline-mismatch');
  });
  it('rejects a nonempty claim table at baseline even when current matches', () => {
    const e = evidence();
    row(e.baseline, 'archive_recovery_claims').rows = 1;
    row(e.baseline, 'archive_recovery_claims').baseRows = 1;
    e.current = structuredClone(e.baseline);
    expect(assessRollbackData(e).reason).toBe('migration-baseline-mismatch');
  });
  it('rejects a diagnostic version change in the migration baseline', () => {
    const e = evidence();
    e.baseline.diagnosticRunCount = 1;
    expect(assessRollbackData(e).reason).toBe('migration-baseline-mismatch');
  });
  it.each([
    'archive_daily_candles',
    'archive_stocks',
    'archive_collection_runs',
    'user_extension',
    ...added,
  ])('blocks changes to %s', (name) => {
    const e = evidence();
    change(e.current, name);
    expect(assessRollbackData(e).reason).toBe('post-backup-change');
  });
  it('blocks a post-backup table, deleted table, or removed data', () => {
    for (const update of [
      (e) =>
        e.current.tables.push({
          ...e.current.tables[0],
          table: 'new_user_table',
        }),
      (e) => e.current.tables.pop(),
      (e) => (e.current.tables[2].rows = 0),
    ]) {
      const e = evidence();
      update(e);
      expect(assessRollbackData(e).decision).toBe('blocked');
    }
  });
  it('does not depend on manifest ordering', () => {
    const e = evidence();
    e.current.tables.reverse();
    expect(assessRollbackData(e).decision).toBe(
      'data-matches-write-frozen-window',
    );
  });
});
describe('read-only snapshot adapter', () => {
  it('uses a bounded repeatable read transaction and the existing full manifest', () => {
    let sql;
    expect(() =>
      captureRollbackSnapshot((v) => {
        sql = v;
        return 'malformed-response';
      }),
    ).toThrow('database output withheld');
    expect(sql).toContain('REPEATABLE READ READ ONLY');
    expect(sql).toContain('statement_timeout');
    expect(sql).toContain('information_schema.tables');
    expect(sql.trim().endsWith('ROLLBACK;')).toBe(true);
  });
  it('does not expose raw database errors', () => {
    expect(() =>
      captureRollbackSnapshot(() => {
        throw Error('secret database connection');
      }),
    ).toThrow(/^Rollback snapshot failed; database output withheld$/);
  });
});
