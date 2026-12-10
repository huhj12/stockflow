import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url),
  { Pool } = require('pg');
const database = process.env.ARCHIVE_TEST_DATABASE_URL;
let url;
try {
  url = new URL(database);
} catch {
  throw Error('Disposable test database required');
}
assert.ok(
  ['postgres:', 'postgresql:'].includes(url.protocol) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    /^\/[a-z0-9_]+_test$/.test(url.pathname) &&
    !url.search,
  'Disposable loopback _test database required',
);
const schema = 'archive_test_recovery_' + randomUUID().replaceAll('-', '');
const admin = new Pool({ connectionString: database });
url.searchParams.set('options', '-csearch_path=' + schema);
process.env.DATABASE_URL = url.toString();
const {
  ArchiveRepository,
  collectionLock,
} = require('../apps/api/dist/archive/archive.repository.js');
const {
  planRecovery,
  applyRecovery,
  digest,
} = require('../apps/api/dist/archive/recovery.js');
const repo = new ArchiveRepository();
const now = new Date('2026-12-10T00:00:00.000Z');
const stocks = [
  { code: '005930', name: 'recovery fixture', market: 'KOSPI', sector: 'test' },
  { code: '000660', name: 'second fixture', market: 'KOSPI', sector: 'test' },
];
const guard = path.join(
  tmpdir(),
  'stockflow-recovery-' + randomUUID() + '.cjs',
);
const planFile = path.join(
  tmpdir(),
  'stockflow-recovery-plan-' + randomUUID() + '.json',
);
let child;
async function fingerprint() {
  const rows = [];
  for (const t of [
    'archive_stocks',
    'archive_daily_candles',
    'archive_collection_runs',
    'archive_collection_targets',
    'archive_collection_issues',
    'archive_recovery_claims',
  ])
    rows.push(
      (
        await repo.pool.query(
          "SELECT md5(coalesce(string_agg(to_jsonb(t)::text,',' ORDER BY to_jsonb(t)::text),'')) AS h FROM " +
            t +
            ' t',
        )
      ).rows[0].h,
    );
  return rows;
}
async function source(status = 'failed', diagnostics = 0, codes = ['005930']) {
  const id = randomUUID();
  await repo.pool.query(
    "INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,failure_codes,diagnostics_version) VALUES($1,'kis',$2,'2026-11-01','2026-11-02',$3,$4)",
    [id, status, codes, diagnostics],
  );
  if (diagnostics === 3)
    for (const code of codes)
      await repo.pool.query(
        'INSERT INTO archive_collection_targets(run_id,code) VALUES($1,$2)',
        [id, code],
      );
  return id;
}
let calls = 0;
const provider = {
  source: 'kis',
  daily: async (code, from) => {
    calls++;
    return [
      { date: from, open: 200, high: 220, low: 190, close: 210, volume: 10 },
    ];
  },
};
try {
  await admin.query('CREATE SCHEMA ' + schema);
  await repo.migrate(stocks);
  const original = await source();
  const writer = await repo.pool.connect();
  try {
    await repo.writeBars(
      writer,
      '005930',
      [
        {
          date: '2026-11-01',
          open: 100,
          high: 120,
          low: 90,
          close: 110,
          volume: 10,
        },
      ],
      'kis',
    );
  } finally {
    writer.release();
  }
  await repo.pool.query(
    "UPDATE archive_daily_candles SET collected_at='2020-01-01T00:00:00Z'",
  );
  const baseline = await fingerprint();
  const plan = await planRecovery(repo, { runId: original }, now);
  assert.deepEqual(await fingerprint(), baseline);
  assert.equal(calls, 0);
  assert.equal(plan.items[0].code, '005930');
  assert.equal(plan.mayOverwrite, true);
  assert.equal(plan.estimatedWindowRequests, 1);
  await writeFile(
    guard,
    "global.fetch=()=>{throw Error('Network forbidden in recovery plan')};",
  );
  const env = { ...process.env };
  delete env.KIS_APP_KEY;
  delete env.KIS_APP_SECRET;
  const cli = spawnSync(
    process.execPath,
    [
      '--require',
      guard,
      'apps/api/dist/archive/cli.js',
      'recovery-plan',
      original,
    ],
    { env, encoding: 'utf8' },
  );
  assert.equal(cli.status, 0, 'Keyless network-blocked plan CLI failed');
  assert.equal(JSON.parse(cli.stdout).request.runId, original);
  assert.deepEqual(await fingerprint(), baseline);
  for (const request of [
    { runId: original, codes: ['005930', '005930'] },
    { runId: original, codes: ['999999'] },
    { runId: original, codes: Array(31).fill('005930') },
    { runId: original, from: '2026-01-01', to: '2026-11-02' },
  ])
    await assert.rejects(planRecovery(repo, request, now));
  await assert.rejects(
    applyRecovery(
      repo,
      plan,
      plan.hash,
      provider,
      new Date(now.getTime() + 15 * 60000),
    ),
  );
  const altered = {
    ...plan,
    items: plan.items.map((i) => ({ ...i, reason: 'interrupted-replay' })),
  };
  const { hash, ...data } = altered;
  assert.equal(hash, plan.hash);
  altered.hash = digest(data);
  await assert.rejects(
    applyRecovery(repo, altered, altered.hash, provider, now),
  );
  assert.equal(calls, 0);
  assert.deepEqual(await fingerprint(), baseline);
  await repo.pool.query(
    "UPDATE archive_collection_runs SET source='fixture' WHERE id=$1",
    [original],
  );
  await assert.rejects(applyRecovery(repo, plan, plan.hash, provider, now));
  await repo.pool.query(
    "UPDATE archive_collection_runs SET source='kis',date_from='2026-01-01' WHERE id=$1",
    [original],
  );
  await assert.rejects(planRecovery(repo, { runId: original }, now));
  assert.equal(
    (
      await planRecovery(
        repo,
        { runId: original, from: '2026-11-01', to: '2026-11-02' },
        now,
      )
    ).items.length,
    1,
  );
  await repo.pool.query(
    "UPDATE archive_collection_runs SET date_from='2026-11-01' WHERE id=$1",
    [original],
  );
  await assert.rejects(
    planRecovery(repo, { runId: original }, new Date('2026-11-02T00:00:00Z')),
  );
  assert.equal(calls, 0);
  await repo.pool.query(
    "UPDATE archive_stocks SET name='changed fixture' WHERE code='005930'",
  );
  await assert.rejects(applyRecovery(repo, plan, plan.hash, provider, now));
  assert.equal(calls, 0);
  await repo.pool.query('UPDATE archive_stocks SET name=$1 WHERE code=$2', [
    stocks[0].name,
    '005930',
  ]);
  const holder = await repo.pool.connect();
  try {
    await holder.query('SELECT pg_advisory_lock($1)', [collectionLock]);
    assert.equal(
      (await applyRecovery(repo, plan, plan.hash, provider, now)).status,
      'locked',
    );
    assert.equal(calls, 0);
  } finally {
    await holder.query('SELECT pg_advisory_unlock($1)', [collectionLock]);
    holder.release();
  }
  // A plan that expires while waiting on an existing source row must not commit a claim.
  const expiring = await planRecovery(
    repo,
    { runId: original },
    new Date(Date.now() - 15 * 60000 + 1000),
  );
  const blocker = await repo.pool.connect();
  await blocker.query('BEGIN');
  await blocker.query(
    'SELECT id FROM archive_collection_runs WHERE id=$1 FOR UPDATE',
    [original],
  );
  const pending = applyRecovery(repo, expiring, expiring.hash, provider);
  const rejection = assert.rejects(pending);
  await new Promise((r) => setTimeout(r, 1250));
  await blocker.query('ROLLBACK');
  blocker.release();
  await rejection;
  assert.equal(calls, 0);
  const beforeOriginal = (
    await repo.pool.query(
      'SELECT to_jsonb(r) AS v FROM archive_collection_runs r WHERE id=$1',
      [original],
    )
  ).rows[0].v;
  const result = await applyRecovery(repo, plan, plan.hash, provider, now);
  assert.equal(result.status, 'success');
  assert.equal(calls, 1);
  assert.equal(
    (
      await repo.pool.query(
        'SELECT count(*)::int AS n FROM archive_daily_candles',
      )
    ).rows[0].n,
    1,
  );
  assert.equal((await repo.latest('005930', 'kis')).close, 210);
  assert.ok(
    Date.parse((await repo.latest('005930', 'kis')).collectedAt) >
      Date.parse('2020-01-01T00:00:00Z'),
  );
  assert.deepEqual(
    (
      await repo.pool.query(
        'SELECT to_jsonb(r) AS v FROM archive_collection_runs r WHERE id=$1',
        [original],
      )
    ).rows[0].v,
    beforeOriginal,
  );
  assert.equal(
    (
      await repo.pool.query(
        'SELECT original_run_id FROM archive_recovery_claims WHERE run_id=$1',
        [result.id],
      )
    ).rows[0].original_run_id,
    original,
  );
  const after = await fingerprint();
  await assert.rejects(applyRecovery(repo, plan, plan.hash, provider, now));
  assert.equal(calls, 1);
  assert.deepEqual(await fingerprint(), after);
  const interrupt = await source('interrupted', 0, []);
  await assert.rejects(planRecovery(repo, { runId: interrupt }, now));
  assert.equal(
    (await planRecovery(repo, { runId: interrupt, codes: ['005930'] }, now))
      .items[0].reason,
    'interrupted-replay',
  );
  const snapshot = await source('interrupted', 3, ['005930']);
  await assert.rejects(
    planRecovery(repo, { runId: snapshot, codes: ['000660'] }, now),
  );
  assert.deepEqual(
    (await planRecovery(repo, { runId: snapshot }, now)).request.codes,
    ['005930'],
  );
  const windowRun = await source('partial', 3, ['005930']);
  await repo.pool.query(
    "INSERT INTO archive_collection_issues(run_id,code,date_from,date_to,category,stage,attempts,retryable) VALUES($1,'005930','2026-11-02','2026-11-02','network','fetch',3,true)",
    [windowRun],
  );
  const windowPlan = await planRecovery(repo, { runId: windowRun }, now);
  assert.equal(windowPlan.items[0].from, '2026-11-02');
  assert.equal(windowPlan.items[0].reason, 'recorded-failure');
  const race = await planRecovery(
    repo,
    { runId: original },
    new Date(now.getTime() + 1),
  );
  const raced = await Promise.allSettled([
    applyRecovery(repo, race, race.hash, provider, new Date(now.getTime() + 1)),
    applyRecovery(repo, race, race.hash, provider, new Date(now.getTime() + 1)),
  ]);
  assert.equal(
    raced.filter(
      (r) => r.status === 'fulfilled' && r.value.status === 'success',
    ).length,
    1,
  );
  // Real child termination after durable claim, before provider completion.
  const killedPlan = await planRecovery(repo, { runId: original }, new Date());
  let claimed = false;
  const code = `const {ArchiveRepository}=require('./apps/api/dist/archive/archive.repository.js');const {applyRecovery}=require('./apps/api/dist/archive/recovery.js');const r=new ArchiveRepository();const p=JSON.parse(process.env.RECOVERY_FIXTURE_PLAN);applyRecovery(r,p,p.hash,{source:'kis',daily:async()=>{process.stdout.write('CLAIMED');setInterval(()=>{},1000);return await new Promise(()=>{});}}).catch(()=>process.exit(1));`;
  child = spawn(process.execPath, ['-e', code], {
    env: { ...env, RECOVERY_FIXTURE_PLAN: JSON.stringify(killedPlan) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => {
    if (String(chunk).includes('CLAIMED')) claimed = true;
  });
  const until = Date.now() + 10000;
  while (!claimed && Date.now() < until)
    await new Promise((r) => setTimeout(r, 25));
  assert.ok(claimed, 'Synthetic child did not reach durable claim');
  child.kill();
  await new Promise((resolve) => {
    if (child.exitCode !== null) resolve();
    else child.once('exit', resolve);
  });
  const release = await repo.pool.connect();
  try {
    let locked = false;
    for (let n = 0; n < 100 && !locked; n++) {
      locked = (
        await release.query('SELECT pg_try_advisory_lock($1) AS v', [
          collectionLock,
        ])
      ).rows[0].v;
      if (!locked) await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(locked);
    await release.query('SELECT pg_advisory_unlock($1)', [collectionLock]);
  } finally {
    release.release();
  }
  const killedRun = (
    await repo.pool.query(
      'SELECT run_id FROM archive_recovery_claims WHERE plan_hash=$1',
      [killedPlan.hash],
    )
  ).rows[0].run_id;
  assert.equal(
    (
      await repo.pool.query(
        'SELECT status FROM archive_collection_runs WHERE id=$1',
        [killedRun],
      )
    ).rows[0].status,
    'running',
  );
  await assert.rejects(
    applyRecovery(repo, killedPlan, killedPlan.hash, provider),
  );
  // Exercise the real administrator CLI with a fetch replacement; no external HTTP is possible.
  const cliPlan = await planRecovery(repo, { runId: original });
  await writeFile(planFile, JSON.stringify(cliPlan));
  await writeFile(
    guard,
    `global.fetch=async input=>{const u=new URL(String(input));if(u.pathname==='/oauth2/tokenP')return Response.json({access_token:'fixture-token',access_token_token_expired:'2099-01-01 00:00:00'});if(!u.pathname.endsWith('/inquire-daily-itemchartprice'))throw Error('Unexpected fixture request');return Response.json({rt_cd:'0',output2:[{stck_bsop_date:u.searchParams.get('FID_INPUT_DATE_1'),stck_oprc:'200',stck_hgpr:'240',stck_lwpr:'190',stck_clpr:'230',acml_vol:'10'}]});};`,
  );
  const appliedCli = spawnSync(
    process.execPath,
    [
      '--require',
      guard,
      'apps/api/dist/archive/cli.js',
      'recovery-apply',
      planFile,
      '--confirm=' + cliPlan.hash,
      '--apply',
    ],
    {
      env: {
        ...env,
        KIS_ENV: 'prod',
        KIS_APP_KEY: 'fixture-key',
        KIS_APP_SECRET: 'fixture-secret',
      },
      encoding: 'utf8',
    },
  );
  assert.equal(appliedCli.status, 0, 'Synthetic apply CLI failed');
  assert.equal(JSON.parse(appliedCli.stdout).status, 'success');
  assert.equal(
    (
      await repo.pool.query(
        'SELECT status FROM archive_collection_runs WHERE id=$1',
        [killedRun],
      )
    ).rows[0].status,
    'interrupted',
  );
  console.log(
    'Recovery integration passed: keyless read-only plan, tamper/expiry/state guards, lock race, durable unique claim, upsert preservation and child termination. No KIS calls.',
  );
} finally {
  child?.kill();
  await unlink(guard).catch(() => {});
  await unlink(planFile).catch(() => {});
  await repo.onModuleDestroy();
  await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
  await admin.end();
}
