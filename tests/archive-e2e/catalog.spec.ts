import { expect, test } from '@playwright/test';
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-07T00:00:00Z') });
  await page.setViewportSize({ width: 1440, height: 1000 });
});
test('loads every registered stock with accurate totals and resets pages on filtering', async ({
  page,
}) => {
  await page.goto('/archive');
  const list = page.getByRole('region', { name: '저장 종목 검색' });
  await expect(list).toContainText('거래소 전체 상장 목록이 아닙니다.');
  await expect(list.getByRole('listitem')).toHaveCount(50);
  await expect(list).toContainText('검색 결과 125개');
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(100);
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(125);
  await expect(
    list.getByRole('button', { name: '종목 더 불러오기' }),
  ).toHaveCount(0);
  await list.getByRole('button', { name: /페이지테스트 119 / }).click();
  await expect(page).toHaveURL(/code=900119/);
  await expect(
    page
      .getByRole('region', { name: '저장 종목 상세' })
      .getByRole('heading', { name: '페이지테스트 119' }),
  ).toBeVisible();
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('검색 결과 1개');
});
test('retains the current page after a next-page error and retries it', async ({
  page,
}) => {
  let fail = true;
  await page.route('**/archive/data/stocks?*', (route) => {
    const url = new URL(route.request().url());
    return fail && url.searchParams.has('after')
      ? route.fulfill({ status: 502, json: { message: 'test-only' } })
      : route.continue();
  });
  await page.goto('/archive');
  const list = page.getByRole('region', { name: '저장 종목 검색' });
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('alert')).toContainText(
    '현재 목록은 유지됩니다.',
  );
  await expect(list.getByRole('listitem')).toHaveCount(50);
  fail = false;
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(100);
  await expect(list.getByRole('alert')).toHaveCount(0);
});
test('restores an alphanumeric stock, chart and private favorites after reload', async ({
  page,
}) => {
  await page.goto('/archive?code=0139F0');
  const detail = page.getByRole('region', { name: '저장 종목 상세' });
  await expect(
    detail.getByRole('heading', { name: '영문코드 테스트종목' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('img', { name: '일봉 캔들 및 거래량 차트' })
      .locator('canvas')
      .first(),
  ).toBeVisible();
  await detail.getByText('종목 메타데이터·저장 범위').click();
  await expect(detail).toContainText('2026-11-27');
  await detail.getByRole('button', { name: '개인 관심종목 등록' }).click();
  // Favorites are persisted under an asynchronous cross-tab lock; reload after the durable write.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(
            localStorage.getItem('stockflow.archive.library.v1') ?? 'null',
          )?.favorites ?? [],
      ),
    )
    .toEqual(['0139F0']);
  await page.reload();
  const panel = page.getByRole('complementary', { name: '개인 패널' });
  await expect(
    panel
      .getByRole('region', { name: '개인 관심종목' })
      .getByRole('button', { name: /영문코드 테스트종목/ }),
  ).toBeVisible();

  await page
    .getByRole('searchbox', { name: '종목명 또는 종목코드' })
    .fill('0139f0');
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }).getByRole('listitem'),
  ).toHaveCount(1);
});
test('shows missing stored history without claiming a trading status', async ({
  page,
}) => {
  await page.goto('/archive?code=035420');
  const detail = page.getByRole('region', { name: '저장 종목 상세' });
  await detail.getByText('종목 메타데이터·저장 범위').click();
  await expect(detail).toContainText('저장 일봉 전체 0개');
  await expect(detail).toContainText('이 종목은 저장된 일봉이 없습니다.');
  await expect(detail).toContainText(
    '거래정지·상장폐지 여부를 판정하지 않습니다.',
  );
});

test('does not append an older query page to a new market result', async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let pending = false;
  await page.route('**/archive/data/stocks?*', async (route) => {
    if (new URL(route.request().url()).searchParams.has('after')) {
      pending = true;
      await gate;
    }
    await route.continue().catch(() => {});
  });
  await page.goto('/archive');
  const list = page.getByRole('region', { name: '저장 종목 검색' });
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect.poll(() => pending).toBe(true);
  await page.getByRole('combobox', { name: '시장' }).selectOption('KOSDAQ');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  release();
  await expect(list).toContainText('검색 결과 1개');
  await expect(list.getByRole('listitem')).toHaveCount(1);
});

test('keeps a newer draft when the preceding search URL acknowledgment arrives late', async ({
  page,
}) => {
  await page.goto('/archive');
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }).getByRole('status'),
  ).toHaveText('검색 결과 125개');
  await page.evaluate(() => {
    const original = window.history.replaceState.bind(window.history);
    let delayed: Parameters<History['replaceState']> | null = null;
    window.history.replaceState = (...args) => {
      if (
        !args[0]?.__NA &&
        !args[0]?._N &&
        String(args[2]).includes('query=005930')
      ) {
        delayed = args;
        Reflect.set(window, 'searchDelayed', true);
        return;
      }
      original(...args);
    };
    Reflect.set(window, 'releaseSearch', () => {
      window.history.replaceState = original;
      if (delayed) original(...delayed);
    });
  });
  const input = page.getByRole('searchbox', { name: '종목명 또는 종목코드' });
  await input.fill('005930');
  await page.clock.runFor(300);
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'searchDelayed')))
    .toBe(true);
  await input.fill('000660');
  await page.evaluate(() => Reflect.get(window, 'releaseSearch')());
  // Wait for the delayed search to render before advancing the new draft timer.
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }).getByRole('status'),
  ).toHaveText('검색 결과 1개');
  await expect(input).toHaveValue('000660');
  await page.clock.runFor(300);
  await expect(page).toHaveURL(/query=000660/);
  await expect(
    page
      .getByRole('region', { name: '저장 종목 검색' })
      .getByRole('button', { name: /SK하이닉스/ }),
  ).toBeVisible();
});

test('keeps a fully loaded catalog visible when background refetch fails and recovers', async ({
  page,
}) => {
  let fail = false;
  await page.route('**/archive/data/stocks?*', (route) =>
    fail
      ? route.fulfill({ status: 502, json: { message: 'test-only' } })
      : route.continue(),
  );
  await page.goto('/archive');
  const list = page.getByRole('region', { name: '저장 종목 검색' });
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(100);
  await list.getByRole('button', { name: '종목 더 불러오기' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(125);
  fail = true;
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    window.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(list.getByRole('alert')).toContainText(
    '목록을 새로 불러오지 못했습니다.',
  );
  await expect(list.getByRole('listitem')).toHaveCount(125);
  await expect(
    list.getByRole('button', { name: '종목 더 불러오기' }),
  ).toHaveCount(0);
  fail = false;
  await list.getByRole('button', { name: '다시 시도', exact: true }).click();
  await expect(list.getByRole('alert')).toHaveCount(0);
  await expect(list.getByRole('listitem')).toHaveCount(125);
});
