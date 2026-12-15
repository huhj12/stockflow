import type {
  ArchiveCollectionStatus,
  ArchiveCollectionRunRecord,
  ArchiveTargetPage,
} from '@stockflow/shared';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import type { Stock, ArchiveStockPage } from '@stockflow/shared';
import { archiveDatabaseUrl } from './config';
import { schemaV1, schemaV2, schemaV3, schemaV4 } from './schema';
import type { DailyBar } from './kis-client';
export const collectionLock = 1515001;
@Injectable()
export class ArchiveRepository implements OnModuleDestroy {
  readonly pool: Pool;
  constructor() {
    this.pool = new Pool({
      connectionString: archiveDatabaseUrl(),
      max: 4,
      connectionTimeoutMillis: 5000,
      statement_timeout: 15000,
      query_timeout: 16000,
    });
    this.pool.on('error', () =>
      console.error('Archive database connection lost'),
    );
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
  async checkSchema() {
    const client = await this.pool.connect();
    try {
      // A preflight must never migrate or repair data, even when pointed at an old database.
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows } = await client.query(
        `SELECT to_regclass('archive_schema_versions') IS NOT NULL AS "versionsPresent",
          (to_regclass('archive_stocks') IS NOT NULL AND to_regclass('archive_daily_candles') IS NOT NULL AND to_regclass('archive_collection_runs') IS NOT NULL) AS "archiveTablesPresent",
          EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('archive_stocks') AND attname='master_as_of' AND atttypid='date'::regtype AND NOT attisdropped) AS "masterDateColumn",
          (to_regclass('archive_collection_targets') IS NOT NULL AND to_regclass('archive_collection_issues') IS NOT NULL AND to_regclass('archive_recovery_claims') IS NOT NULL) AS "diagnosticsTablesPresent",
          EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('archive_collection_runs') AND attname='diagnostics_version' AND atttypid='integer'::regtype AND NOT attisdropped) AS "diagnosticsColumn"`,
      );
      const version = rows[0].versionsPresent
        ? (
            await client.query(
              'SELECT coalesce(bool_or(version=4),false) AS applied, max(version) AS latest FROM archive_schema_versions',
            )
          ).rows[0]
        : { applied: false, latest: null };
      const versionApplied = version.applied as boolean;
      const latestVersion = version.latest as number | null;
      await client.query('COMMIT');
      return {
        compatible:
          versionApplied &&
          latestVersion === 4 &&
          rows[0].archiveTablesPresent &&
          rows[0].masterDateColumn &&
          rows[0].diagnosticsTablesPresent &&
          rows[0].diagnosticsColumn,
        requiredVersion: 4,
        latestVersion,
        versionApplied,
        archiveTablesPresent: rows[0].archiveTablesPresent as boolean,
        masterDateColumn: rows[0].masterDateColumn as boolean,
        diagnosticsTablesPresent: rows[0].diagnosticsTablesPresent as boolean,
        diagnosticsColumn: rows[0].diagnosticsColumn as boolean,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async migrate(stocks: readonly Stock[] = []) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(1515000)');
      const versions = await client.query(
        "SELECT to_regclass('archive_schema_versions') IS NOT NULL AS present",
      );
      if (
        versions.rows[0].present &&
        (
          await client.query(
            'SELECT max(version) AS latest FROM archive_schema_versions',
          )
        ).rows[0].latest > 4
      )
        throw new Error('Unsupported future archive schema');
      await client.query(schemaV1);
      await client.query(schemaV2);
      await client.query(schemaV3);
      await client.query(schemaV4);
      // Schema and curated seed must commit together: a failed seed cannot leave half a release applied.
      await this.seed(stocks, client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async seed(stocks: readonly Stock[], client: PoolClient) {
    for (const s of stocks)
      await client.query(
        'INSERT INTO archive_stocks(code,name,market,sector) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO NOTHING',
        [s.code, s.name, s.market, s.sector],
      );
  }
  async writeBars(
    client: PoolClient,
    code: string,
    bars: DailyBar[],
    source: 'kis' | 'fixture',
  ) {
    // A stock/window commits atomically; a failed row cannot leave half its window saved.
    await client.query('BEGIN');
    try {
      for (const b of bars)
        await client.query(
          `INSERT INTO archive_daily_candles(code,exchange,trade_date,adjusted,open,high,low,close,volume,source)
    VALUES($1,'KRX',$2,false,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(code,exchange,trade_date,adjusted,source) DO UPDATE SET
    open=EXCLUDED.open, high=EXCLUDED.high, low=EXCLUDED.low, close=EXCLUDED.close, volume=EXCLUDED.volume,collected_at=now()`,
          [code, b.date, b.open, b.high, b.low, b.close, b.volume, source],
        );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  async catalogStocks(codes: string[]): Promise<Stock[]> {
    return (
      await this.pool.query(
        'SELECT code,name,market,sector FROM archive_stocks WHERE code=ANY($1::text[]) ORDER BY code',
        [codes],
      )
    ).rows;
  }
  async stocks(
    query: string,
    market?: string,
    limit = 50,
    after?: string,
    source: 'kis' | 'fixture' = 'kis',
    exactCode?: string,
  ): Promise<ArchiveStockPage> {
    // One statement provides a consistent total and page, including an empty final page.
    const result = await this.pool.query(
      `WITH filtered AS MATERIALIZED (
      SELECT code,name,market,sector,metadata_source AS "metadataSource",updated_at AS "metadataUpdatedAt",master_as_of::text AS "masterAsOf"
      FROM archive_stocks WHERE (strpos(lower(name),lower($1))>0 OR strpos(lower(code),lower($1))>0) AND ($2::text IS NULL OR market=$2) AND ($6::text IS NULL OR code=$6)
    ), page AS (SELECT * FROM filtered WHERE ($4::text IS NULL OR code COLLATE "C">$4 COLLATE "C") ORDER BY code COLLATE "C" LIMIT $3)
    SELECT (SELECT count(*)::integer FROM filtered) AS total,
      coalesce((SELECT jsonb_agg(row_data ORDER BY code COLLATE "C") FROM (
        SELECT p.*,coverage.* FROM page p CROSS JOIN LATERAL (
          SELECT count(*)::integer AS "storedCandleCount",min(trade_date)::text AS "firstTradeDate",max(trade_date)::text AS "lastTradeDate"
          FROM archive_daily_candles WHERE code=p.code AND source=$5 AND exchange='KRX' AND adjusted=false
        )coverage
      )row_data),'[]'::jsonb) AS items`,
      [
        query,
        market ?? null,
        limit + 1,
        after ?? null,
        source,
        exactCode ?? null,
      ],
    );
    const rows = result.rows[0].items as ArchiveStockPage['items'];
    const more = rows.length > limit;
    const items = rows.slice(0, limit);
    return {
      items,
      total: result.rows[0].total,
      limit,
      nextCursor: more ? items.at(-1)!.code : null,
      scope: 'stored-catalog',
      source,
    };
  }
  async stock(code: string, source: 'kis' | 'fixture' = 'kis') {
    return (
      (await this.stocks('', undefined, 1, undefined, source, code)).items[0] ??
      null
    );
  }
  async candles(
    code: string,
    from: string,
    to: string,
    source: 'kis' | 'fixture',
  ) {
    const result = await this.pool.query(
      `SELECT trade_date::text AS date,open::text,high::text,low::text,close::text,volume::text,collected_at AS "collectedAt"
   FROM archive_daily_candles WHERE code=$1 AND exchange='KRX' AND adjusted=false AND trade_date BETWEEN $2::date AND $3::date AND source=$4 ORDER BY trade_date`,
      [code, from, to, source],
    );
    return result.rows.map((row) => ({
      ...row,
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: Number(row.volume),
    }));
  }
  async latest(code: string, source: 'kis' | 'fixture') {
    const result = await this.pool.query(
      `SELECT trade_date::text AS date, close::text AS close,volume::text,collected_at AS "collectedAt" FROM archive_daily_candles
   WHERE code=$1 AND source=$2 AND exchange='KRX' AND adjusted=false ORDER BY trade_date DESC LIMIT 1`,
      [code, source],
    );
    const row = result.rows[0];
    return row
      ? { ...row, close: Number(row.close), volume: Number(row.volume) }
      : null;
  }
  async collectionStatus(): Promise<ArchiveCollectionStatus> {
    const run = `jsonb_build_object(
      'status',status,'dateFrom',date_from::text,'dateTo',date_to::text,
      'startedAt',started_at,'finishedAt',finished_at,
      'attempted',attempted,'succeeded',succeeded,'rowsWritten',rows_written,
      'failedCount',cardinality(failure_codes))`;
    // One SQL snapshot keeps run status and stored coverage consistent; never include fixture rows.
    const result = await this.pool.query<ArchiveCollectionStatus>(`
      SELECT 'kis' AS source, 'KRX' AS exchange, false AS adjusted,
        'stored-archive' AS scope, to_jsonb(CURRENT_TIMESTAMP) AS "checkedAt",
        (SELECT ${run} FROM archive_collection_runs WHERE source='kis'
          ORDER BY started_at DESC,id DESC LIMIT 1) AS "latestRun",
        (SELECT ${run} FROM archive_collection_runs WHERE source='kis' AND status='success'
          ORDER BY started_at DESC,id DESC LIMIT 1) AS "lastSuccessfulRun",
        max(trade_date)::text AS "latestStoredDate",to_jsonb(max(collected_at)) AS "lastCollectedAt"
      FROM archive_daily_candles WHERE source='kis' AND exchange='KRX' AND adjusted=false
    `);
    return result.rows[0];
  }
  async diagnosis(
    runId: string,
    limit = 50,
    after = '0',
    source: 'kis' | 'fixture' = 'kis',
  ) {
    const { rows } = await this.pool.query(
      `
      WITH selected AS (SELECT * FROM archive_collection_runs WHERE id=$1 AND source=$4),
      page AS (SELECT i.id::text AS id,i.code,i.date_from::text AS "dateFrom",i.date_to::text AS "dateTo",i.category,i.stage,i.attempts,i.retryable,i.http_status AS "httpStatus",i.observed_at AS "observedAt"
        FROM archive_collection_issues i JOIN selected r ON r.id=i.run_id WHERE i.id>$3::bigint ORDER BY i.id LIMIT $2)
      SELECT r.id AS "runId",r.source,r.status,r.diagnostics_version AS "diagnosticsVersion",
        (SELECT count(*)::int FROM archive_collection_targets WHERE run_id=r.id) AS "targetCount",
        CASE WHEN r.diagnostics_version=0 THEN jsonb_build_object('category','unknown','failedCodes',(SELECT coalesce(jsonb_agg(c),'[]'::jsonb) FROM unnest(r.failure_codes) c WHERE c ~ '^[0-9A-Z]{6}$')) ELSE NULL END AS "legacyUnknown",
        (SELECT coalesce(jsonb_agg(p ORDER BY p.id::bigint),'[]'::jsonb) FROM page p) AS items,
        (SELECT count(*)::int FROM archive_collection_issues WHERE run_id=r.id) AS total,
        CASE WHEN EXISTS(SELECT 1 FROM archive_collection_issues WHERE run_id=r.id AND id>(SELECT max(id::bigint) FROM page)) THEN (SELECT max(id::bigint)::text FROM page) ELSE NULL END AS "nextCursor"
      FROM selected r`,
      [runId, limit, after, source],
    );
    return rows[0] as
      import('@stockflow/shared').ArchiveDiagnosisPage | undefined;
  }
  async targets(
    runId: string,
    limit = 50,
    after = '',
    source: 'kis' | 'fixture' = 'kis',
  ): Promise<ArchiveTargetPage | undefined> {
    const { rows } = await this.pool.query(
      `
      WITH selected AS (SELECT id,diagnostics_version FROM archive_collection_runs WHERE id=$1 AND source=$4),
      page AS (SELECT t.code FROM archive_collection_targets t JOIN selected r ON r.id=t.run_id WHERE t.code>$3 COLLATE "C" ORDER BY t.code COLLATE "C" LIMIT $2)
      SELECT r.id AS "runId",r.diagnostics_version=3 AS available,
        (SELECT coalesce(jsonb_agg(p.code ORDER BY p.code COLLATE "C"),'[]'::jsonb) FROM page p) AS items,
        (SELECT count(*)::int FROM archive_collection_targets WHERE run_id=r.id) AS total,
        CASE WHEN EXISTS(SELECT 1 FROM archive_collection_targets WHERE run_id=r.id AND code COLLATE "C">(SELECT max(code COLLATE "C") FROM page)) THEN (SELECT max(code COLLATE "C") FROM page) ELSE NULL END AS "nextCursor"
      FROM selected r`,
      [runId, limit, after, source],
    );
    return rows[0];
  }
  async runs(
    source?: 'kis' | 'fixture',
  ): Promise<ArchiveCollectionRunRecord[]> {
    const { rows } = await this.pool.query<
      Omit<ArchiveCollectionRunRecord, 'started_at' | 'finished_at'> & {
        started_at: Date;
        finished_at: Date | null;
        failure_codes: string[];
      }
    >(
      'SELECT id,source,status,date_from::text,date_to::text,started_at,finished_at,attempted,succeeded,rows_written,failure_codes,cardinality(failure_codes)::int AS "failedCount" FROM archive_collection_runs WHERE ($1::text IS NULL OR source=$1) ORDER BY started_at DESC,id DESC LIMIT 50',
      [source ?? null],
    );
    return rows.map(({ started_at, finished_at, ...run }) => ({
      ...run,
      started_at: started_at.toISOString(),
      finished_at: finished_at?.toISOString() ?? null,
    }));
  }
}
