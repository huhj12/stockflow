import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const database = process.env.ARCHIVE_TEST_DATABASE_URL;
if (!database)
  throw new Error(
    'ARCHIVE_TEST_DATABASE_URL is required for real PostgreSQL tests',
  );
const admin = new Pool({ connectionString: database });
const schema = 'archive_test_' + randomUUID().replaceAll('-', '');
assert.match(schema, /^archive_test_[a-f0-9]{32}$/);
const url = new URL(database);
url.searchParams.set('options', '-csearch_path=' + schema);
process.env.DATABASE_URL = url.toString();
process.env.PRIVATE_API_PASSWORD = randomBytes(32).toString('hex');
const {
  ArchiveRepository,
  collectionLock,
} = require('../apps/api/dist/archive/archive.repository.js');
const { schemaV1, schemaV2 } = require('../apps/api/dist/archive/schema.js');
const {
  importMaster,
  parseMaster,
} = require('../apps/api/dist/archive/master.js');
const { collectDaily } = require('../apps/api/dist/archive/collector.js');
process.env.ENABLE_PRIVATE_ARCHIVE = '1';
const { AppModule } = require('../apps/api/dist/app.module.js');
const {
  setupPrivateSwagger,
} = require('../apps/api/dist/archive/archive-auth.js');
const { NestFactory } = require('@nestjs/core');
const repo = new ArchiveRepository();
let app;
const stocks = [
  { code: '005930', name: '삼성전자', market: 'KOSPI', sector: '반도체' },
  { code: '000660', name: 'SK하이닉스', market: 'KOSPI', sector: '반도체' },
];
let close = 110;
const bar = () => ({
  date: '2026-11-24',
  open: 100,
  high: 150,
  low: 90,
  close,
  volume: 0,
});
const provider = { source: 'fixture', daily: async () => [bar()] };
const from = '2026-11-23',
  to = '2026-11-25';
