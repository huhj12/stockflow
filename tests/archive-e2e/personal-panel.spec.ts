import { expect, test, type Page } from '@playwright/test';
const key = 'stockflow.archive.library.v1';
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
});
const list = (page: Page) =>
  page.getByRole('region', { name: '저장 종목 검색' });
const personal = (page: Page) =>
  page.getByRole('complementary', { name: '개인 패널' });
const detail = (page: Page) =>
  page.getByRole('region', { name: '저장 종목 상세' });
test('persists isolated favorites and unique recents and selects a stock outside the market filter', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    if (!localStorage.getItem('stockflow.watchlist.v1'))
      localStorage.setItem(
        'stockflow.watchlist.v1',
        JSON.stringify({ stockCodes: ['035420'], updatedAt: 1 }),
      );
  });
  await page.goto('/archive?code=005930');
  await detail(page)
    .getByRole('button', { name: '개인 관심종목 등록' })
    .click();
  await list(page)
    .getByRole('button', { name: /SK하이닉스/ })
    .click();
  await detail(page)
    .getByRole('button', { name: '개인 관심종목 등록' })
    .click();
  const recent = personal(page).getByRole('region', { name: '최근 본 종목' });
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
  await personal(page)
    .getByRole('region', { name: '개인 관심종목' })
    .getByRole('button', { name: /삼성전자/ })
    .click();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await expect(recent.getByRole('listitem')).toHaveCount(2);
  await page.reload();
  await expect(
    personal(page)
      .getByRole('region', { name: '개인 관심종목' })
      .getByRole('listitem'),
  ).toHaveCount(2);
  await personal(page)
    .getByRole('region', { name: '개인 관심종목' })
    .getByRole('button', { name: /SK하이닉스/ })
    .waitFor();
  await page.screenshot({
    path: 'test-results/day19-desktop.png',
    fullPage: true,
  });
  await personal(page)
    .getByRole('button', { name: '005930 개인 관심종목 삭제' })
    .click();
  await expect(
    personal(page)
      .getByRole('region', { name: '개인 관심종목' })
      .getByRole('listitem'),
  ).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)!).favorites,
        key,
      ),
    )
    .toEqual(['000660']);
  const saved = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    key,
  );
  expect(saved.favorites).toEqual(['000660']);
  expect(Object.keys(saved).sort()).toEqual(['favorites', 'recent', 'version']);
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('stockflow.watchlist.v1')!).stockCodes,
    ),
  ).toEqual(['035420']);
});
test('keeps failed saves in memory and retries without dropping edits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Object.defineProperty(window, 'failPrivateSave', {
      value: true,
      writable: true,
    });
    Storage.prototype.setItem = function (k, v) {
      if (
        k === 'stockflow.archive.library.v1' &&
        Reflect.get(window, 'failPrivateSave')
      )
        throw new Error('test-only');
      return original.call(this, k, v);
    };
  });
  await page.goto('/archive?code=005930');
  await detail(page)
    .getByRole('button', { name: '개인 관심종목 등록' })
    .click();
  await expect(personal(page).getByRole('alert')).toContainText(
    '이 화면의 변경은 유지됩니다.',
  );
  await list(page)
    .getByRole('button', { name: /SK하이닉스/ })
    .click();
  await detail(page)
    .getByRole('button', { name: '개인 관심종목 등록' })
    .click();
  await expect(
    personal(page).getByRole('button', { name: '개인 목록 저장 재시도' }),
  ).toBeEnabled();
  await page.evaluate(() => Reflect.set(window, 'failPrivateSave', false));
  await personal(page)
    .getByRole('button', { name: '개인 목록 저장 재시도' })
    .click();
  await expect(personal(page).getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(
    personal(page)
      .getByRole('region', { name: '개인 관심종목' })
      .getByRole('listitem'),
  ).toHaveCount(2);
});
test('preserves broken data until the user resets the private list', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('stockflow.archive.library.v1', 'broken');
      sessionStorage.setItem('seeded', '1');
    }
  });
  await page.goto('/archive?code=005930');
  await expect(personal(page).getByRole('alert')).toContainText(
    '기존 저장 내용을 보존했습니다.',
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(
    'broken',
  );
  await personal(page)
    .getByRole('button', { name: '개인 목록 초기화' })
    .click();
  await detail(page)
    .getByRole('button', { name: '개인 관심종목 등록' })
    .click();
  await expect(
    personal(page)
      .getByRole('region', { name: '개인 관심종목' })
      .getByRole('listitem'),
  ).toHaveCount(1);
});
test('changes bounded periods, restores history and ignores a late response', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/archive?code=005930');
  const period = page.getByRole('combobox', { name: '차트 기간' });
  await expect(
    detail(page).getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 3개');
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = false;
  await page.route('**/archive/data/stocks/005930/candles?*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('from') === '2026-11-07') {
      pending = true;
      await gate;
    }
    await route.continue().catch(() => {});
  });
  await period.selectOption('30');
  await expect.poll(() => pending).toBe(true);
  await period.selectOption('365');
  await expect(
    detail(page).getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 4개');
  release();
  await expect(
    detail(page).getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 4개');
  await page.reload();
  await expect(period).toHaveValue('365');
  await page.goBack();
  await expect(period).toHaveValue('30');
});
test('distinguishes an empty period from a stock without stored daily bars', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/archive/data/stocks/005930/candles?*', (route) =>
    route.fulfill({
      json: {
        code: '005930',
        source: 'kis',
        exchange: 'KRX',
        adjusted: false,
        items: [],
        total: 0,
      },
    }),
  );
  await page.goto('/archive?code=005930');
  await expect(detail(page)).toContainText(
    '선택 기간에 저장된 일봉이 없습니다.',
  );
  await list(page).getByRole('button', { name: /NAVER/ }).click();
  await expect(detail(page)).toContainText('이 종목은 저장된 일봉이 없습니다.');
});
test('opens the mobile dialog, returns focus on Escape and selects a recent stock', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto('/archive?code=005930');
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  const trigger = page.getByRole('button', { name: '개인 목록 열기' });
  await trigger.click();
  const dialog = page.getByRole('dialog', {
    name: '개인 관심종목과 최근 본 종목',
  });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('region', { name: '최근 본 종목' })
    .getByRole('button', { name: /삼성전자/ })
    .waitFor();
  await page.screenshot({
    path: 'test-results/day19-mobile.png',
    fullPage: true,
  });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog
    .getByRole('region', { name: '최근 본 종목' })
    .getByRole('button', { name: /삼성전자/ })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('#archive-detail')).toBeFocused();
});

