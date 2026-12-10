// Read-only verification. Real response values, credentials and screenshots are never logged/saved.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';
const require = createRequire(import.meta.url);
const { isArchiveStockCode } = require('@stockflow/shared');
const ensure = (value, phase) => {
  if (!value) throw new Error('Private smoke failed: ' + phase);
};
function localOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw Error('Invalid smoke origin');
  }
  ensure(
    ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/',
    'local origin',
  );
  return url.origin;
}
export async function findStoredArchiveStock(read) {
  let after = '';
  const visited = new Set();
  for (;;) {
    const catalog = await read(
      '/archive/data/stocks?limit=100' + (after ? '&after=' + after : ''),
    );
    ensure(
      catalog &&
        catalog.scope === 'stored-catalog' &&
        catalog.source === 'kis' &&
        Array.isArray(catalog.items),
      'catalog contract',
    );
    const collected = (stock) =>
      isArchiveStockCode(stock.code) &&
      Number.isInteger(stock.storedCandleCount) &&
      stock.storedCandleCount > 0;
    const stock =
      catalog.items.find((s) => s.code === '005930' && collected(s)) ??
      catalog.items.find(collected);
    if (stock) return stock;
    if (catalog.nextCursor === null) {
      ensure(false, 'stored stock available');
    }
    const next = catalog.nextCursor;
    ensure(
      isArchiveStockCode(next) && next > after && !visited.has(next),
      'catalog cursor',
    );
    visited.add(next);
    after = next;
  }
}
export async function verifyPrivateDeployment({
  origin,
  password,
  now,
  denyExternalRequests = false,
}) {
  const base = localOrigin(origin);
  ensure(typeof password === 'string' && password.length >= 24, 'credentials');
  const headers = {
    Authorization:
      'Basic ' + Buffer.from('stockflow:' + password).toString('base64'),
  };
  const read = async (endpoint) => {
    const r = await fetch(base + endpoint, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    ensure(r.ok, 'authenticated response');
    ensure(r.headers.get('cache-control')?.includes('no-store'), 'no-store');
    return r.json();
  };
  for (const endpoint of ['/archive', '/archive/data/stocks']) {
    const r = await fetch(base + endpoint, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    ensure(r.status === 401, 'anonymous access');
  }
  const stock = await findStoredArchiveStock(read);
  const quote = await read('/archive/data/stocks/' + stock.code + '/quote');
  ensure(
    quote.kind === 'daily-close' &&
      quote.source === 'kis' &&
      quote.exchange === 'KRX' &&
      quote.code === stock.code,
    'stored close contract',
  );
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      httpCredentials: { username: 'stockflow', password },
    });
    let externalRequests = 0;
    if (denyExternalRequests)
      await context.route('**/*', (route) => {
        if (new URL(route.request().url()).origin !== base) {
          externalRequests++;
          return route.abort();
        }
        return route.continue();
      });
    const page = await context.newPage();
    let errors = 0;
    page.on('pageerror', () => errors++);
    if (now) await page.clock.install({ time: now });
    await page.goto(base + '/archive?code=' + stock.code);
    await page
      .getByRole('img', { name: '일봉 캔들 및 거래량 차트' })
      .locator('canvas')
      .first()
      .waitFor();
    const response = page.waitForResponse(
      (r) =>
        r.url().includes('/stocks/' + stock.code + '/candles?') &&
        r.request().method() === 'GET',
    );
    await page.getByRole('combobox', { name: '차트 기간' }).selectOption('365');
    ensure((await response).ok(), 'period response');
    await page
      .getByRole('img', { name: '일봉 캔들 및 거래량 차트' })
      .locator('canvas')
      .first()
      .waitFor();
    ensure(errors === 0, 'browser runtime');
    ensure(externalRequests === 0, 'external request boundary');
    await context.close();
    return {
      status: 'passed',
      unauthenticatedRejected: true,
      noStore: true,
      storedDailyClose: true,
      chart: true,
      period: true,
    };
  } finally {
    await browser?.close();
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(
      JSON.stringify(
        await verifyPrivateDeployment({
          origin: process.env.SMOKE_PRIVATE_WEB_ORIGIN,
          password: process.env.PRIVATE_API_PASSWORD,
        }),
      ),
    );
  } catch {
    console.error(
      'Private deployment verification failed; response values and credentials withheld',
    );
    process.exitCode = 1;
  }
}
