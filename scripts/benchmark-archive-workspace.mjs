// Synthetic private UI benchmark. Never connects to KIS or an operational database.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
const root = fileURLToPath(new URL('../', import.meta.url));
const label = process.env.BENCH_LABEL ?? 'day21-after';
assert.match(label, /^[a-z0-9-]+$/);
const samples = 7,
  warmups = 2,
  webPort = 3361,
  fixturePort = 4561;
const origin = 'http://127.0.0.1:' + webPort;
const children = [];
let browser,
  logs = '';
async function free(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
function start(args, env) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.on('error', (e) => {
    logs += String(e);
  });
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      logs = (logs + data).slice(-8000);
    });
}
async function ready(url) {
  for (let i = 0; i < 120; i++) {
    if (children.some((c) => c.exitCode !== null))
      throw Error('Benchmark server exited');
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* starting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error('Benchmark server startup timeout');
}
const summary = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    n: values.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    min: sorted[0],
    max: sorted.at(-1),
  };
};
async function arm(page, code) {
  await page.evaluate((code) => {
    let started = null,
      finishing = false;
    const observer = new MutationObserver(check);
    const begin = () => {
      started = performance.now();
      check();
    };
    const timeout = setTimeout(() => {
      observer.disconnect();
      document.removeEventListener('input', begin, true);
      Reflect.set(window, 'archiveBenchError', 'timeout');
    }, 15000);
    function check() {
      if (started === null || finishing) return;
      const list = document.getElementById('archive-list');
      const rows = list?.querySelectorAll('li');
      if (rows?.length !== 1 || !rows[0].textContent.includes(code)) return;
      finishing = true;
      observer.disconnect();
      document.removeEventListener('input', begin, true);
      clearTimeout(timeout);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const resource = performance
            .getEntriesByType('resource')
            .filter(
              (e) =>
                e.name.includes('/archive/data/stocks?') &&
                e.startTime >= started,
            )
            .at(-1);
          Reflect.set(window, 'archiveBenchResult', {
            elapsedMs: performance.now() - started,
            httpMs: resource ? resource.responseEnd - resource.startTime : null,
            domElements: document.querySelectorAll('*').length,
          });
        }),
      );
    }
    Reflect.set(window, 'archiveBenchResult', null);
    Reflect.set(window, 'archiveBenchError', null);
    document.addEventListener('input', begin, { once: true, capture: true });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, code);
}
try {
  await free(webPort);
  await free(fixturePort);
  start(['scripts/archive-ui-fixture.mjs'], {
    ARCHIVE_UI_FIXTURE_PORT: String(fixturePort),
  });
  await ready('http://127.0.0.1:' + fixturePort + '/health');
  start(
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
      PRIVATE_ARCHIVE_API_URL:
        'http://127.0.0.1:' + fixturePort + '/api/archive',
    },
  );
  await ready(origin);
  browser = await chromium.launch();
  const raw = [],
    panels = [];
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 375, height: 850 },
  ]) {
    const context = await browser.newContext({
      viewport,
      httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
    });
    await context.addInitScript(() =>
      localStorage.setItem(
        'stockflow.archive.library.v1',
        JSON.stringify({
          version: 1,
          favorites: Array.from({ length: 20 }, (_, i) => String(900000 + i)),
          recent: [],
        }),
      ),
    );
    const page = await context.newPage();
    let metadata = 0;
    page.on('request', (request) => {
      if (
        /\/archive\/data\/stocks\/[0-9A-Z]{6}$/.test(
          new URL(request.url()).pathname,
        )
      )
        metadata++;
    });
    await page.goto(origin + '/archive');
    await expect(
      page.getByRole('region', { name: '저장 종목 검색' }).getByRole('status'),
    ).toHaveText('검색 결과 125개');
    // A fixed observation window is measurement setup, not a correctness assertion.
    await page.waitForTimeout(500);
    const closedRequests = metadata,
      closedDom = await page.locator('*').count();
    if (viewport.width < 1180) {
      await page.getByRole('button', { name: '개인 목록 열기' }).click();
      await expect(
        page.getByRole('dialog').getByText('페이지테스트 19', { exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
    }
    panels.push({
      viewport,
      closedMetadataRequests: closedRequests,
      openMetadataRequests: metadata - closedRequests,
      closedDomElements: closedDom,
    });
    for (let i = 0; i < warmups + samples; i++) {
      const code = i % 2 === 0 ? '005930' : '000660';
      await arm(page, code);
      await page
        .getByRole('searchbox', { name: '종목명 또는 종목코드' })
        .fill(code);
      await page.waitForFunction(
        () =>
          Reflect.get(window, 'archiveBenchResult') ||
          Reflect.get(window, 'archiveBenchError'),
      );
      const result = await page.evaluate(() => {
        if (Reflect.get(window, 'archiveBenchError'))
          throw Error('Benchmark timed out');
        return Reflect.get(window, 'archiveBenchResult');
      });
      if (i >= warmups)
        raw.push({ viewport, sample: i - warmups + 1, ...result });
    }
    await context.close();
  }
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
  const source = 'apps/web/src/features/archive/archive-personal-panel.tsx';
  const report = {
    label,
    measuredAt: new Date().toISOString(),
    sourceCommit: git(['rev-parse', 'HEAD']),
    panelSourceSha256: createHash('sha256')
      .update(await readFile(path.join(root, source)))
      .digest('hex'),
    trackedWorktreeDirty: !!git([
      'status',
      '--porcelain',
      '--untracked-files=no',
    ]),
    environment: {
      os: os.platform() + ' ' + os.release(),
      cpu: os.cpus()[0].model,
      logicalCpus: os.cpus().length,
      node: process.version,
      chromium: browser.version(),
      build: 'Next production (no profiler)',
      fixture:
        'scripts/archive-ui-fixture.mjs, 125 synthetic stocks; no KIS/DB',
      cpuThrottling: 1,
      network: 'loopback, no throttling',
      warmups,
      samples,
      debounceMs: 275,
      panelObservationMs: 500,
    },
    panels,
    summaries: [1440, 375].map((width) => ({
      width,
      elapsedMs: summary(
        raw.filter((r) => r.viewport.width === width).map((r) => r.elapsedMs),
      ),
      httpMs: summary(
        raw
          .filter((r) => r.viewport.width === width && r.httpMs !== null)
          .map((r) => r.httpMs),
      ),
    })),
    raw,
  };
  const output = path.join(root, '.tools/performance');
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, label + '.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(
    JSON.stringify(
      { output: label + '.json', panels, summaries: report.summaries },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await browser?.close();
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null) return;
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }),
  );
}
