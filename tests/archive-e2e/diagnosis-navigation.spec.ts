import { test, expect, type Page } from '@playwright/test';
import {
  currentRunId,
  legacyRunId,
} from '../../scripts/archive-diagnosis-fixture.mjs';
test.use({
  httpCredentials: { username: 'stockflow', password: 'fixture-ui-only' },
});
async function open(page: Page, runId = currentRunId) {
  await page
    .getByRole('button', { name: '수집 이력 열기', exact: true })
    .click();
  await page.getByLabel('수집 실행 선택').selectOption(runId);
}
test('opens an off-filter target with URL context, keyboard focus and browser back', async ({
  page,
}) => {
  await page.goto('/archive?query=삼성&market=KOSPI&code=005930&days=30');
  await open(page);
  const targets = page.getByRole('region', { name: '수집 대상 스냅샷' });
  const button = targets.getByRole('button', {
    name: '0139F0 저장 종목 분석',
    exact: true,
  });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/code=0139F0/);
  const url = new URL(page.url());
  expect(url.searchParams.get('query')).toBe('삼성');
  expect(url.searchParams.get('market')).toBe('KOSPI');
  expect(url.searchParams.get('days')).toBe('30');
  await expect(page.locator('#archive-detail')).toBeFocused();
  await expect(
    page.getByRole('region', { name: '저장 종목 상세' }),
  ).toContainText('영문코드 테스트종목');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('수집 실행 선택')).toHaveValue(currentRunId);
  await expect(page.locator('#archive-run-diagnosis')).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(/code=005930/);
  await expect(
    page
      .getByRole('region', { name: '저장 종목 상세' })
      .getByRole('heading', { name: '삼성전자' }),
  ).toBeVisible();
  await expect(page.getByLabel('수집 실행 선택')).toHaveValue(currentRunId);
});
test('opens issue and legacy codes while run-wide issues remain plain text', async ({
  page,
}) => {
  await page.goto('/archive');
  await open(page);
  const issues = page.getByRole('region', { name: '수집 실패 진단' });
  await expect(issues.getByRole('listitem').first()).toContainText('실행 전체');
  await expect(
    issues.getByRole('listitem').first().getByRole('button'),
  ).toHaveCount(0);
  await issues
    .getByRole('button', { name: '005930 저장 종목 분석', exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/code=005930/);
  await page.getByLabel('수집 실행 선택').selectOption(legacyRunId);
  await issues
    .getByRole('button', { name: '005930 저장 종목 분석', exact: true })
    .click();
  await expect(page.locator('#archive-detail')).toBeFocused();
  await expect(issues).toContainText('실패 원인 분류가 없습니다.');
});
test('reuses detail error retry and missing catalog states without losing diagnostics', async ({
  page,
}) => {
  let fail = true;
  await page.route('**/archive/data/stocks/0139F0', (route) =>
    fail ? route.fulfill({ status: 503, body: '{}' }) : route.fallback(),
  );
  await page.goto('/archive?query=없는검색');
  await open(page);
  const targets = page.getByRole('region', { name: '수집 대상 스냅샷' });
  await targets
    .getByRole('button', { name: '0139F0 저장 종목 분석', exact: true })
    .click();
  const detail = page.getByRole('region', { name: '저장 종목 상세' });
  await expect(detail.getByRole('alert')).toBeVisible();
  fail = false;
  await detail.getByRole('button', { name: '다시 시도', exact: true }).click();
  await expect(detail).toContainText('영문코드 테스트종목');
  await page.route('**/archive/data/stocks/900000', (route) =>
    route.fulfill({ status: 404, body: '{}' }),
  );
  await targets
    .getByRole('button', { name: '900000 저장 종목 분석', exact: true })
    .click();
  await expect(detail).toContainText('저장된 종목을 찾을 수 없습니다.');
  await expect(detail).toContainText('900000');
  await expect(page.getByLabel('수집 실행 선택')).toHaveValue(currentRunId);
});
test('switches the mobile pane and focuses detail even when the same code is selected', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/archive?code=005930');
  await page
    .getByRole('button', { name: '종목 목록 보기', exact: true })
    .click();
  await open(page);
  const target = page
    .getByRole('region', { name: '수집 대상 스냅샷' })
    .getByRole('button', { name: '005930 저장 종목 분석', exact: true });
  await target.click();
  await expect(
    page.getByRole('button', { name: '선택 종목 보기', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#archive-detail')).toBeFocused();
  await expect(
    page.getByRole('region', { name: '저장 종목 상세' }),
  ).toBeVisible();
  await expect(page.getByLabel('수집 실행 선택')).toHaveValue(currentRunId);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
