import { describe, expect, it, vi, afterEach } from 'vitest';
import { archiveCandles, fetchArchiveDetail } from './archive-data';
const bar = {
  date: '2026-11-27',
  open: 100,
  high: 120,
  low: 90,
  close: 110,
  volume: 50,
  collectedAt: '2026-11-27T10:10:00Z',
};
afterEach(() => vi.unstubAllGlobals());
describe('stored daily candles', () => {
  it('keeps Korean trade dates and sorts without mutating the response', () => {
    const input = [bar, { ...bar, date: '2026-11-26' }];
    const result = archiveCandles(input);
    expect(
      result.map((row) => new Date(row.timestamp).toISOString().slice(0, 10)),
    ).toEqual(['2026-11-26', '2026-11-27']);
    expect(input[0].date).toBe('2026-11-27');
    expect(result[1].close).toBe(110);
  });
  it('rejects impossible dates, duplicate days and invalid OHLCV', () => {
    for (const input of [
      [{ ...bar, date: '2026-02-30' }],
      [bar, bar],
      [{ ...bar, high: 80 }],
      [{ ...bar, volume: -1 }],
    ])
      expect(() => archiveCandles(input)).toThrow();
    expect(archiveCandles([])).toEqual([]);
  });
  it('rejects a response for a different stock or data source', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json(
          url.endsWith('/quote')
            ? {
                code: '005930',
                source: 'kis',
                exchange: 'KRX',
                kind: 'daily-close',
              }
            : {
                code: '000660',
                source: 'fixture',
                exchange: 'KRX',
                adjusted: false,
                items: [bar],
              },
        ),
      ),
    );
    await expect(
      fetchArchiveDetail('005930', new AbortController().signal),
    ).rejects.toThrow('Unexpected archive source');
  });
});
