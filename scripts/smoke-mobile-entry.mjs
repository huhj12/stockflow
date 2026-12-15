// Verify the actual browser entry origin, without credentials or private data capture.
import assert from 'node:assert/strict';
import { isIP } from 'node:net';
import { chromium, expect } from '@playwright/test';
let browser;
let phase = 'input';
try {
  const input = new URL(process.env.SMOKE_MOBILE_ORIGIN);
  assert.ok(['http:', 'https:'].includes(input.protocol));
  assert.ok(
    !input.username &&
      !input.password &&
      !input.search &&
      !input.hash &&
      input.pathname === '/',
  );
  const origin = input.origin;
  const address = process.env.SMOKE_RESOLVE_ADDRESS;
  const args = [];
  if (address) {
    assert.ok(isIP(address) === 4 && /^[a-z0-9.-]+$/i.test(input.hostname));
    args.push('--host-resolver-rules=MAP ' + input.hostname + ' ' + address);
  }
  phase = 'browser launch';
  browser = await chromium.launch({ args });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  let external = 0,
    errors = 0;
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      external++;
      return route.abort();
    }
    return route.continue();
  });
  page.on('pageerror', () => errors++);
  const listing = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/stocks',
  );
  phase = 'home listing';
  await page.goto(origin);
  const response = await listing;
  assert.equal(response.status(), 200);
  const payload = await response.json();
  assert.equal(payload.total, 30);
  await expect(
    page.getByRole('link', { name: '삼성전자', exact: true }),
  ).toBeVisible();
  phase = 'stock search';
  const searched = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === '/api/stocks' &&
      url.searchParams.get('query') === '005930'
    );
  });
  await page
    .getByRole('searchbox', { name: '종목명 또는 종목코드' })
    .fill('005930');
  const found = await (await searched).json();
  assert.equal(found.total, 1);
  assert.equal(found.items[0].code, '005930');
  phase = 'stock detail and websocket';
  const connected = page.waitForEvent('websocket', {
    predicate: (s) => new URL(s.url()).searchParams.get('code') === '005930',
  });
  await page.getByRole('link', { name: '삼성전자', exact: true }).click();
  const socket = await connected;
  phase = 'websocket URL';
  const socketUrl = new URL(socket.url());
  assert.equal(socketUrl.host, input.host);
  assert.equal(
    socketUrl.protocol,
    input.protocol === 'https:' ? 'wss:' : 'ws:',
  );
  phase = 'websocket connected';
  await expect(
    page.getByRole('region', { name: 'Mock 현재가' }).getByRole('status'),
  ).toHaveText('모의 시세 연결됨');
  phase = 'chart';
  await expect(
    page
      .getByRole('img', { name: '일봉 캔들 및 거래량 차트' })
      .locator('canvas')
      .first(),
  ).toBeVisible();
  phase = 'return home';
  const closed = socket.waitForEvent('close');
  await page.getByRole('link', { name: '종목 목록으로 돌아가기' }).click();
  await closed;
  for (const path of [
    '/archive',
    '/archive/data/collection-runs',
    '/api/archive/collection-runs',
  ]) {
    phase = 'private auth ' + path;
    const protectedResponse = await page.evaluate(async (path) => {
      const response = await fetch(path, {
        credentials: 'omit',
        cache: 'no-store',
      });
      return {
        status: response.status,
        cache: response.headers.get('cache-control'),
      };
    }, path);
    assert.equal(protectedResponse.status, 401);
    assert.ok(protectedResponse.cache?.includes('no-store'));
  }
  assert.equal(errors, 0);
  assert.equal(external, 0);
  console.log(
    JSON.stringify({
      passed: true,
      catalog: 30,
      search: true,
      chart: true,
      sameOriginApi: true,
      websocket: true,
      privateAuthRequired: true,
      browserErrors: 0,
      externalRequests: 0,
    }),
  );
} catch {
  console.error(
    'Mobile entry smoke failed at ' +
      phase +
      '; response values and private data withheld',
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
}
