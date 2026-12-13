// Disposable synthetic containers only; never connects to an operational DB.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { verifyPrivateDeployment } from './smoke-private-deployment.mjs';
import { assessRollbackData } from './rollback-data-policy.mjs';
import { captureRollbackSnapshot } from './capture-rollback-snapshot.mjs';
const report = new URL(
  '../test-results/upgrade-images-result.json',
  import.meta.url,
);
await rm(report, { force: true });
const prefix = 'stockflow-upgrade-' + randomUUID().slice(0, 12);
const owned = new Set();
let networkCreated = false,
  edgeCreated = false,
  phase = 'input validation',
  result;
const password = 'fixture-upgrade-only-not-a-production-secret';
const dbName = 'stockflow_upgrade_test',
  dbUser = 'stockflow_test';
const edge = prefix + '-edge',
  gateway = prefix + '-gateway';
const network = prefix + '-net',
  primary = prefix + '-db',
  restored = prefix + '-restored',
  api = prefix + '-api',
  web = prefix + '-web';
const images = {
  candidateApi: process.env.UPGRADE_CANDIDATE_API_IMAGE,
  candidateWeb: process.env.UPGRADE_CANDIDATE_WEB_IMAGE,
  baselineApi: process.env.UPGRADE_BASELINE_API_IMAGE,
  baselineWeb: process.env.UPGRADE_BASELINE_WEB_IMAGE,
};
function docker(args, { input, allowed = [0] } = {}) {
  const command = process.platform === 'win32' ? 'wsl' : 'docker';
  const argv =
    process.platform === 'win32'
      ? ['-u', 'root', '--exec', 'docker', ...args]
      : args;
  const r = spawnSync(command, argv, {
    input,
    encoding: input instanceof Buffer ? undefined : 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120000,
  });
  if (r.error || !allowed.includes(r.status))
    throw Error('Container command failed: ' + phase);
  return {
    status: r.status,
    text: Buffer.isBuffer(r.stdout) ? r.stdout.toString('utf8') : r.stdout,
    bytes: Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout ?? ''),
  };
}
function inspect(image) {
  const data = JSON.parse(docker(['image', 'inspect', image]).text)[0];
  const revision = data.Config?.Labels?.['org.opencontainers.image.revision'];
  assert.match(revision ?? '', /^[a-f0-9]{40}$/);
  return { id: data.Id, revision };
}
function run(name, image, args = []) {
  assert.ok(name.startsWith(prefix + '-'));
  docker(['create', '--name', name, '--network', network, ...args, image]);
  owned.add(name);
  // Track successful creation before startup, which may fail independently.
  docker(['start', name]);
}
function remove(name) {
  if (owned.has(name)) {
    docker(['rm', '--force', '--volumes', name]);
    owned.delete(name);
  }
}
function connection(db) {
  return 'postgresql://' + dbUser + ':fixture-only@' + db + ':5432/' + dbName;
}
function apiEnv(db) {
  return [
    '--env',
    'DATABASE_URL=' + connection(db),
    '--env',
    'PRIVATE_API_PASSWORD=' + password,
    '--env',
    'ENABLE_PRIVATE_ARCHIVE=1',
    '--env',
    'WEB_ORIGIN=http://localhost',
    '--env',
    'API_HOST=0.0.0.0',
    '--env',
    'PORT=4000',
  ];
}
function query(db, sql) {
  return docker([
    'exec',
    db,
    'psql',
    '-X',
    '-q',
    '-t',
    '-A',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    dbUser,
    '-d',
    dbName,
    '-c',
    sql,
  ]).text.trim();
}
async function dbReady(db) {
  for (let i = 0; i < 100; i++) {
    const r = docker(['exec', db, 'pg_isready', '-U', dbUser, '-d', dbName], {
      allowed: [0, 1, 2],
    });
    if (r.status === 0) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error('Fixture DB not ready');
}
function cli(image, db, command) {
  return docker(
    [
      'run',
      '--rm',
      '--network',
      network,
      ...apiEnv(db),
      image,
      'node',
      'apps/api/dist/archive/cli.js',
      command,
    ],
    { allowed: command === 'check' ? [0, 1] : [0] },
  );
}
function rollbackSnapshot(db) {
  return captureRollbackSnapshot(
    (sql) =>
      docker(
        [
          'exec',
          '-i',
          db,
          'psql',
          '-X',
          '-q',
          '-t',
          '-A',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          dbUser,
          '-d',
          dbName,
        ],
        { input: sql },
      ).text,
  );
}
function fingerprint(db) {
  return [
    'archive_stocks',
    'archive_daily_candles',
    'archive_collection_runs',
  ].map((table) => {
    const expression =
      table === 'archive_collection_runs'
        ? "(to_jsonb(t)-'diagnostics_version')"
        : 'to_jsonb(t)';
    return JSON.parse(
      query(
        db,
        "SELECT json_build_object('count',count(*),'hash',md5(coalesce(string_agg(" +
          expression +
          "::text,',' ORDER BY " +
          expression +
          "::text),''))) FROM " +
          table +
          ' t',
      ),
    );
  });
}
function port(name, containerPort) {
  const data = JSON.parse(docker(['inspect', name]).text)[0];
  const bind = data.NetworkSettings.Ports[containerPort + '/tcp'][0];
  assert.equal(bind.HostIp, '127.0.0.1');
  return Number(bind.HostPort);
}
async function ready(origin, path = '/api/health') {
  for (let n = 0; n < 200; n++) {
    try {
      const r = await fetch(origin + path, {
        signal: AbortSignal.timeout(1000),
      });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (path === '/api/health') {
    const obj = JSON.parse(docker(['inspect', api]).text)[0];
    console.error('Fixture API state: ' + obj.State.Status);
    const probe = docker(
      [
        'exec',
        api,
        'node',
        '-e',
        "fetch('http://127.0.0.1:4000/api/health').then(r=>console.log(r.status)).catch(()=>console.log('unavailable'))",
      ],
      { allowed: [0, 1] },
    );
    console.error('Fixture API internal HTTP status: ' + probe.text.trim());
  }
  throw Error('Fixture service not ready');
}
let apiPort, webPort;
function removePair() {
  remove(gateway);
  remove(web);
  remove(api);
}
async function pair(apiImage, webImage, db) {
  const pairPhase = phase;
  phase = pairPhase + ': create internal API/web';
  run(api, apiImage, apiEnv(db));
  run(web, webImage, [
    '--env',
    'HOSTNAME=0.0.0.0',
    '--env',
    'PORT=3000',
    '--env',
    'ENABLE_PRIVATE_ARCHIVE_UI=1',
    '--env',
    'PRIVATE_ARCHIVE_API_URL=http://' + api + ':4000/api/archive',
  ]);
  for (const name of [api, web])
    assert.deepEqual(
      Object.keys(
        JSON.parse(docker(['inspect', name]).text)[0].NetworkSettings.Networks,
      ),
      [network],
    );
  // Only this fixed-upstream proxy joins a non-internal network. It receives no DB or API credentials.
  const conf =
    'server {listen 8080; location / { proxy_pass http://' +
    web +
    ':3000; proxy_set_header Host $http_host; proxy_set_header X-Forwarded-Proto $scheme; }} server {listen 8081; location / {proxy_pass http://' +
    api +
    ':4000; proxy_set_header Host $http_host;}}';
  docker([
    'create',
    '--name',
    gateway,
    '--network',
    edge,
    '--publish',
    '127.0.0.1:' + (webPort ?? '') + ':8080',
    '--publish',
    '127.0.0.1:' + (apiPort ?? '') + ':8081',
    '--env',
    'GATEWAY_CONF=' + conf,
    'nginx:stable-alpine',
    'sh',
    '-c',
    'printf "%s" "$GATEWAY_CONF" > /etc/nginx/conf.d/default.conf; exec nginx -g "daemon off;"',
  ]);
  owned.add(gateway);
  docker(['network', 'connect', network, gateway]);
  docker(['start', gateway]);
  apiPort = port(gateway, 8081);
  webPort = port(gateway, 8080);
  const apiOrigin = 'http://127.0.0.1:' + apiPort,
    origin = 'http://127.0.0.1:' + webPort;
  phase = pairPhase + ': API health';
  await ready(apiOrigin);
  phase = pairPhase + ': web readiness';
  await ready(origin, '/');
  phase = pairPhase + ': authentication and quote';
  assert.equal((await fetch(apiOrigin + '/api/archive/stocks')).status, 401);
  const response = await fetch(apiOrigin + '/api/archive/stocks/005930/quote', {
    headers: {
      Authorization:
        'Basic ' + Buffer.from('stockflow:' + password).toString('base64'),
    },
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.kind, 'daily-close');
  assert.equal(data.source, 'kis');
  phase = pairPhase + ': browser';
  await verifyPrivateDeployment({
    origin,
    password,
    now: new Date('2026-12-08T00:00:00Z'),
    denyExternalRequests: true,
  });
  return {
    webAndApi: true,
    authentication: true,
    storedChart: true,
    period: true,
    externalBrowserRequests: 0,
  };
}

try {
  for (const v of Object.values(images))
    assert.ok(
      typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]*$/.test(v),
      'Explicit immutable test images required',
    );
  const metadata = Object.fromEntries(
    Object.entries(images).map(([k, v]) => [k, inspect(v)]),
  );
  // Resolve tags once so every subsequent run uses the inspected immutable image.
  for (const key of Object.keys(images)) images[key] = metadata[key].id;
  assert.equal(metadata.baselineApi.revision, metadata.baselineWeb.revision);
  assert.equal(metadata.candidateApi.revision, metadata.candidateWeb.revision);
  phase = 'create isolated fixtures';
  docker(['network', 'create', '--internal', network]);
  networkCreated = true;
  docker(['network', 'create', edge]);
  edgeCreated = true;
  assert.equal(
    JSON.parse(docker(['network', 'inspect', network]).text)[0].Internal,
    true,
  );
  for (const name of [primary, restored]) {
    run(name, 'postgres:17-bookworm', [
      '--env',
      'POSTGRES_DB=' + dbName,
      '--env',
      'POSTGRES_USER=' + dbUser,
      '--env',
      'POSTGRES_PASSWORD=fixture-only',
    ]);
    await dbReady(name);
  }
  phase = 'baseline v2 migration and synthetic seed';
  cli(images.baselineApi, primary, 'migrate');
  const beforeCheck = JSON.parse(
    cli(images.baselineApi, primary, 'check').text,
  );
  assert.equal(beforeCheck.requiredVersion, 2);
  assert.equal(beforeCheck.compatible, true);
  query(
    primary,
    `INSERT INTO archive_daily_candles(code,exchange,trade_date,adjusted,open,high,low,close,volume,source) SELECT '005930','KRX','2026-11-25'::date+n,false,100,120,90,110,100,'kis' FROM generate_series(0,2)n; INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,failure_codes) VALUES('11111111-1111-4111-8111-111111111111','kis','failed','2026-11-25','2026-11-27',ARRAY['005930']);`,
  );
  query(
    primary,
    "CREATE TABLE public.upgrade_user_extension(id integer PRIMARY KEY, note text NOT NULL); INSERT INTO public.upgrade_user_extension VALUES(1,'fixture');",
  );
  const backupSnapshot = rollbackSnapshot(primary);
  const before = fingerprint(primary);
  phase = 'v2 backup and disposable restore';
  const dump = docker(
    [
      'exec',
      primary,
      'pg_dump',
      '-U',
      dbUser,
      '-d',
      dbName,
      '--format=custom',
      '--no-owner',
      '--no-acl',
    ],
    { input: Buffer.alloc(0) },
  ).bytes;
  assert.ok(dump.length > 0);
  docker(
    [
      'exec',
      '-i',
      restored,
      'pg_restore',
      '-U',
      dbUser,
      '-d',
      dbName,
      '--no-owner',
      '--no-acl',
      '--exit-on-error',
    ],
    { input: dump },
  );
  assert.deepEqual(fingerprint(restored), before);
  assert.equal(
    JSON.parse(cli(images.baselineApi, restored, 'check').text).compatible,
    true,
  );
  const restoredSnapshot = rollbackSnapshot(restored);
  phase = 'candidate readonly preflight';
  const incompatible = cli(images.candidateApi, primary, 'check');
  assert.equal(incompatible.status, 1);
  const preflight = JSON.parse(incompatible.text);
  assert.equal(preflight.latestVersion, 2);
  assert.equal(preflight.requiredVersion, 4);
  assert.deepEqual(fingerprint(primary), before);
  phase = 'candidate v2 to v4 additive migration';
  cli(images.candidateApi, primary, 'migrate');
  const afterCheck = JSON.parse(
    cli(images.candidateApi, primary, 'check').text,
  );
  assert.equal(afterCheck.requiredVersion, 4);
  assert.equal(afterCheck.compatible, true);
  assert.deepEqual(fingerprint(primary), before);
  assert.equal(
    query(primary, 'SELECT count(*) FROM archive_recovery_claims'),
    '0',
  );
  const migrationSnapshot = rollbackSnapshot(primary);
  phase = 'candidate keyless readonly recovery plan';
  const plan = JSON.parse(
    docker([
      'run',
      '--rm',
      '--network',
      network,
      ...apiEnv(primary),
      images.candidateApi,
      'node',
      'apps/api/dist/archive/cli.js',
      'recovery-plan',
      '11111111-1111-4111-8111-111111111111',
    ]).text,
  );
  assert.equal(plan.schemaVersion, 4);
  assert.equal(plan.items[0].code, '005930');
  assert.deepEqual(fingerprint(primary), before);
  phase = 'candidate image pair';
  const candidate = await pair(
    images.candidateApi,
    images.candidateWeb,
    primary,
  );
  removePair();
  phase = 'baseline image pair on additive v4';
  const oldOnV4 = await pair(images.baselineApi, images.baselineWeb, primary);
  const rejectedOldCheck = cli(images.baselineApi, primary, 'check');
  assert.equal(rejectedOldCheck.status, 1);
  assert.equal(JSON.parse(rejectedOldCheck.text).latestVersion, 4);
  assert.deepEqual(fingerprint(primary), before);
  removePair();
  phase = 'write-free rollback data gate';
  const evidence = {
    backup: backupSnapshot,
    restored: restoredSnapshot,
    baseline: migrationSnapshot,
    current: rollbackSnapshot(primary),
  };
  const writeFreeDecision = assessRollbackData(evidence);
  assert.equal(writeFreeDecision.decision, 'data-matches-write-frozen-window');
  assert.equal(writeFreeDecision.authorizesCutover, false);
  phase = 'baseline pair routed to restored v2 clone';
  const rollback = await pair(images.baselineApi, images.baselineWeb, restored);
  assert.equal(
    JSON.parse(cli(images.baselineApi, restored, 'check').text).compatible,
    true,
  );
  assert.deepEqual(fingerprint(restored), before);
  removePair();
  phase = 'post-backup same-count price update blocks rollback';
  query(
    primary,
    "UPDATE archive_daily_candles SET close=close+1 WHERE code='005930';",
  );
  const updatedSnapshot = rollbackSnapshot(primary);
  assert.equal(
    updatedSnapshot.tables.find((t) => t.table === 'archive_daily_candles')
      .rows,
    migrationSnapshot.tables.find((t) => t.table === 'archive_daily_candles')
      .rows,
  );
  assert.equal(
    assessRollbackData({ ...evidence, current: updatedSnapshot }).reason,
    'post-backup-change',
  );
  phase = 'post-backup diagnostics and claim preserved without rollback';
  query(
    primary,
    "BEGIN; INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,diagnostics_version) VALUES('22222222-2222-4222-8222-222222222222','kis','interrupted','2026-11-25','2026-11-27',3); INSERT INTO archive_collection_targets(run_id,code) VALUES('22222222-2222-4222-8222-222222222222','005930'); INSERT INTO archive_collection_issues(run_id,code,date_from,date_to,category,stage,attempts,retryable) VALUES('22222222-2222-4222-8222-222222222222','005930','2026-11-25','2026-11-27','unknown','fetch',1,false); INSERT INTO archive_recovery_claims(plan_hash,original_run_id,run_id) VALUES('" +
      'a'.repeat(64) +
      "','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'); UPDATE public.upgrade_user_extension SET note='fixture-changed'; COMMIT;",
  );
  const changedSnapshot = rollbackSnapshot(primary);
  const changedDecision = assessRollbackData({
    ...evidence,
    current: changedSnapshot,
  });
  assert.equal(changedDecision.reason, 'post-backup-change');
  assert.deepEqual(rollbackSnapshot(primary), changedSnapshot);
  assert.deepEqual(rollbackSnapshot(restored), restoredSnapshot);
  assert.equal(
    query(primary, 'SELECT count(*) FROM archive_recovery_claims'),
    '1',
  );
  result = {
    status: 'passed',
    runnerSource: (() => {
      const root = fileURLToPath(new URL('../', import.meta.url));
      const git = (args) =>
        spawnSync('git', ['-c', 'safe.directory=' + root, ...args], {
          cwd: root,
          encoding: 'utf8',
        });
      const head = git(['rev-parse', 'HEAD']);
      const dirty = git(['diff', '--quiet', 'HEAD', '--']);
      return {
        commit: head.status === 0 ? head.stdout.trim() : null,
        trackedWorktreeDirty: dirty.status !== 0,
      };
    })(),
    measuredAt: new Date().toISOString(),
    images: metadata,
    backup: {
      bytes: dump.length,
      sha256: createHash('sha256').update(dump).digest('hex'),
      disposableRestore: true,
    },
    schemaBefore: beforeCheck,
    schemaAfter: afterCheck,
    checks: {
      internalDockerNetwork: true,
      applicationContainersInternalOnly: true,
      loopbackGateway: true,
      operationalResourcesUsed: false,
      migrationPreservedOriginalRows: true,
      readonlyPreflight: true,
      keylessPlan: true,
      candidate,
      oldOnV4,
      oldPreflightRejectsV4: true,
      rollback,
      rollbackDataGate: {
        writeFree: writeFreeDecision.decision,
        sameCountUpdateBlocked: true,
        postBackupChangesBlocked: true,
        claimPreserved: true,
        restoredCloneUnchanged: true,
        automaticCutover: false,
      },
    },
    limitations: [
      'Synthetic data only. No operational DB/proxy/container was changed.',
      'Old image reads additive v4 but its version preflight rejects v4.',
      'Full old-version rollback requires an explicitly routed restored v2 DB; post-backup writes/claims need reconciliation.',
      'This tests paired web/API replacement and isolated DB routing, not live Nginx/TLS/DNS cutover.',
    ],
  };
} catch (error) {
  if (owned.has(api)) {
    const obj = JSON.parse(docker(['inspect', api]).text)[0];
    console.error(
      JSON.stringify({
        fixtureState: obj.State.Status,
        fixturePorts: obj.NetworkSettings.Ports,
      }),
    );
  }
  const detail =
    error instanceof Error && error.message.startsWith('Private smoke failed:')
      ? ' (' + error.message + ')'
      : '';
  console.error(
    'Image upgrade rehearsal failed at ' +
      phase +
      detail +
      '; fixture response/log contents withheld',
  );
  process.exitCode = 1;
} finally {
  let cleaned = true;
  for (const name of [...owned].reverse()) {
    try {
      remove(name);
    } catch {
      cleaned = false;
    }
  }
  if (edgeCreated) {
    try {
      docker(['network', 'rm', edge]);
    } catch {
      cleaned = false;
    }
  }
  if (networkCreated) {
    try {
      docker(['network', 'rm', network]);
    } catch {
      cleaned = false;
    }
  }
  if (!cleaned) {
    console.error(
      'Disposable resource cleanup failed; inspect prefix ' + prefix,
    );
    process.exitCode = 1;
  }
  if (result && cleaned && !process.exitCode) {
    await mkdir(new URL('../test-results/', import.meta.url), {
      recursive: true,
    });
    await writeFile(
      report,
      JSON.stringify({ ...result, cleanup: 'passed' }, null, 2),
    );
    console.log(
      'Image upgrade rehearsal passed: backup/restore, v2 to v4, candidate UI/API, old image read compatibility and restored-v2 rollback. Evidence: test-results/upgrade-images-result.json',
    );
  }
}
