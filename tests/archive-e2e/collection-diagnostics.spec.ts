import { test, expect } from '@playwright/test';
import {
  currentRunId,
  legacyRunId,
  diagnosisFixture,
} from '../../scripts/archive-diagnosis-fixture.mjs';
const historyPath = '**/archive/data/collection-runs',
  issuesPath = '**/archive/data/collection-runs/' + currentRunId + '/issues*';
async function open(page: import('@playwright/test').Page) {
  await page.goto('/archive');
  await page
    .getByRole('button', { name: '수집 이력 열기', exact: true })
    .click();
  await expect(page.getByLabel('수집 실행 선택')).toBeVisible();
}
test.describe('authenticated diagnosis view', () => {
  test.use({
    httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
  });
  test('loads only on demand, strips raw fields and pages bigint diagnosis and target codes', async ({
    page,
    request,
  }) => {
    let calls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/collection-runs')) calls++;
    });
    await page.goto('/archive');
    await expect(
      page.getByRole('button', { name: '수집 이력 열기', exact: true }),
    ).toBeVisible();
    expect(calls).toBe(0);
    const response = await request.get('/archive/data/collection-runs');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('no-store');
    const text = await response.text();
    expect(text).not.toContain('failure_codes');
    expect(text).not.toContain('FIXTURE-DO-NOT-FORWARD');
    await page
      .getByRole('button', { name: '수집 이력 열기', exact: true })
      .click();
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    const diagnosis = page.getByRole('region', { name: '수집 실패 진단' }),
      targets = page.getByRole('region', { name: '수집 대상 스냅샷' });
    await expect(diagnosis.getByRole('listitem')).toHaveCount(50);
    await expect(targets.getByRole('listitem')).toHaveCount(50);
    await expect(targets).toContainText('005930');
    await expect(targets).toContainText('0139F0');
    await expect(diagnosis).toContainText('실행 전체');
    const next = page.waitForRequest(
      (r) =>
        r.url().includes('/issues?') &&
        new URL(r.url()).searchParams.get('after') === '9007199254741042',
    );
    await diagnosis
      .getByRole('button', { name: '진단 더 보기', exact: true })
      .click();
    await next;
    await expect(diagnosis.getByRole('listitem')).toHaveCount(61);
    await targets
      .getByRole('button', { name: '대상 더 보기', exact: true })
      .click();
    await expect(targets.getByRole('listitem')).toHaveCount(61);
    await expect(
      diagnosis.getByRole('button', { name: '진단 더 보기', exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText(
      'FIXTURE-DO-NOT-FORWARD',
    );
  });
  test('distinguishes legacy unknown and missing target snapshots', async ({
    page,
  }) => {
    await open(page);
    await page.getByLabel('수집 실행 선택').selectOption(legacyRunId);
    await expect(
      page.getByRole('region', { name: '수집 실패 진단' }),
    ).toContainText('이전 기록: 실패 원인 분류가 없습니다.');
    await expect(
      page.getByRole('region', { name: '수집 실패 진단' }),
    ).toContainText('005930');
    await expect(
      page.getByRole('region', { name: '수집 대상 스냅샷' }),
    ).toContainText('대상이 0개였다는 뜻이 아닙니다.');
  });
  test('recovers history and independent diagnosis errors without blocking the stock list', async ({
    page,
  }) => {
    let failHistory = true,
      failIssue = true;
    await page.route(historyPath, (route) =>
      failHistory
        ? route.fulfill({ status: 500, body: 'fixture failure' })
        : route.fallback(),
    );
    await page.route(issuesPath, (route) =>
      failIssue
        ? route.fulfill({ status: 500, body: 'fixture failure' })
        : route.fallback(),
    );
    await page.goto('/archive');
    await page
      .getByRole('button', { name: '수집 이력 열기', exact: true })
      .click();
    const panel = page.getByRole('region', { name: '수집 이력 및 실패 진단' });
    await expect(panel.getByRole('alert')).toContainText(
      '수집 기록을 조회하지 못했습니다.',
    );
    await expect(
      page.getByRole('searchbox', { name: '종목명 또는 종목코드' }),
    ).toBeVisible();
    failHistory = false;
    await panel.getByRole('button', { name: '이력 조회 다시 시도' }).click();
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    await expect(
      page
        .getByRole('region', { name: '수집 대상 스냅샷' })
        .getByRole('listitem'),
    ).toHaveCount(50);
    const diagnosis = page.getByRole('region', { name: '수집 실패 진단' });
    await expect(diagnosis.getByRole('alert')).toBeVisible();
    failIssue = false;
    await diagnosis
      .getByRole('button', { name: '진단 조회 다시 시도' })
      .click();
    await expect(diagnosis.getByRole('listitem')).toHaveCount(50);
  });
  test('retains the first page when a later page fails and retries that cursor', async ({
    page,
  }) => {
    let fail = true;
    await page.route(issuesPath, (route) =>
      new URL(route.request().url()).searchParams.get('after') !== '0' && fail
        ? route.fulfill({ status: 500, body: 'fixture failure' })
        : route.fallback(),
    );
    await open(page);
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    const diagnosis = page.getByRole('region', { name: '수집 실패 진단' });
    await expect(diagnosis.getByRole('listitem')).toHaveCount(50);
    await diagnosis
      .getByRole('button', { name: '진단 더 보기', exact: true })
      .click();
    await expect(diagnosis.getByRole('alert')).toContainText('이전 조회 결과');
    await expect(diagnosis.getByRole('listitem')).toHaveCount(50);
    fail = false;
    await diagnosis
      .getByRole('button', { name: '진단 조회 다시 시도' })
      .click();
    await expect(diagnosis.getByRole('listitem')).toHaveCount(61);
  });
  test('cancels a stale selected-run request and keeps the new run diagnosis', async ({
    page,
  }) => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    await page.route(issuesPath, async (route) => {
      await blocked;
      await route
        .fulfill({ json: diagnosisFixture(currentRunId, 'issues') })
        .catch(() => {});
    });
    await open(page);
    const waiting = page.waitForRequest((r) =>
      r.url().includes(currentRunId + '/issues'),
    );
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    await waiting;
    const cancelled = page.waitForEvent('requestfailed', (r) =>
      r.url().includes(currentRunId + '/issues'),
    );
    await page.getByLabel('수집 실행 선택').selectOption(legacyRunId);
    await cancelled;
    release();
    await expect(
      page.getByRole('region', { name: '수집 실패 진단' }),
    ).toContainText('이전 기록:');
    await expect(
      page
        .getByRole('region', { name: '수집 실패 진단' })
        .getByRole('listitem'),
    ).toHaveCount(0);
  });
  test('supports mobile Escape focus return, cleanup and no persisted diagnosis', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await open(page);
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    await expect(
      page
        .getByRole('region', { name: '수집 실패 진단' })
        .getByRole('listitem'),
    ).toHaveCount(50);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    await page.route(issuesPath, async (route) => {
      await blocked;
      await route
        .fulfill({ json: diagnosisFixture(currentRunId, 'issues') })
        .catch(() => {});
    });
    const refresh = page.waitForRequest((r) =>
      r.url().includes(currentRunId + '/issues'),
    );
    await page.getByRole('button', { name: '진단 새로고침' }).click();
    await refresh;
    await page.getByLabel('수집 실행 선택').focus();
    const cancelled = page.waitForEvent('requestfailed', (r) =>
      r.url().includes(currentRunId + '/issues'),
    );
    await page.keyboard.press('Escape');
    await cancelled;
    release();
    const toggle = page.getByRole('button', {
      name: '수집 이력 열기',
      exact: true,
    });
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(
      page.getByRole('region', { name: '수집 실패 진단' }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          Object.values(localStorage).join('') +
          Object.values(sessionStorage).join(''),
      ),
    ).not.toContain(currentRunId);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await toggle.click();
    await expect(page.getByLabel('수집 실행 선택')).toHaveValue('');
  });
  test('handles empty history, cached refresh failure and authentication expiry', async ({
    page,
  }) => {
    let mode = 'empty';
    await page.route(historyPath, (route) =>
      mode === 'empty'
        ? route.fulfill({ json: [] })
        : mode === 'failed'
          ? route.fulfill({ status: 401, body: 'unauthorized' })
          : route.fallback(),
    );
    await page.goto('/archive');
    await page
      .getByRole('button', { name: '수집 이력 열기', exact: true })
      .click();
    const panel = page.getByRole('region', { name: '수집 이력 및 실패 진단' });
    await expect(panel).toContainText('저장된 KIS 수집 실행이 없습니다.');
    mode = 'ok';
    await panel.getByRole('button', { name: '수집 이력 새로고침' }).click();
    await page.getByLabel('수집 실행 선택').selectOption(legacyRunId);
    mode = 'failed';
    await panel.getByRole('button', { name: '수집 이력 새로고침' }).click();
    await expect(panel.getByRole('alert')).toContainText('인증이 만료');
    await expect(panel.getByRole('alert')).toContainText('이전 조회 결과');
    await expect(page.getByLabel('수집 실행 선택')).toHaveValue(legacyRunId);
  });
});
test.describe('empty and invalid diagnosis responses', () => {
  test.use({
    httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
  });
  test('distinguishes an empty available snapshot and rejects a wrong source', async ({
    page,
  }) => {
    let bad = false;
    await page.route(issuesPath, (route) =>
      route.fulfill({
        json: bad
          ? {
              ...diagnosisFixture(currentRunId, 'issues'),
              source: 'fixture',
              raw: 'SECRET',
            }
          : {
              ...diagnosisFixture(currentRunId, 'issues'),
              items: [],
              total: 0,
              nextCursor: null,
            },
      }),
    );
    await page.route(
      '**/archive/data/collection-runs/' + currentRunId + '/targets*',
      (route) =>
        route.fulfill({
          json: {
            runId: currentRunId,
            available: true,
            items: [],
            total: 0,
            nextCursor: null,
          },
        }),
    );
    await open(page);
    await page.getByLabel('수집 실행 선택').selectOption(currentRunId);
    await expect(
      page.getByRole('region', { name: '수집 대상 스냅샷' }),
    ).toContainText('저장된 대상 스냅샷이 비어 있습니다.');
    const diagnosis = page.getByRole('region', { name: '수집 실패 진단' });
    await expect(diagnosis).toContainText('저장된 진단이 없습니다.');
    bad = true;
    await diagnosis.getByRole('button', { name: '진단 새로고침' }).click();
    await expect(diagnosis.getByRole('alert')).toContainText('이전 조회 결과');
    await expect(diagnosis).not.toContainText('SECRET');
  });
});
test('restricts BFF history to authenticated read-only KIS routes', async ({
  request,
}) => {
  for (const path of [
    'collection-runs',
    'collection-runs/' + currentRunId + '/issues',
    'collection-runs/' + currentRunId + '/targets',
  ])
    expect((await request.get('/archive/data/' + path)).status()).toBe(401);
  expect(
    (
      await request.get('/archive/data/collection-runs?source=fixture')
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.get(
        '/archive/data/collection-runs/' +
          currentRunId +
          '/issues?after=0&after=1',
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.post(
        '/archive/data/collection-runs/' + currentRunId + '/issues',
      )
    ).status(),
  ).toBe(405);
  expect(
    (
      await request.get(
        '/archive/data/collection-runs/' + currentRunId + '/recovery-apply',
      )
    ).status(),
  ).toBe(404);
});
