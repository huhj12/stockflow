import { expect, test } from '@playwright/test';
test('provides a shared keyboard navigation and skip link on public pages', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '본문 바로가기' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#workspace-content')).toBeFocused();
  const nav = page.getByRole('navigation', { name: '주요 메뉴' });
  await expect(nav.getByRole('link', { name: '시장 메뉴' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('link', { name: '관심종목 메뉴' }).click();
  await expect(page).toHaveURL('/watchlist');
  await expect(
    nav.getByRole('link', { name: '관심종목 메뉴' }),
  ).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: '가상 포트폴리오 메뉴' }).click();
  await expect(page).toHaveURL('/portfolio');
  await expect(
    nav.getByRole('link', { name: '가상 포트폴리오 메뉴' }),
  ).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
});
