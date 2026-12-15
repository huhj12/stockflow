// Local/test-only full-stack release rehearsal. No operational database or KIS requests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { verifyPrivateDeployment } from './smoke-private-deployment.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
// Remove only this command's previous report: a failed rerun must never leave a stale PASS.
await rm(
  new URL('../test-results/archive-release-result.json', import.meta.url),
  { force: true },
);
const database = process.env.ARCHIVE_TEST_DATABASE_URL;
assert.ok(
  database,
  'ARCHIVE_TEST_DATABASE_URL must name a disposable local test database',
);
let databaseUrl;
try {
  databaseUrl = new URL(database);
} catch {
  throw new Error('Invalid local test database URL');
}
assert.ok(['postgres:', 'postgresql:'].includes(databaseUrl.protocol));
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(databaseUrl.hostname),
  'Only a loopback test database is allowed',
);
assert.ok(
  /^\/[a-z0-9_]+_test$/.test(decodeURIComponent(databaseUrl.pathname)),
  'Database name must end in _test',
);
assert.ok(
  !databaseUrl.search,
  'Do not supply database connection options; the rehearsal isolates its own schema',
);
const schema = 'archive_release_' + randomUUID().replaceAll('-', '');
assert.match(schema, /^archive_release_[a-f0-9]{32}$/);
const scopedUrl = new URL(database);
scopedUrl.searchParams.set('options', '-csearch_path=' + schema);
const password = randomBytes(32).toString('hex');
process.env.DATABASE_URL = scopedUrl.toString();
process.env.PRIVATE_API_PASSWORD = password;
process.env.ENABLE_PRIVATE_ARCHIVE = '1';
process.env.KIS_APP_KEY = '';
process.env.KIS_APP_SECRET = '';
const require = createRequire(import.meta.url);
const { Pool } = require('pg');
const {
  ArchiveRepository,
} = require('../apps/api/dist/archive/archive.repository.js');
const { schemaV1 } = require('../apps/api/dist/archive/schema.js');
const { mockStocks } = require('../apps/api/dist/stocks/stocks.mock.js');
const admin = new Pool({
  connectionString: database,
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});
const repo = new ArchiveRepository();
let api,
  evidence,
  browser,
  web,
  created = false,
  logs = '';
const failedChildren = new Set();
const apiPort = 3372,
  webPort = 3371,
  origin = 'http://127.0.0.1:' + webPort;
