import { describe, it, expect, vi } from 'vitest';
import { findStoredArchiveStock } from './smoke-private-deployment.mjs';
const empty = Array.from({ length: 100 }, (_, i) => ({
  code: String(i).padStart(6, '0'),
  storedCandleCount: 0,
}));
const page = (items, nextCursor, source = 'kis') => ({
  items,
  nextCursor,
  total: 101,
  scope: 'stored-catalog',
  source,
});
describe('deployment smoke catalog selection', () => {
  it('finds collected data beyond the first hundred metadata-only stocks', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(empty, '000099'))
      .mockResolvedValueOnce(
        page([{ code: '005930', storedCandleCount: 3 }], null),
      );
    expect((await findStoredArchiveStock(read)).code).toBe('005930');
    expect(read).toHaveBeenNthCalledWith(
      2,
      '/archive/data/stocks?limit=100&after=000099',
    );
  });
  it('reports unavailable data only after exhausting valid pages', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(empty, '000099'))
      .mockResolvedValueOnce(
        page([{ code: '005930', storedCandleCount: 0 }], null),
      );
    await expect(findStoredArchiveStock(read)).rejects.toThrow(
      'stored stock available',
    );
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('rejects a repeated cursor instead of looping forever', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(empty, '000099'))
      .mockResolvedValueOnce(page([], '000099'));
    await expect(findStoredArchiveStock(read)).rejects.toThrow(
      'catalog cursor',
    );
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('does not mix another data source on a later page', async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(page(empty, '000099'))
      .mockResolvedValueOnce(
        page([{ code: '005930', storedCandleCount: 3 }], null, 'fixture'),
      );
    await expect(findStoredArchiveStock(read)).rejects.toThrow(
      'catalog contract',
    );
  });
});
