import { describe, expect, it } from 'vitest';
import { isArchiveStockCode } from '@stockflow/shared';
import { parseMaster } from './master';
const item = {
  code: '0139F0',
  name: ' 테스트 ',
  market: 'KOSPI',
  sector: ' 기타 ',
};
const batch = { source: 'kis-master', asOf: '2026-11-27', items: [item] };
describe('private catalog contract', () => {
  it('preserves leading zeros and uppercase alphanumeric codes', () => {
    for (const code of ['005930', '0139F0', '000000'])
      expect(isArchiveStockCode(code)).toBe(true);
    for (const code of [
      '0139f0',
      '5930',
      '0000000',
      5930,
      null,
      '../abc',
      '005930 ',
    ])
      expect(isArchiveStockCode(code)).toBe(false);
  });
  it('validates the complete master before opening a transaction', () => {
    expect(
      parseMaster(batch, new Date('2026-12-07T00:00:00Z')).items[0],
    ).toEqual({ ...item, name: '테스트', sector: '기타' });
    for (const invalid of [
      null,
      { ...batch, source: 'unknown' },
      { ...batch, asOf: '2026-02-30' },
      { ...batch, asOf: '2099-01-01' },
      { ...batch, items: [] },
      { ...batch, items: [item, item] },
      { ...batch, items: [{ ...item, code: '0139f0' }] },
      { ...batch, items: [{ ...item, market: 'NASDAQ' }] },
      { ...batch, items: [{ ...item, name: ' ' }] },
      { ...batch, items: [{ ...item, sector: 'x'.repeat(101) }] },
    ])
      expect(() =>
        parseMaster(invalid, new Date('2026-12-07T00:00:00Z')),
      ).toThrow();
  });
});
