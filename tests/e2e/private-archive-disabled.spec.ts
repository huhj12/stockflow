import { expect, test } from '@playwright/test';
test('public deployment does not expose private archive routes', async ({
  request,
}) => {
  for (const path of [
    '/archive',
    '/archive/data/stocks',
    '/archive/data/collection-status',
    '/archive/data/collection-runs',
    '/archive/data/collection-runs/11111111-1111-4111-8111-111111111111/issues',
    '/archive/data/collection-runs/11111111-1111-4111-8111-111111111111/targets',
    '/archive/data/stocks/005930/candles',
  ])
    expect((await request.get(path)).status()).toBe(404);
});
