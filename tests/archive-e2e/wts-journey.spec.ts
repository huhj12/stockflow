import { expect, test, type Page } from '@playwright/test';
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-08T00:00:00Z') });
});
const list = (page: Page) =>
  page.getByRole('region', { name: '저장 종목 검색' });
const detail = (page: Page) =>
  page.getByRole('region', { name: '저장 종목 상세' });
const chart = (page: Page) =>
  page.getByRole('img', { name: '일봉 캔들 및 거래량 차트' });

test('completes keyboard search, analysis, favorites, recents, periods and reload as one journey', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/archive');
  const input = page.getByRole('searchbox', { name: '종목명 또는 종목코드' });
  await input.fill('0139F0');
  await expect(list(page).getByRole('listitem')).toHaveCount(1);
  const row = list(page).getByRole('button', { name: /영문코드 테스트종목/ });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(chart(page).locator('canvas').first()).toBeVisible();
  const favorite = detail(page).getByRole('button', {
    name: '개인 관심종목 등록',
  });
  await favorite.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('complementary', { name: '개인 패널' });
  await expect(
    panel.getByRole('region', { name: '개인 관심종목' }).getByRole('listitem'),
  ).toHaveCount(1);
  await detail(page)
    .getByRole('combobox', { name: '차트 기간' })
    .selectOption('365');
  await expect(
    detail(page).getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 4개');
  await input.fill('005930');
  await list(page)
    .getByRole('button', { name: /삼성전자/ })
    .click();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  const recent = panel.getByRole('region', { name: '최근 본 종목' });
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await recent.getByRole('button', { name: /영문코드 테스트종목/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/code=0139F0/);
  await page.reload();
  await expect(
    detail(page).getByRole('heading', { name: '영문코드 테스트종목' }),
  ).toBeVisible();
  await expect(
    detail(page).getByRole('combobox', { name: '차트 기간' }),
  ).toHaveValue('365');
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await expect(detail(page)).toContainText('실시간 현재가가 아닙니다.');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('stockflow.archive.library.v1')!)
            .favorites,
      ),
    )
    .toEqual(['0139F0']);
});