try {
  await admin.query('CREATE SCHEMA "' + schema + '"');
  assert.equal((await repo.checkSchema()).compatible, false);
  await repo.pool.query(schemaV1);
  assert.equal((await repo.checkSchema()).compatible, false);
  assert.deepEqual(
    (
      await repo.pool.query('SELECT version FROM archive_schema_versions')
    ).rows.map((r) => r.version),
    [1],
  );
  await repo.pool.query(
    "ALTER TABLE archive_stocks ADD CONSTRAINT custom_name_check CHECK(length(name)>0 AND name<>'TEST_FAIL')",
  );
  const legacy = await repo.pool.connect();
  try {
    await repo.seed(stocks, legacy);
  } finally {
    legacy.release();
  }
  await repo.migrate();
  await repo.migrate();
  assert.equal((await repo.checkSchema()).compatible, true);
  await repo.pool.query(
    'INSERT INTO archive_schema_versions(version) VALUES(3)',
  );
  assert.equal((await repo.checkSchema()).compatible, false);
  await assert.rejects(repo.migrate(), /Unsupported future archive schema/);
  assert.equal(
    (
      await repo.pool.query(
        'SELECT max(version) AS latest FROM archive_schema_versions',
      )
    ).rows[0].latest,
    3,
  );
  await repo.pool.query('DELETE FROM archive_schema_versions WHERE version=3');
  await repo.pool.query(
    'ALTER TABLE archive_stocks ALTER COLUMN master_as_of TYPE text USING master_as_of::text',
  );
  assert.equal((await repo.checkSchema()).compatible, false);
  await repo.pool.query(
    'ALTER TABLE archive_stocks ALTER COLUMN master_as_of TYPE date USING master_as_of::date',
  );
  assert.equal((await repo.checkSchema()).compatible, true);
  assert.equal(
    (await collectDaily(repo, provider, stocks, from, to)).status,
    'success',
  );
  close = 120;
  await collectDaily(repo, provider, stocks, from, to);
  assert.equal((await repo.candles('005930', from, to, 'fixture')).length, 1);
  assert.equal((await repo.latest('005930', 'fixture')).close, 120);
  assert.equal(await repo.latest('005930', 'kis'), null);
  const partial = await collectDaily(
    repo,
    {
      source: 'fixture',
      daily: async (code) => {
        if (code === '000660') throw new Error('private upstream failure');
        return [bar()];
      },
    },
    stocks,
    from,
    to,
  );
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.failed, ['000660']);
  const held = await repo.pool.connect();
  try {
    await held.query('SELECT pg_advisory_lock($1)', [collectionLock]);
    assert.equal(
      (await collectDaily(repo, provider, stocks, from, to)).status,
      'locked',
    );
  } finally {
    await held.query('SELECT pg_advisory_unlock($1)', [collectionLock]);
    held.release();
  }
  const failed = await collectDaily(
    repo,
    { source: 'fixture', daily: async () => [] },
    stocks,
    from,
    to,
  );
  assert.equal(failed.status, 'failed');
  const interrupted = randomUUID();
  await repo.pool.query(
    "INSERT INTO archive_collection_runs(id,source,status,date_from,date_to) VALUES($1,'fixture','running',$2,$3)",
    [interrupted, from, to],
  );
  await collectDaily(repo, provider, stocks, from, to);
  assert.equal(
    (
      await repo.pool.query(
        'SELECT status FROM archive_collection_runs WHERE id=$1',
        [interrupted],
      )
    ).rows[0].status,
    'interrupted',
  );
  // Invalid row forces rollback of the whole stock/window, preserving its previous close.
  const client = await repo.pool.connect();
  try {
    await assert.rejects(
      repo.writeBars(
        client,
        '005930',
        [
          { ...bar(), close: 140 },
          { ...bar(), date: '2026-11-23', low: 200 },
        ],
        'fixture',
      ),
    );
  } finally {
    client.release();
  }
  assert.equal((await repo.latest('005930', 'fixture')).close, 120);

  // V1 -> V2 is additive and repeatable; unrelated constraints and candles survive.
  assert.deepEqual(
    (
      await repo.pool.query(
        'SELECT version FROM archive_schema_versions ORDER BY version',
      )
    ).rows.map((r) => r.version),
    [1, 2],
  );
  assert.equal(
    (
      await repo.pool.query(
        "SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='archive_stocks'::regclass AND conname='custom_name_check'",
      )
    ).rows[0].n,
    1,
  );
  // Keep an original constraint that was already widened before this migration.
  await repo.pool.query(
    "ALTER TABLE archive_stocks ADD CONSTRAINT archive_stocks_code_check CHECK(code ~ '^[0-9A-Z]{6}$')",
  );
  await repo.migrate();
  assert.equal(
    (
      await repo.pool.query(
        "SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='archive_stocks'::regclass AND conname='archive_stocks_code_check'",
      )
    ).rows[0].n,
    1,
  );
  const alpha = {
    code: '0139F0',
    name: '영문 테스트',
    market: 'KOSPI',
    sector: '테스트',
  };
  const batch = parseMaster({
    source: 'kis-master',
    asOf: '2026-11-27',
    items: [alpha, { ...stocks[0], name: '갱신 테스트' }],
  });
  assert.equal((await importMaster(repo, batch)).applied, 0);
  assert.equal(await repo.stock(alpha.code), null);
  assert.equal((await importMaster(repo, batch, true)).applied, 2);
  assert.equal((await importMaster(repo, batch, true)).unchanged, 2);
  assert.equal(
    (await importMaster(repo, { ...batch, asOf: '2026-11-26' }, true)).older,
    2,
  );
  await repo.pool.query(
    "UPDATE archive_stocks SET metadata_source='kis-master' WHERE code='000660'",
  );
  assert.equal(
    (
      await importMaster(
        repo,
        { ...batch, items: [{ ...stocks[1], name: '덮어쓰면 안됨' }] },
        true,
      )
    ).protected,
    1,
  );
  assert.equal((await repo.stock('000660')).name, 'SK하이닉스');
  const invalidBatch = {
    ...batch,
    items: [
      { ...alpha, code: '0140F0' },
      { ...alpha, code: '0141F0', name: 'TEST_FAIL' },
    ],
  };
  await assert.rejects(importMaster(repo, invalidBatch, true));
  assert.equal(await repo.stock('0140F0'), null);
  await assert.rejects(
    repo.pool.query(
      "INSERT INTO archive_stocks(code,name,market,sector) VALUES('0139f0','bad','KOSPI','test')",
    ),
  );
  const alphaClient = await repo.pool.connect();
  try {
    await repo.writeBars(alphaClient, alpha.code, [bar()], 'fixture');
  } finally {
    alphaClient.release();
  }
  assert.equal((await repo.stock(alpha.code, 'fixture')).storedCandleCount, 1);
  assert.equal((await repo.stock(alpha.code, 'kis')).storedCandleCount, 0);
  assert.equal((await repo.stock('005930', 'fixture')).storedCandleCount, 1);
  await repo.pool.query(
    "INSERT INTO archive_stocks(code,name,market,sector) SELECT (800000+n)::text,'페이지 테스트 '||n,'KOSPI','테스트' FROM generate_series(0,519) n",
  );
  const seen = [];
  let cursor;
  do {
    const page = await repo.stocks('', undefined, 100, cursor, 'fixture');
    assert.equal(page.total, 523);
    seen.push(...page.items.map((s) => s.code));
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.length, 523);
  assert.equal(new Set(seen).size, 523);
  assert.deepEqual(seen, [...seen].sort());
  const endPage = await repo.stocks('', undefined, 100, '999999');
  assert.equal(endPage.total, 523);
  assert.deepEqual(endPage.items, []);
  assert.equal(endPage.nextCursor, null);
  assert.equal((await repo.stocks('0139f0')).items[0].code, '0139F0');
  assert.equal((await repo.stocks('페이지', 'KOSDAQ')).total, 0);

  // Regression: a composite constraint with the original name must never lose custom conditions.
  const custom = await repo.pool.connect();
  try {
    await custom.query('BEGIN');
    await custom.query('CREATE SCHEMA "' + schema + '_custom"');
    await custom.query('SET LOCAL search_path TO "' + schema + '_custom"');
    await custom.query(schemaV1);
    await custom.query(
      "ALTER TABLE archive_stocks DROP CONSTRAINT archive_stocks_code_check, ADD CONSTRAINT archive_stocks_code_check CHECK(code ~ '^[0-9]{6}$' AND code <> '000000')",
    );
    await custom.query(schemaV2);
    const retained = await custom.query(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='archive_stocks'::regclass AND conname='archive_stocks_code_check'",
    );
    assert.ok(retained.rows[0]?.definition.includes('000000'));
    await assert.rejects(
      custom.query(
        "INSERT INTO archive_stocks(code,name,market,sector) VALUES('000000','test','KOSPI','test')",
      ),
    );
  } finally {
    await custom.query('ROLLBACK');
    custom.release();
  }
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  setupPrivateSwagger(app);
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const headers = {
    Authorization:
      'Basic ' +
      Buffer.from('stockflow:' + process.env.PRIVATE_API_PASSWORD).toString(
        'base64',
      ),
  };
  for (const path of [
    '/api/docs',
    '/api/docs-json',
    '/api/archive/stocks',
    '/api/archive/collection-runs',
  ])
    assert.equal((await fetch(base + path)).status, 401);
  assert.equal(
    (
      await fetch(base + '/api/archive/stocks', {
        headers: { Authorization: 'Basic wrong' },
      })
    ).status,
    401,
  );
  const search = await (
    await fetch(base + '/api/archive/stocks?query=005', { headers })
  ).json();
  assert.equal(search.items[0].code, '005930');
  const candles = await (
    await fetch(
      base +
        '/api/archive/stocks/005930/candles?source=fixture&from=' +
        from +
        '&to=' +
        to,
      { headers },
    )
  ).json();
  assert.equal(candles.total, 1);
  assert.equal(candles.items[0].close, 120);
  const quote = await (
    await fetch(base + '/api/archive/stocks/005930/quote?source=fixture', {
      headers,
    })
  ).json();
  assert.equal(quote.kind, 'daily-close');
  assert.equal(quote.source, 'fixture');
  assert.equal(
    (await fetch(base + '/api/archive/stocks/005930/quote', { headers }))
      .status,
    404,
  );
  for (const path of [
    '/api/archive/stocks?market=BAD',
    '/api/archive/stocks?limit=0',
    '/api/archive/stocks?limit=101',
    '/api/archive/stocks?limit=01',
    '/api/archive/stocks?limit=5&limit=6',
    '/api/archive/stocks?after=0139f0',
    '/api/archive/stocks?source=bad',
    '/api/archive/stocks/0139f0',
    '/api/archive/stocks?query=x&query=y',
    '/api/archive/stocks/5930/quote',
    '/api/archive/stocks/005930/candles?to=2026-02-30',
    '/api/archive/stocks/005930/candles?source=bad',
  ])
    assert.equal((await fetch(base + path, { headers })).status, 400);
  assert.equal(
    (await fetch(base + '/api/archive/stocks/0139F0', { headers })).status,
    200,
  );
  assert.equal(
    (await fetch(base + '/api/archive/stocks/999999', { headers })).status,
    404,
  );
  assert.equal(
    (
      await fetch(base + '/api/archive/stocks/0139F0/quote?source=fixture', {
        headers,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await (
        await fetch(
          base +
            '/api/archive/stocks/0139F0/candles?source=fixture&from=' +
            from +
            '&to=' +
            to,
          { headers },
        )
      ).json()
    ).total,
    1,
  );
  const spec = await (await fetch(base + '/api/docs-json', { headers })).json();
  assert.ok(spec.paths['/api/archive/stocks/{code}/candles']);
  assert.equal(spec.paths['/api/stocks'], undefined);
  assert.equal(spec.components.securitySchemes.basic.type, 'http');
  assert.equal((await fetch(base + '/api/docs/', { headers })).status, 200);
  const statusPath = base + '/api/archive/collection-status';
  assert.equal((await fetch(statusPath)).status, 401);
  assert.equal(
    (await fetch(statusPath + '?source=fixture', { headers })).status,
    400,
  );
  assert.equal(
    (await fetch(statusPath + '?source=kis&source=fixture', { headers }))
      .status,
    400,
  );
  const emptyStatus = await (await fetch(statusPath, { headers })).json();
  assert.equal(emptyStatus.latestRun, null);
  assert.equal(emptyStatus.lastSuccessfulRun, null);
  assert.equal(emptyStatus.latestStoredDate, null);
  assert.equal(emptyStatus.lastCollectedAt, null);
  // More than fifty newer failed runs must not hide the older successful KIS run.
  await repo.pool
    .query(`INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,started_at,finished_at)
    SELECT gen_random_uuid(),'kis','failed','2026-11-01','2026-11-27','2026-11-20T00:00:00Z'::timestamptz + n*interval '1 minute','2026-11-20T02:00:00Z' FROM generate_series(1,55) n`);
  await repo.pool
    .query(`INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,started_at,finished_at)
    VALUES(gen_random_uuid(),'kis','success','2026-11-01','2026-11-19','2026-11-19T10:00:00Z','2026-11-19T10:01:00Z')`);
  const currentId = randomUUID();
  await repo.pool.query(
    `INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,started_at,attempted,succeeded,rows_written,failure_codes)
    VALUES($1,'kis','running','2026-11-01','2026-11-27','2026-11-27T10:00:00Z',2,1,1,ARRAY['000660'])`,
    [currentId],
  );
  // Synthetic KIS rows live only in this disposable test schema; no provider requests.
  await repo.pool
    .query(`INSERT INTO archive_daily_candles(code,exchange,trade_date,adjusted,open,high,low,close,volume,source,collected_at)
    VALUES('005930','KRX','2026-11-27',false,100,120,90,110,10,'kis','2026-11-27T10:10:00Z'),
    ('005930','KRX','2026-11-26',false,100,120,90,110,10,'kis','2026-11-28T10:10:00Z')`);
  for (const state of [
    'running',
    'success',
    'partial',
    'failed',
    'interrupted',
  ]) {
    await repo.pool.query(
      'UPDATE archive_collection_runs SET status=$2,finished_at=$3 WHERE id=$1',
      [currentId, state, state === 'running' ? null : '2026-11-27T10:11:00Z'],
    );
    const response = await fetch(statusPath, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const status = await response.json();
    assert.equal(status.source, 'kis');
    assert.equal(status.scope, 'stored-archive');
    assert.equal(status.latestRun.status, state);
    assert.equal(status.latestRun.failedCount, 1);
    assert.equal(status.latestRun.dateTo, '2026-11-27');
    assert.equal(status.latestRun.failure_codes, undefined);
    assert.equal(status.lastSuccessfulRun.status, 'success');
    assert.equal(
      status.lastSuccessfulRun.dateTo,
      state === 'success' ? '2026-11-27' : '2026-11-19',
    );
    assert.equal(status.latestStoredDate, '2026-11-27');
    assert.equal(
      Date.parse(status.lastCollectedAt),
      Date.parse('2026-11-28T10:10:00Z'),
    );
    assert.ok(Number.isFinite(Date.parse(status.checkedAt)));
  }
  assert.ok(spec.paths['/api/archive/collection-status']);
  const runs = await (
    await fetch(base + '/api/archive/collection-runs', { headers })
  ).json();
  assert.ok(runs.some((r) => r.status === 'partial'));
  assert.ok(runs.some((r) => r.status === 'interrupted'));
  console.log(
    'Archive PostgreSQL integration passed: migration, upsert, rollback, source separation, lock, partial/empty/interrupted runs, private API and OpenAPI',
  );
} finally {
  if (app) await app.close();
  await repo.onModuleDestroy();
  await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  await admin.end();
}
