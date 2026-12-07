import { describe, expect, it } from 'vitest';
import { archiveRange } from './archive-period';
import { archiveHref, parseArchiveLocation } from './archive-location';
describe('archive range selection', () => {
  it('uses inclusive calendar windows and the KST 19:00 boundary', () => {
    expect(archiveRange('30', new Date('2026-12-07T09:59:59Z'))).toEqual({
      from: '2026-11-07',
      to: '2026-12-06',
    });
    expect(archiveRange('30', new Date('2026-12-07T10:00:00Z'))).toEqual({
      from: '2026-11-08',
      to: '2026-12-07',
    });
    const year = archiveRange('365', new Date('2026-12-07T10:00:00Z'));
    expect((Date.parse(year.to) - Date.parse(year.from)) / 86400000).toBe(364);
  });
  it('keeps periods in local URLs and rejects unbounded or duplicate values', () => {
    expect(
      archiveHref({ query: '', market: '', code: '005930', days: '365' }),
    ).toBe('/archive?code=005930&days=365');
    for (const raw of ['days=9999', 'days=30&days=365']) {
      const result = parseArchiveLocation(new URLSearchParams(raw));
      expect(result.days).toBe('90');
      expect(result.invalid).toBe(true);
    }
  });
});