test('does not fetch hidden personal metadata until mobile panel opens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'stockflow.archive.library.v1',
      JSON.stringify({
        version: 1,
        favorites: ['005930', '000660'],
        recent: [],
      }),
    ),
  );
  const requests: string[] = [];
  page.on('request', (r) => {
    if (/\/archive\/data\/stocks\/[0-9A-Z]{6}$/.test(new URL(r.url()).pathname))
      requests.push(r.url());
  });
  await page.goto('/archive');
  await expect(list(page).getByRole('status')).toHaveText('검색 결과 125개');
  await page.clock.runFor(500);
  expect(requests).toHaveLength(0);
  const trigger = page.getByRole('button', { name: '개인 목록 열기' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', {
    name: '개인 관심종목과 최근 본 종목',
  });
  await expect(dialog.getByRole('button', { name: /삼성전자/ })).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: /SK하이닉스/ }),
  ).toBeVisible();
  expect(requests).toHaveLength(2);
  await page.keyboard.press('Shift+Tab');
  expect(
    await dialog.evaluate((el) => el.contains(document.activeElement)),
  ).toBe(true);
  await page.keyboard.press('Tab');
  await expect(
    dialog.getByRole('button', { name: '개인 패널 닫기' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(
    page
      .getByRole('complementary', { name: '개인 패널' })
      .getByRole('button', { name: /삼성전자/ }),
  ).toBeVisible();
});

test('keeps layout and keyboard recovery at 320px and enlarged text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await page.goto('/archive?code=005930');
  await expect(chart(page).locator('canvas').first()).toBeVisible();
  for (const width of [320, 640]) {
    await page.setViewportSize({ width, height: 850 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const trigger = page.getByRole('button', { name: '개인 목록 열기' });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await page.screenshot({
    path: 'test-results/day21-enlarged.png',
    fullPage: true,
  });
});

test('cancels an in-flight period request, destroys canvases and cancels a pending search on exit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    const Native = window.ResizeObserver;
    const active = new Set<ResizeObserver>();
    window.ResizeObserver = class extends Native {
      observe(target: Element, options?: ResizeObserverOptions) {
        super.observe(target, options);
        if (target.classList.contains('stock-chart-canvas')) active.add(this);
      }
      disconnect() {
        active.delete(this);
        super.disconnect();
      }
      unobserve(target: Element) {
        if (target.classList.contains('stock-chart-canvas'))
          active.delete(this);
        super.unobserve(target);
      }
    };
    Reflect.set(window, 'activeChartObservers', () => active.size);
    const original = window.fetch;
    const canceled: string[] = [];
    Reflect.set(window, 'archiveCanceled', canceled);
    window.fetch = (input, init) => {
      const url = String(input);
      if (url.includes('/archive/data/'))
        init?.signal?.addEventListener('abort', () => canceled.push(url), {
          once: true,
        });
      return original(input, init);
    };
  });
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = false;
  let sockets = 0;
  page.on('websocket', () => sockets++);
  await page.goto('/archive?code=005930');
  await expect(chart(page).locator('canvas').first()).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, 'activeChartObservers')()),
    )
    .toBeGreaterThan(0);
  const old = await chart(page).elementHandle();
  await page.route('**/archive/data/stocks/005930/candles?*', async (route) => {
    if (
      new URL(route.request().url()).searchParams.get('from') === '2025-12-08'
    ) {
      pending = true;
      await gate;
    }
    await route.continue().catch(() => {});
  });
  await detail(page)
    .getByRole('combobox', { name: '차트 기간' })
    .selectOption('365');
  await expect.poll(() => pending).toBe(true);
  await page.getByRole('searchbox').fill('미완료 검색');
  await page.getByRole('link', { name: '공개 Mock 화면으로 이동' }).click();
  await expect(page).toHaveURL('/');
  release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Reflect.get(window, 'archiveCanceled').some((url: string) =>
          url.includes('/candles?'),
        ),
      ),
    )
    .toBe(true);
  expect(
    await old?.evaluate((el) => el.querySelectorAll('canvas').length),
  ).toBe(0);
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, 'activeChartObservers')()),
    )
    .toBe(0);
  await page.clock.runFor(1000);
  await expect(page).toHaveURL('/');
  expect(sockets).toBe(0);
});

test('recovers expired private data access without discarding the selected stock', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  let expired = true;
  await page.route('**/archive/data/stocks/005930/quote', (route) =>
    expired
      ? route.fulfill({ status: 401, json: { message: 'fixture-only' } })
      : route.continue(),
  );
  await page.goto('/archive?code=005930');
  await expect(detail(page).getByRole('alert')).toContainText(
    '인증이 만료되었습니다.',
  );
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  expired = false;
  await detail(page).getByRole('button', { name: '다시 시도' }).click();
  await expect(chart(page).locator('canvas').first()).toBeVisible();
  await expect(page).toHaveURL(/code=005930/);
});

test('cancels pending personal metadata on close and can reopen cleanly', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'stockflow.archive.library.v1',
      JSON.stringify({ version: 1, favorites: ['005930'], recent: [] }),
    );
    const original = window.fetch;
    Reflect.set(window, 'personalRequestCanceled', false);
    window.fetch = (input, init) => {
      if (String(input).endsWith('/archive/data/stocks/005930'))
        init?.signal?.addEventListener(
          'abort',
          () => Reflect.set(window, 'personalRequestCanceled', true),
          { once: true },
        );
      return original(input, init);
    };
  });
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = false;
  await page.route('**/archive/data/stocks/005930', async (route) => {
    pending = true;
    await gate;
    await route.continue().catch(() => {});
  });
  await page.goto('/archive');
  await expect(list(page).getByRole('status')).toHaveText('검색 결과 125개');
  const trigger = page.getByRole('button', { name: '개인 목록 열기' });
  await trigger.click();
  await expect.poll(() => pending).toBe(true);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, 'personalRequestCanceled')),
    )
    .toBe(true);
  release();
  await trigger.click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /삼성전자/ }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(
    page
      .getByRole('complementary', { name: '개인 패널' })
      .getByRole('button', { name: /삼성전자/ }),
  ).toBeVisible();
});
