import { expect, test } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
});
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
const detail = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: '저장 종목 상세' });
test('restores a selected stock outside the filtered list on direct entry and reload', async ({
  page,
}) => {
  await page.goto('/archive?query=에코&market=KOSDAQ&code=005930');
  await expect(page.getByRole('searchbox')).toHaveValue('에코');
  await expect(page.getByRole('combobox', { name: '시장' })).toHaveValue(
    'KOSDAQ',
  );
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /에코프로비엠/ }),
  ).toBeVisible();
  await page.reload();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveValue('에코');
});
test('navigates stock selections and filters back and forward without losing the code', async ({
  page,
}) => {
  await page.goto('/archive');
  await page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /삼성전자/ })
    .click();
  await expect(page).toHaveURL(/code=005930/);
  await page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /SK하이닉스/ })
    .click();
  await expect(page).toHaveURL(/code=000660/);
  await expect(
    detail(page).getByRole('heading', { name: 'SK하이닉스' }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await page.goForward();
  await expect(
    detail(page).getByRole('heading', { name: 'SK하이닉스' }),
  ).toBeVisible();
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
  await expect(page).toHaveURL(/market=KOSDAQ/);
  await expect(
    detail(page).getByRole('heading', { name: 'SK하이닉스' }),
  ).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('combobox', { name: '시장' })).toHaveValue('');
  await expect(page).toHaveURL(/code=000660/);
});
test('keeps input focus through debounce and cancels an uncommitted draft on history navigation', async ({
  page,
}) => {
  await page.goto('/archive?query=삼성&code=005930');
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSPI');
  const input = page.getByRole('searchbox');
  await input.fill('SK');
  await expect(page).toHaveURL(/query=SK/);
  await expect(input).toBeFocused();
  await input.press('End');
  await input.press('Backspace');
  await expect(page).toHaveURL(/query=S&/);
  await expect(input).toBeFocused();
  await input.fill('취소할검색어');
  await page.goBack();
  await expect(input).toHaveValue('삼성');
  await expect(page).toHaveURL(/query=%EC%82%BC%EC%84%B1&code=005930/);
  await page.waitForTimeout(350);
  await expect(input).toHaveValue('삼성');
  // Back can change only the market while the committed query stays identical.
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSPI');
  await input.fill('시장뒤로가기취소');
  await page.goBack();
  await expect(input).toHaveValue('삼성');
  await page.waitForTimeout(350);
  await expect(page.getByRole('combobox', { name: '시장' })).toHaveValue('');
  await expect(input).toHaveValue('삼성');
});
test('announces invalid URL conditions and a missing saved stock with recovery', async ({
  page,
}) => {
  await page.goto('/archive?market=INVALID&code=5930');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    '주소의 검색 조건',
  );
  await expect(page.getByRole('combobox', { name: '시장' })).toHaveValue('');
  await page.goto('/archive?code=999999');
  await expect(
    detail(page).getByRole('heading', {
      name: '저장된 종목을 찾을 수 없습니다.',
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: '종목 선택 해제' }).click();
  await expect(page).toHaveURL('/archive');
});
test('switches mobile panels by keyboard and restores the selected panel after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto('/archive');
  const stock = page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /삼성전자/ });
  await stock.focus();
  await stock.press('Enter');
  await expect(page.locator('#archive-detail')).toBeFocused();
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }),
  ).toBeHidden();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '종목 목록 보기' }).click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await expect(detail(page)).toBeHidden();
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
  await page.getByRole('button', { name: '선택 종목 보기' }).click();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await page.reload();
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await page
    .getByRole('img', { name: '일봉 캔들 및 거래량 차트' })
    .locator('canvas')
    .first()
    .waitFor();
  await page.screenshot({
    path: 'test-results/day18-mobile.png',
    fullPage: true,
  });
  await page.setViewportSize({ width: 1200, height: 850 });
  await expect(page.getByRole('searchbox')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    1200,
  );
  await page.screenshot({
    path: 'test-results/day18-desktop.png',
    fullPage: true,
  });
});
test('marks the personal workspace menu and keeps public pages labelled as Mock', async ({
  page,
}) => {
  await page.goto('/archive');
  const nav = page.getByRole('navigation', { name: '주요 메뉴' });
  await expect(
    nav.getByRole('link', { name: '개인 워크스페이스 메뉴' }),
  ).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: '시장 메뉴' }).click();
  await expect(
    page.getByText('데모 · Mock 시세', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: '개인 워크스페이스 메뉴' }),
  ).toHaveCount(0);
});

test('preserves an unfinished search when selecting another stock', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
  await page.goto('/archive?code=005930');
  await expect(
    page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /SK하이닉스/ }),
  ).toBeVisible();
  await page.clock.pauseAt(new Date('2026-12-07T00:00:10Z'));
  const input = page.getByRole('searchbox');
  await input.fill('SK');
  await page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /SK하이닉스/ })
    .click();
  await expect(input).toHaveValue('SK');
  await expect(page).toHaveURL(/code=000660/);
  await page.clock.fastForward(300);
  await expect(page).toHaveURL(/query=SK&code=000660/);
  await expect(input).toHaveValue('SK');
  // The paused clock also controls TanStack Query's notification timer.
  await expect
    .poll(async () => {
      await page.clock.runFor(50);
      return detail(page)
        .getByRole('heading', { name: 'SK하이닉스' })
        .isVisible();
    })
    .toBe(true);
});
test('reopens the same selected stock from the mobile list without adding history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto('/archive?code=005930');
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '종목 목록 보기' }).click();
  const before = await page.evaluate(() => history.length);
  const button = page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /삼성전자/ });
  await button.focus();
  await button.press('Enter');
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await expect(page.locator('#archive-detail')).toBeFocused();
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test('cancels the draft when back changes only the selected code', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
  await page.goto('/archive?code=005930');
  await page
    .getByRole('region', { name: '저장 종목 검색' })
    .getByRole('button', { name: /SK하이닉스/ })
    .click();
  await expect(page).toHaveURL(/code=000660/);
  await page.clock.pauseAt(new Date('2026-12-07T00:00:10Z'));
  const input = page.getByRole('searchbox');
  await input.fill('취소할초안');
  await page.goBack();
  await expect(page).toHaveURL('/archive?code=005930');
  await expect(input).toHaveValue('');
  await page.clock.fastForward(300);
  await expect(page).toHaveURL('/archive?code=005930');
  await expect(
    detail(page).getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
});
