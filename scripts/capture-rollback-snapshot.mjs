import { readFileSync } from 'node:fs';
const manifest = readFileSync(
  new URL('../deploy/archive/manifest.sql', import.meta.url),
  'utf8',
);
const hash = (expression) =>
  'md5(coalesce(string_agg(md5((' +
  expression +
  ")::text),'' ORDER BY md5((" +
  expression +
  ")::text)),''))";
// One repeatable, read-only transaction; no credentials or raw rows in its output.
export const rollbackSnapshotSql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '5s';
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle TO ISO, YMD;
${manifest}
SELECT json_build_object('type','rollbackMetadata',
 'schemaVersion',(SELECT max(version) FROM public.archive_schema_versions),
 'versions',(SELECT json_agg(version ORDER BY version) FROM public.archive_schema_versions),
 'diagnosticRunCount',(SELECT count(*) FROM public.archive_collection_runs t WHERE coalesce((to_jsonb(t)->>'diagnostics_version')::integer,0)<>0),
 'legacyRunsHash',(SELECT ${hash("to_jsonb(t)-'diagnostics_version'")} FROM public.archive_collection_runs t),
 'legacyVersionsRows',(SELECT count(*) FROM public.archive_schema_versions WHERE version<=2),
 'legacyVersionsHash',(SELECT ${hash('to_jsonb(t)')} FROM public.archive_schema_versions t WHERE version<=2));
ROLLBACK;
`;
export function captureRollbackSnapshot(runPsql) {
  try {
    const output = runPsql(rollbackSnapshotSql);
    if (
      typeof output !== 'string' ||
      Buffer.byteLength(output) > 4 * 1024 * 1024
    )
      throw Error();
    const rows = output
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    const metadata = rows.filter((r) => r.type === 'rollbackMetadata');
    if (metadata.length !== 1 || rows.length < 2) throw Error();
    const m = metadata[0];
    return {
      schemaVersion: m.schemaVersion,
      versions: m.versions,
      diagnosticRunCount: m.diagnosticRunCount,
      tables: rows
        .filter((r) => r.type !== 'rollbackMetadata')
        .map((t) => ({
          ...t,
          baseRows:
            t.schema === 'public' && t.table === 'archive_schema_versions'
              ? m.legacyVersionsRows
              : t.rows,
          baseHash:
            t.schema === 'public' && t.table === 'archive_schema_versions'
              ? m.legacyVersionsHash
              : t.schema === 'public' && t.table === 'archive_collection_runs'
                ? m.legacyRunsHash
                : t.hash,
        })),
    };
  } catch {
    throw Error('Rollback snapshot failed; database output withheld');
  }
}
