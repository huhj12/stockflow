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

export const ARCHIVE_COLLECTION_STATUSES = [
  'running',
  'success',
  'partial',
  'failed',
  'interrupted',
] as const;
export type ArchiveCollectionRun = {
  status: (typeof ARCHIVE_COLLECTION_STATUSES)[number];
  dateFrom: string;
  dateTo: string;
  startedAt: string;
  finishedAt: string | null;
  attempted: number;
  succeeded: number;
  rowsWritten: number;
  failedCount: number;
};
export type ArchiveCollectionStatus = {
  source: 'kis';
  exchange: 'KRX';
  adjusted: false;
  scope: 'stored-archive';
  checkedAt: string;
  latestRun: ArchiveCollectionRun | null;
  lastSuccessfulRun: ArchiveCollectionRun | null;
  latestStoredDate: string | null;
  lastCollectedAt: string | null;
};
