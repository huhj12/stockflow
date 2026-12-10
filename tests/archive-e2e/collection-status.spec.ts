import { test, expect } from '@playwright/test';
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
const run = {
  status: 'success',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-27',
  startedAt: '2026-11-27T10:00:00Z',
  finishedAt: '2026-11-27T10:10:00Z',
  attempted: 30,
  succeeded: 30,
  rowsWritten: 600,
  failedCount: 0,
};
const data = {
  source: 'kis',
  exchange: 'KRX',
  adjusted: false,
  scope: 'stored-archive',
  checkedAt: '2026-11-27T10:20:00Z',
  latestRun: run,
  lastSuccessfulRun: run,
  latestStoredDate: '2026-11-27',
  lastCollectedAt: '2026-11-27T10:10:00Z',
};
const path = '**/archive/data/collection-status';
test('shows partial collection, separate last success and KST coverage without claiming completeness', async ({
  page,
  request,
}) => {
  await page.goto('/archive');
  const panel = page.getByRole('region', { name: '수집 상태 및 저장 기준일' });
  await expect(panel).toContainText('일부 실패');
  await expect(panel).toContainText('2026-11-27');
  await expect(panel).toContainText('26.');
  await expect(panel).toContainText('19:10:00');
  await panel.getByText('최근 실행 상세', { exact: true }).click();
  await expect(panel).toContainText('실패 1종목');
  await expect(panel).toContainText(
    '모든 종목의 수집 완료나 거래일 누락 여부를 뜻하지 않습니다.',
  );
  const response = await request.get('/archive/data/collection-status');
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(
    (
      await request.get('/archive/data/collection-status?source=fixture')
    ).status(),
  ).toBe(400);
});
for (const [status, label] of [
  ['running', '진행 중 기록'],
  ['failed', '실패'],
  ['interrupted', '중단 기록'],
] as const)
  test(
    'distinguishes ' + status + ' from previous success',
    async ({ page }) => {
      await page.route(path, (route) =>
        route.fulfill({
          json: {
            ...data,
            latestRun: {
              ...run,
              status,
              finishedAt: status === 'running' ? null : run.finishedAt,
            },
          },
        }),
      );
      await page.goto('/archive');
      const panel = page.getByRole('region', {
        name: '수집 상태 및 저장 기준일',
      });
      await expect(panel.getByRole('definition').first()).toHaveText(label);
      await expect(panel).toContainText('마지막 성공 종료');
      await expect(panel).toContainText('19:10:00');
    },
  );
test('loads independently, retries errors and marks cached status after refresh failure', async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let fail = true;
  await page.route(path, async (route) => {
    await gate;
    return fail ? route.fulfill({ status: 502, json: {} }) : route.continue();
  });
  await page.goto('/archive');
  const panel = page.getByRole('region', { name: '수집 상태 및 저장 기준일' });
  await expect(panel.getByRole('status')).toContainText('불러오는 중');
  await expect(
    page.getByRole('region', { name: '저장 종목 검색' }).getByRole('listitem'),
  ).toHaveCount(50);
  release();
  await expect(panel.getByRole('alert')).toContainText('조회하지 못했습니다.');
  fail = false;
  await panel.getByRole('button', { name: '수집 상태 다시 시도' }).click();
  await expect(panel).toContainText('일부 실패');
  fail = true;
  await panel.getByRole('button', { name: '수집 상태 새로고침' }).click();
  await expect(panel.getByRole('alert')).toContainText('이전 조회 결과');
  await expect(panel).toContainText('일부 실패');
  fail = false;
  await panel.getByRole('button', { name: '수집 상태 다시 시도' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
});
test('supports empty records at mobile width and does not retain status in storage', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.route(path, (route) =>
    route.fulfill({
      json: {
        ...data,
        latestRun: null,
        lastSuccessfulRun: null,
        latestStoredDate: null,
        lastCollectedAt: null,
      },
    }),
  );
  await page.goto('/archive');
  const panel = page.getByRole('region', { name: '수집 상태 및 저장 기준일' });
  await expect(panel).toContainText('실행 기록 없음');
  await expect(panel).toContainText('저장 일봉 없음');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(321);
  await panel.getByRole('button', { name: '수집 상태 새로고침' }).focus();
  await page.keyboard.press('Enter');
  await expect(
    panel.getByRole('button', { name: '수집 상태 새로고침' }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() =>
      [...Object.keys(localStorage), ...Object.keys(sessionStorage)].some((k) =>
        /collection-status/.test(k),
      ),
    ),
  ).toBe(false);
});
test('cancels an in-flight status request when leaving the private screen', async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let pending = false,
    aborted = false;
  page.on('requestfailed', (r) => {
    if (r.url().endsWith('/archive/data/collection-status')) aborted = true;
  });
  await page.route(path, async (route) => {
    pending = true;
    await gate;
    await route.continue().catch(() => {});
  });
  try {
    await page.goto('/archive');
    await expect.poll(() => pending).toBe(true);
    await page
      .getByRole('link', { name: '공개 Mock 화면으로 이동', exact: true })
      .click();
    await expect.poll(() => aborted).toBe(true);
  } finally {
    release();
  }
});