async function ensureFree(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
function cli(command) {
  const result = spawnSync(
    process.execPath,
    ['apps/api/dist/archive/cli.js', command],
    { cwd: root, env: process.env, encoding: 'utf8', timeout: 30000 },
  );
  assert.ifError(result.error);
  return result;
}
function start(args, env) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.on('error', () => failedChildren.add(child));
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      logs = (logs + data).slice(-8000);
    });
  return child;
}
async function ready(child, url) {
  for (let i = 0; i < 120; i++) {
    if (
      failedChildren.has(child) ||
      child.exitCode !== null ||
      child.signalCode !== null
    )
      throw Error('Release test server exited');
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw Error('Release test server startup timeout');
}
async function stop(child) {
  if (
    !child ||
    child.exitCode !== null ||
    child.signalCode !== null ||
    failedChildren.has(child)
  )
    return;
  const stopped = once(child, 'exit');
  child.kill();
  await stopped;
}
async function startApi() {
  api = start(['apps/api/dist/main.js'], {
    PORT: String(apiPort),
    API_HOST: '127.0.0.1',
    WEB_ORIGIN: origin,
  });
  const apiOrigin = 'http://127.0.0.1:' + apiPort;
  await ready(api, apiOrigin + '/api/health');
  return apiOrigin;
}
async function fingerprint() {
  return (
    await repo.pool.query(`SELECT
 (SELECT md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY code),'')) FROM archive_stocks s) AS stocks,
 (SELECT md5(coalesce(string_agg(row_to_json(c)::text,',' ORDER BY code,trade_date,source),'')) FROM archive_daily_candles c) AS candles`)
  ).rows[0];
}
try {
  await ensureFree(webPort);
  await ensureFree(apiPort);
  await admin.query('CREATE SCHEMA "' + schema + '"');
  created = true;
  await repo.pool.query(schemaV1);
  const client = await repo.pool.connect();
  try {
    await repo.seed(
      mockStocks.filter((s) => s.code === '005930'),
      client,
    );
    await repo.writeBars(
      client,
      '005930',
      [
        {
          date: '2026-11-27',
          open: 100,
          high: 120,
          low: 90,
          close: 102,
          volume: 100,
        },
      ],
      'kis',
    );
  } finally {
    client.release();
  }
  const legacy = await fingerprint();
  const oldCheck = cli('check');
  assert.equal(oldCheck.status, 1);
  assert.equal(JSON.parse(oldCheck.stdout).compatible, false);
  assert.deepEqual(await fingerprint(), legacy);
  assert.deepEqual(
    (
      await repo.pool.query('SELECT version FROM archive_schema_versions')
    ).rows.map((r) => r.version),
    [1],
  );
  // A curated seed constraint failure must also roll back schema changes and earlier seed rows.
  await repo.pool.query(
    "ALTER TABLE archive_stocks ADD CONSTRAINT release_seed_guard CHECK(code <> '000660')",
  );
  assert.equal(cli('migrate').status, 1);
  assert.equal((await repo.checkSchema()).diagnosticsTablesPresent, false);
  assert.equal((await repo.checkSchema()).diagnosticsColumn, false);
  assert.equal(
    (await repo.checkSchema()).compatible,
    false,
    'A failed seed must not leave the v4 schema committed',
  );
  assert.deepEqual(
    await fingerprint(),
    legacy,
    'A failed migration must preserve all legacy rows',
  );
  await repo.pool.query(
    'ALTER TABLE archive_stocks DROP CONSTRAINT release_seed_guard',
  );
  const migration = cli('migrate');
  assert.equal(migration.status, 0, 'Explicit test migration failed');
  assert.equal((await repo.latest('005930', 'kis')).close, 102);
  const checked = cli('check');
  assert.equal(checked.status, 0);
  assert.equal(JSON.parse(checked.stdout).compatible, true);
  assert.equal(cli('migrate').status, 0);
  assert.equal(cli('check').status, 0);
  const alpha = {
    code: '0139F0',
    name: '릴리스 합성 테스트',
    market: 'KOSPI',
    sector: '테스트 전용',
  };
  const writer = await repo.pool.connect();
  try {
    await repo.seed([alpha], writer);
    await repo.writeBars(
      writer,
      alpha.code,
      Array.from({ length: 3 }, (_, i) => ({
        date: '2026-11-' + (25 + i),
        open: 100,
        high: 120,
        low: 90,
        close: 100 + i,
        volume: 100 + i,
      })),
      'kis',
    );
  } finally {
    writer.release();
  }
  const diagnosticRun = '33333333-3333-4333-8333-333333333333';
  await repo.pool.query(
    "INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,finished_at,attempted,failure_codes,diagnostics_version) VALUES($1,'kis','failed','2026-11-01','2026-11-27',now(),1,ARRAY['0139F0'],3)",
    [diagnosticRun],
  );
  await repo.pool.query(
    "INSERT INTO archive_collection_targets(run_id,code) VALUES($1,'0139F0')",
    [diagnosticRun],
  );
  await repo.pool.query(
    "INSERT INTO archive_collection_issues(run_id,code,date_from,date_to,category,stage,attempts,retryable,http_status) VALUES($1,'0139F0','2026-11-01','2026-11-27','timeout','fetch',3,true,504)",
    [diagnosticRun],
  );
  const diagnosisFingerprint = async () =>
    (
      await repo.pool.query(
        "SELECT (SELECT md5(string_agg(row_to_json(r)::text,',' ORDER BY id)) FROM archive_collection_runs r) AS runs,(SELECT md5(string_agg(row_to_json(t)::text,',' ORDER BY run_id,code)) FROM archive_collection_targets t) AS targets,(SELECT md5(string_agg(row_to_json(i)::text,',' ORDER BY id)) FROM archive_collection_issues i) AS issues",
      )
    ).rows[0];
  const diagnosisBefore = await diagnosisFingerprint();
  // source=kis exercises the real UI contract, but every row is synthetic in this disposable schema only.
  const baseline = await fingerprint();
  const apiOrigin = await startApi();
  const headers = {
    Authorization:
      'Basic ' + Buffer.from('stockflow:' + password).toString('base64'),
  };
  assert.equal((await fetch(apiOrigin + '/api/archive/stocks')).status, 401);
  assert.equal((await fetch(apiOrigin + '/api/docs-json')).status, 401);
  const spec = await (
    await fetch(apiOrigin + '/api/docs-json', { headers })
  ).json();
  assert.ok(spec.paths['/api/archive/stocks/{code}']);
  const contract = await (
    await fetch(apiOrigin + '/api/archive/stocks?query=0139f0&limit=1', {
      headers,
    })
  ).json();
  assert.equal(contract.total, 1);
  assert.equal(contract.items[0].storedCandleCount, 3);
  assert.equal(contract.scope, 'stored-catalog');
  web = start(
    [
      'node_modules/next/dist/bin/next',
      'start',
      'apps/web',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(webPort),
    ],
    {
      ENABLE_PRIVATE_ARCHIVE_UI: '1',
      PRIVATE_ARCHIVE_API_URL: apiOrigin + '/api/archive',
    },
  );
  await ready(web, origin);
  await verifyPrivateDeployment({
    origin,
    password,
    now: new Date('2026-12-08T00:00:00Z'),
  });
  browser = await chromium.launch();
  const anonymous = await browser.newContext();
  try {
    for (const path of [
      '/archive',
      '/archive/data/stocks',
      '/archive/data/collection-status',
      '/archive/data/collection-runs',
      '/archive/data/collection-runs/' + diagnosticRun + '/issues',
      '/archive/data/collection-runs/' + diagnosticRun + '/targets',
      '/archive/data/stocks/0139F0/candles',
    ])
      assert.equal((await anonymous.request.get(origin + path)).status(), 401);
  } finally {
    await anonymous.close();
  }
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    httpCredentials: { username: 'stockflow', password },
  });
  const forbidden = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      forbidden.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.clock.install({ time: new Date('2026-12-08T00:00:00Z') });
  await page.goto(origin + '/archive?code=0139F0');
  const stateResponse = await context.request.get(
    origin + '/archive/data/collection-status',
  );
  assert.equal(stateResponse.status(), 200);
  assert.match(stateResponse.headers()['cache-control'], /no-store/);
  const state = await stateResponse.json();
  assert.equal(state.source, 'kis');
  assert.equal(state.scope, 'stored-archive');
  assert.ok(state.latestStoredDate);
  const statePanel = page.getByRole('region', {
    name: '수집 상태 및 저장 기준일',
  });
  await expect(statePanel.getByRole('definition')).toHaveCount(4);
  await expect(statePanel.getByRole('alert')).toHaveCount(0);
  await page
    .getByRole('button', { name: '수집 이력 열기', exact: true })
    .click();
  await page.getByLabel('수집 실행 선택').selectOption(diagnosticRun);
  await expect(
    page.getByRole('region', { name: '수집 대상 스냅샷' }),
  ).toContainText('0139F0');
  await expect(
    page.getByRole('region', { name: '수집 실패 진단' }),
  ).toContainText('요청 시간 초과');
  await expect(
    page.getByRole('region', { name: '수집 실패 진단' }),
  ).toContainText('시도 3회');
  await page
    .getByRole('button', { name: '수집 이력 닫기', exact: true })
    .click();
  assert.deepEqual(await diagnosisFingerprint(), diagnosisBefore);
  const detail = page.getByRole('region', { name: '저장 종목 상세' }),
    chart = page.getByRole('img', { name: '일봉 캔들 및 거래량 차트' });
  await expect(detail.getByRole('heading', { name: alpha.name })).toBeVisible();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await expect(
    detail.getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 3개');
  await detail.getByText('종목 메타데이터·저장 범위').click();
  await expect(detail).toContainText('저장 일봉 전체 3개');
  await page.getByRole('searchbox').fill('0139f0');
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }).getByRole('status'),
  ).toHaveText('검색 결과 1개');
  await detail.getByRole('button', { name: '개인 관심종목 등록' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('stockflow.archive.library.v1'))
            .favorites,
      ),
    )
    .toEqual(['0139F0']);
  await page.reload();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await expect(
    detail.getByRole('button', { name: '개인 관심종목 해제' }),
  ).toBeVisible();
  // Rehearse restart/retry of the same API version; this is not an image or database rollback.
  await stop(api);
  api = null;
  await detail.getByRole('combobox', { name: '차트 기간' }).selectOption('30');
  await expect(detail.getByRole('alert')).toContainText(
    '저장 데이터를 불러오지 못했습니다.',
  );
  await startApi();
  await detail.getByRole('button', { name: '다시 시도' }).click();
  await expect(chart.locator('canvas').first()).toBeVisible();
  await page.goto(origin + '/archive?code=999999');
  await expect(
    detail.getByRole('heading', { name: '저장된 종목을 찾을 수 없습니다.' }),
  ).toBeVisible();
  assert.deepEqual(
    forbidden,
    [],
    'The private rehearsal attempted an external browser request',
  );
  assert.deepEqual(
    await fingerprint(),
    baseline,
    'UI reads or API restart changed stored test data',
  );
  await context.close();
  const git = (args) =>
    execFileSync(
      'git',
      [
        '-c',
        'safe.directory=' + root.replaceAll('\\', '/').replace(/\/$/, ''),
        ...args,
      ],
      { cwd: root, encoding: 'utf8' },
    ).trim();
  evidence = {
    status: 'passed',
    measuredAt: new Date().toISOString(),
    sourceCommit: git(['rev-parse', 'HEAD']),
    sourceTree: git(['rev-parse', 'HEAD^{tree}']),
    trackedWorktreeDirty: !!git([
      'status',
      '--porcelain',
      '--untracked-files=no',
    ]),
    node: process.version,
    chromium: browser.version(),
    data: 'synthetic rows in a disposable loopback test database schema; no KIS calls',
    schemaBefore: JSON.parse(oldCheck.stdout),
    schemaAfter: JSON.parse(checked.stdout),
    checks: {
      diagnosisReadOnly: true,
      migrationSeedRollback: true,
      unauthenticatedAccessRejected: true,
      alphanumericBrowserFlow: true,
      apiRestartRetry: true,
      dataFingerprintsUnchanged: true,
      externalBrowserRequests: forbidden.length,
    },
  };
} catch (error) {
  if (browser) {
    await mkdir(new URL('../test-results/', import.meta.url), {
      recursive: true,
    });
    for (const context of browser.contexts())
      for (const page of context.pages())
        await page
          .screenshot({
            path: fileURLToPath(
              new URL(
                '../test-results/archive-release-failure.png',
                import.meta.url,
              ),
            ),
            fullPage: true,
          })
          .catch(() => {});
  }
  console.error(
    logs
      .replaceAll(password, '[redacted]')
      .replaceAll(scopedUrl.toString(), '[test database]'),
  );
  throw error;
} finally {
  await browser?.close();
  await stop(web);
  await stop(api);
  await repo.onModuleDestroy();
  if (created)
    await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  await admin.end();
}

await mkdir(new URL('../test-results/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../test-results/archive-release-result.json', import.meta.url),
  JSON.stringify({ ...evidence, cleanup: 'passed' }, null, 2) + '\n',
);
console.log(
  'Archive release rehearsal passed: v1 rejection, explicit v4/data preservation, authenticated browser -> Next -> Nest -> PostgreSQL, search/chart/favorites, restart/retry, unchanged data and cleanup. Evidence: test-results/archive-release-result.json',
);
