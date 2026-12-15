import { parseCollectionStatus } from './collection-status';
import type {
  StockCandle,
  ArchiveCatalogStock,
  ArchiveStockPage,
} from '@stockflow/shared';
import { toChartCandles } from '../stocks/utils/chart-candles';
export type ArchiveStock = ArchiveCatalogStock;
export type ArchiveBar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  collectedAt: string;
};
export type ArchiveClose = {
  code: string;
  source: 'kis';
  exchange: 'KRX';
  kind: 'daily-close';
  date: string;
  close: number;
  volume: number;
  collectedAt: string;
};
export class ArchiveApiError extends Error {
  constructor(readonly status: number) {
    super('Private archive request failed');
  }
}
function dateTimestamp(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid trade date');
  const timestamp = Date.parse(date + 'T00:00:00.000Z');
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== date
  )
    throw new Error('Invalid trade date');
  return timestamp;
}
export function archiveCandles(bars: readonly ArchiveBar[]): StockCandle[] {
  const candles = bars.map((bar) => ({
    timestamp: dateTimestamp(bar.date),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
  toChartCandles(candles); // Reuse the chart's OHLCV and duplicate-day contract.
  return candles.sort((a, b) => a.timestamp - b.timestamp);
}
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/archive/data/' + path, {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) throw new ArchiveApiError(response.status);
  return response.json();
}
export async function fetchArchiveStocks(
  query: string,
  market: string,
  signal: AbortSignal,
  after: string | null = null,
) {
  return read<ArchiveStockPage>(
    'stocks?' +
      new URLSearchParams({
        query,
        ...(market ? { market } : {}),
        ...(after ? { after } : {}),
        limit: '50',
      }),
    signal,
  );
}
export async function fetchArchiveStock(code: string, signal: AbortSignal) {
  try {
    const stock = await read<ArchiveStock>('stocks/' + code, signal);
    if (stock.code !== code) throw new Error('Unexpected archive stock');
    return stock;
  } catch (error) {
    if (error instanceof ArchiveApiError && error.status === 404) return null;
    throw error;
  }
}
export async function fetchArchiveDetail(
  code: string,
  signal: AbortSignal,
  range?: { from: string; to: string },
) {
  const [history, quote] = await Promise.all([
    read<{
      code: string;
      source: 'kis';
      exchange: 'KRX';
      adjusted: false;
      items: ArchiveBar[];
      total: number;
    }>(
      'stocks/' +
        code +
        '/candles' +
        (range ? '?' + new URLSearchParams(range) : ''),
      signal,
    ),
    read<ArchiveClose>('stocks/' + code + '/quote', signal).catch((error) => {
      if (error instanceof ArchiveApiError && error.status === 404) return null;
      throw error;
    }),
  ]);
  if (
    history.code !== code ||
    history.source !== 'kis' ||
    history.exchange !== 'KRX' ||
    history.adjusted !== false ||
    (quote &&
      (quote.code !== code ||
        quote.kind !== 'daily-close' ||
        quote.source !== 'kis' ||
        quote.exchange !== 'KRX'))
  )
    throw new Error('Unexpected archive source');
  return { candles: archiveCandles(history.items), quote };
}

export async function fetchArchiveCollectionStatus(signal: AbortSignal) {
  return parseCollectionStatus(
    await read<unknown>('collection-status', signal),
  );
}

export { read as readArchive };
