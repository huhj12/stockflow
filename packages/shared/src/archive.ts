import type { Stock } from './stock';
export const ARCHIVE_CODE_PATTERN = '^[0-9A-Z]{6}$';
export function isArchiveStockCode(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-Z]{6}$/.test(value);
}
export type ArchiveCatalogStock = Stock & {
  metadataSource: string;
  metadataUpdatedAt: string;
  masterAsOf: string | null;
  storedCandleCount: number;
  firstTradeDate: string | null;
  lastTradeDate: string | null;
};
export type ArchiveStockPage = {
  items: ArchiveCatalogStock[];
  total: number;
  limit: number;
  nextCursor: string | null;
  scope: 'stored-catalog';
  source: 'kis' | 'fixture';
};
