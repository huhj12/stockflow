// Data evidence only: this does not freeze writers, authorize deployment, or restore a DB.
const baseTables = [
  'archive_schema_versions',
  'archive_stocks',
  'archive_daily_candles',
  'archive_collection_runs',
];
const addedTables = [
  'archive_collection_targets',
  'archive_collection_issues',
  'archive_recovery_claims',
];
const key = (t) => JSON.stringify([t.schema, t.table]);
const nameValid = (v) =>
  typeof v === 'string' &&
  v.length > 0 &&
  Buffer.byteLength(v) <= 63 &&
  !/[\x00-\x1f\x7f]/.test(v);
const countValid = (v) => Number.isSafeInteger(v) && v >= 0;
const hashValid = (v) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
function valid(s, version) {
  if (
    !s ||
    s.schemaVersion !== version ||
    !Array.isArray(s.versions) ||
    JSON.stringify(s.versions) !==
      JSON.stringify(version === 2 ? [1, 2] : [1, 2, 3, 4]) ||
    !countValid(s.diagnosticRunCount) ||
    !Array.isArray(s.tables) ||
    s.tables.length > 10000
  )
    return false;
  const names = new Set();
  for (const t of s.tables) {
    if (
      !t ||
      !nameValid(t.schema) ||
      !nameValid(t.table) ||
      !countValid(t.rows) ||
      !countValid(t.baseRows) ||
      !hashValid(t.hash) ||
      !hashValid(t.baseHash) ||
      names.has(key(t))
    )
      return false;
    names.add(key(t));
    if (
      !(
        t.schema === 'public' &&
        ['archive_schema_versions', 'archive_collection_runs'].includes(t.table)
      ) &&
      (t.baseRows !== t.rows || t.baseHash !== t.hash)
    )
      return false;
  }
  const versions = s.tables.find(
    (t) => t.schema === 'public' && t.table === 'archive_schema_versions',
  );
  const runs = s.tables.find(
    (t) => t.schema === 'public' && t.table === 'archive_collection_runs',
  );
  if (
    !versions ||
    versions.rows !== version ||
    versions.baseRows !== 2 ||
    !runs ||
    runs.baseRows !== runs.rows ||
    s.diagnosticRunCount > runs.rows
  )
    return false;
  return [...baseTables, ...(version === 4 ? addedTables : [])].every((table) =>
    names.has(key({ schema: 'public', table })),
  );
}
function equal(a, b, projected = false) {
  if (a.length !== b.length) return false;
  const lookup = new Map(b.map((t) => [key(t), t]));
  return a.every((t) => {
    const other = lookup.get(key(t));
    return (
      other &&
      (projected
        ? t.baseRows === other.baseRows && t.baseHash === other.baseHash
        : t.rows === other.rows && t.hash === other.hash)
    );
  });
}
export function assessRollbackData(evidence) {
  const { backup, restored, baseline, current } = evidence ?? {};
  const blocked = (reason) => ({
    decision: 'blocked',
    reason,
    authorizesCutover: false,
  });
  if (
    !valid(backup, 2) ||
    !valid(restored, 2) ||
    !valid(baseline, 4) ||
    !valid(current, 4)
  )
    return blocked('invalid-evidence');
  if (
    !equal(backup.tables, restored.tables) ||
    !equal(backup.tables, restored.tables, true) ||
    restored.diagnosticRunCount !== 0 ||
    backup.diagnosticRunCount !== 0
  )
    return blocked('restore-mismatch');
  // Only the reviewed v2→v4 additions may differ from the original backup.
  const added = baseline.tables.filter(
    (t) => t.schema === 'public' && addedTables.includes(t.table),
  );
  const common = baseline.tables.filter((t) => !added.includes(t));
  if (
    baseline.diagnosticRunCount !== 0 ||
    added.some((t) => t.rows !== 0) ||
    !equal(backup.tables, common, true)
  )
    return blocked('migration-baseline-mismatch');
  if (
    current.diagnosticRunCount !== baseline.diagnosticRunCount ||
    !equal(baseline.tables, current.tables) ||
    !equal(baseline.tables, current.tables, true)
  )
    return blocked('post-backup-change');
  return {
    decision: 'data-matches-write-frozen-window',
    reason: null,
    authorizesCutover: false,
  };
}