test('synchronizes independent favorite edits across two tabs', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/archive?code=005930');
  const other = await context.newPage();
  try {
    await other.setViewportSize({ width: 1440, height: 1000 });
    await other.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
    await other.goto('/archive?code=000660');
    await Promise.all([
      detail(page).getByRole('button', { name: '개인 관심종목 등록' }).click(),
      detail(other).getByRole('button', { name: '개인 관심종목 등록' }).click(),
    ]);
    for (const tab of [page, other])
      await expect(
        personal(tab)
          .getByRole('region', { name: '개인 관심종목' })
          .getByRole('listitem'),
      ).toHaveCount(2);
    await personal(page)
      .getByRole('button', { name: '005930 개인 관심종목 삭제' })
      .click();
    await expect(
      personal(other)
        .getByRole('region', { name: '개인 관심종목' })
        .getByRole('listitem'),
    ).toHaveCount(1);
  } finally {
    await other.close();
  }
});
test('retains a saved code through a metadata error and retries its label', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'stockflow.archive.library.v1',
      JSON.stringify({ version: 1, favorites: ['005930'], recent: [] }),
    ),
  );
  let fail = true;
  await page.route('**/archive/data/stocks?query=005930', (route) =>
    fail
      ? route.fulfill({ status: 502, json: { message: 'test' } })
      : route.continue(),
  );
  await page.goto('/archive?market=KOSDAQ');
  const favorites = personal(page).getByRole('region', {
    name: '개인 관심종목',
  });
  await expect(favorites).toContainText('종목 정보 조회 실패');
  fail = false;
  await favorites
    .getByRole('button', { name: '005930 종목 다시 조회' })
    .click();
  await expect(
    favorites.getByRole('button', { name: /삼성전자/ }),
  ).toBeVisible();
});
test('does not overwrite a newer storage version', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() =>
    localStorage.setItem(
      'stockflow.archive.library.v1',
      JSON.stringify({ version: 2, favorites: ['005930'], recent: [] }),
    ),
  );
  await page.goto('/archive?code=000660');
  await expect(personal(page).getByRole('alert')).toContainText('더 최신 형식');
  await expect(
    detail(page).getByRole('button', { name: '개인 관심종목 등록' }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)!).version,
      key,
    ),
  ).toBe(2);
});

test('does not label available history as uncollected when the latest-close request is empty', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/archive/data/stocks/005930/quote', (route) =>
    route.fulfill({ status: 404, json: { message: 'No stored daily close' } }),
  );
  await page.goto('/archive?code=005930');
  await expect(
    detail(page).getByRole('status', { name: '저장 일봉 개수' }),
  ).toHaveText('저장 일봉 3개');
  await expect(
    detail(page).getByText('이 종목은 저장된 일봉이 없습니다.', {
      exact: true,
    }),
  ).toHaveCount(0);
});
