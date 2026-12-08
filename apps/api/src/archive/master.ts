import { isArchiveStockCode, type Stock } from '@stockflow/shared';
import type { ArchiveRepository } from './archive.repository';
import { validDate } from './config';
export type MasterBatch = {
  source: 'kis-master' | 'manual-master';
  asOf: string;
  items: Stock[];
};
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function parseMaster(value: unknown, now = new Date()): MasterBatch {
  if (
    !object(value) ||
    !['kis-master', 'manual-master'].includes(String(value.source)) ||
    !validDate(value.asOf) ||
    value.asOf >
      new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10) ||
    !Array.isArray(value.items) ||
    value.items.length === 0 ||
    value.items.length > 20000
  )
    throw new Error('Invalid master batch');
  const seen = new Set<string>();
  const items = value.items.map((row) => {
    if (
      !object(row) ||
      !isArchiveStockCode(row.code) ||
      seen.has(row.code) ||
      !['KOSPI', 'KOSDAQ'].includes(String(row.market)) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 100 ||
      typeof row.sector !== 'string' ||
      !row.sector.trim() ||
      row.sector.length > 100
    )
      throw new Error('Invalid master stock');
    seen.add(row.code);
    return {
      code: row.code,
      name: row.name.trim(),
      market: row.market as Stock['market'],
      sector: row.sector.trim(),
    };
  });
  return {
    source: value.source as MasterBatch['source'],
    asOf: value.asOf,
    items,
  };
}
export async function importMaster(
  repo: ArchiveRepository,
  batch: MasterBatch,
  apply = false,
) {
  const client = await repo.pool.connect();
  const result = {
    dryRun: !apply,
    total: batch.items.length,
    insert: 0,
    update: 0,
    unchanged: 0,
    protected: 0,
    older: 0,
    applied: 0,
  };
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    await client.query('SELECT pg_advisory_xact_lock(1515002)');
    const existing = await client.query(
      'SELECT code,name,market,sector,metadata_source,master_as_of::text AS as_of FROM archive_stocks WHERE code=ANY($1::text[])',
      [batch.items.map((s) => s.code)],
    );
    const byCode = new Map(existing.rows.map((row) => [row.code, row]));
    for (const item of batch.items) {
      const old = byCode.get(item.code);
      if (
        old &&
        old.as_of === null &&
        old.metadata_source !== 'curated-day3-catalog'
      ) {
        result.protected++;
        continue;
      }
      if (old?.as_of && old.as_of > batch.asOf) {
        result.older++;
        continue;
      }
      if (
        old &&
        old.name === item.name &&
        old.market === item.market &&
        old.sector === item.sector &&
        old.metadata_source === batch.source &&
        old.as_of === batch.asOf
      ) {
        result.unchanged++;
        continue;
      }
      if (old) result.update++;
      else result.insert++;
      if (apply) {
        const changed = await client.query(
          `INSERT INTO archive_stocks(code,name,market,sector,metadata_source,master_as_of) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,market=EXCLUDED.market,sector=EXCLUDED.sector,metadata_source=EXCLUDED.metadata_source,master_as_of=EXCLUDED.master_as_of,updated_at=now()
   WHERE (archive_stocks.master_as_of IS NOT NULL AND archive_stocks.master_as_of<=EXCLUDED.master_as_of) OR (archive_stocks.master_as_of IS NULL AND archive_stocks.metadata_source='curated-day3-catalog')`,
          [
            item.code,
            item.name,
            item.market,
            item.sector,
            batch.source,
            batch.asOf,
          ],
        );
        result.applied += changed.rowCount ?? 0;
      }
    }
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
