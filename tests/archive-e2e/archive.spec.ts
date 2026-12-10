import { expect, test } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
});
test('requires authentication on the page and every data handler', async ({
  request,
}) => {
  for (const path of [
    '/archive',
    '/archive/data/stocks',
    '/archive/data/collection-status',
    '/archive/data/stocks/005930/candles',
  ]) {
    const response = await request.get(path);
    expect(response.status()).toBe(401);
    expect(response.headers()['cache-control']).toContain('no-store');
  }
  const bad = await request.get('/archive', {
    headers: {
      Authorization:
        'Basic ' + Buffer.from('stockflow:wrong').toString('base64'),
    },
  });
  expect(bad.status()).toBe(401);
});
test.describe('authenticated personal workspace', () => {
  test.use({
    httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
  });
  test('searches, renders stored OHLCV, changes stock and disposes the old chart', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto('/archive');
    await page
      .getByRole('searchbox', { name: '종목명 또는 종목코드' })
      .fill('005930');
    const samsung = page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /삼성전자/ });
    await samsung.focus();
    await samsung.press('Enter');
    const detail = page.getByRole('region', { name: '저장 종목 상세' });
    await expect(
      detail.getByRole('heading', { name: '삼성전자' }),
    ).toBeVisible();
    await expect(detail.getByText('102원', { exact: true })).toBeVisible();
    const chart = page.getByRole('img', { name: '일봉 캔들 및 거래량 차트' });
    await expect(chart.locator('canvas').first()).toBeVisible();
    await expect(chart).toHaveAccessibleDescription(/마지막 저장 종가 102원/);
    await expect(detail).toContainText('실시간 현재가가 아닙니다.');
    await expect(detail).not.toContainText('Mock 일봉');
    await detail.getByText('일봉 데이터를 표로 보기').click();
    await expect(
      detail.getByRole('table', { name: '저장 일봉 · 가격 원 · 거래량 주' }),
    ).toContainText('2026-11-27');
    const old = await chart.elementHandle();
    await page.getByRole('button', { name: '종목 목록 보기' }).click();
    await page.getByRole('searchbox').fill('000660');
    await page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /SK하이닉스/ })
      .click();
    await expect(chart).toHaveAccessibleDescription(/202원/);
    expect(
      await old?.evaluate((el) => el.querySelectorAll('canvas').length),
    ).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(375);
  });
  test('filters markets, handles no results, empty history and a retryable error', async ({
    page,
  }) => {
    await page.goto('/archive');
    await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
    await expect(
      page.getByRole('region', { name: '저장 종목 검색' }).getByRole('status'),
    ).toContainText('1개');
    await expect(
      page
        .getByRole('region', { name: '저장 종목 검색' })
        .getByRole('button', { name: /에코프로비엠/ }),
    ).toBeVisible();
    await page.getByRole('searchbox').fill('없는종목');
    await expect(page.getByText('검색 결과가 없습니다.')).toBeVisible();
    await page.getByRole('searchbox').fill('');
    await page.getByRole('combobox', { name: '시장' }).selectOption('');
    await page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /NAVER/ })
      .click();
    await expect(page.getByText('저장된 종가가 없습니다.')).toBeVisible();
    await expect(
      page.getByText('표시할 가격 데이터가 없습니다.'),
    ).toBeVisible();
    let fail = true;
    await page.route('**/archive/data/stocks/005930/candles*', (route) =>
      fail
        ? route.fulfill({ status: 502, json: { message: 'test' } })
        : route.continue(),
    );
    await page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /삼성전자/ })
      .click();
    await expect(
      page.getByRole('region', { name: '저장 종목 상세' }).getByRole('alert'),
    ).toContainText('저장 데이터를 불러오지 못했습니다.');
    fail = false;
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect(page.getByText('102원', { exact: true })).toBeVisible();
  });
  test('blocks write and unrelated endpoints', async ({ request }) => {
    expect((await request.get('/archive/data/collection-runs')).status()).toBe(
      404,
    );
    expect((await request.post('/archive/data/stocks')).status()).toBe(405);
    expect(
      (await request.get('/archive/data/stocks?source=fixture')).status(),
    ).toBe(400);
  });
});
