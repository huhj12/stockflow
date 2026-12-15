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

export const ARCHIVE_FAILURE_CATEGORIES = [
  'network',
  'timeout',
  'rate_limit',
  'upstream_unavailable',
  'authentication',
  'invalid_response',
  'business_unknown',
  'database',
  'configuration',
  'empty_result',
  'unknown',
  'cancelled',
] as const;
export const ARCHIVE_FAILURE_STAGES = [
  'token',
  'fetch',
  'normalize',
  'write',
] as const;
export type ArchiveFailureCategory =
  (typeof ARCHIVE_FAILURE_CATEGORIES)[number];
export type ArchiveFailureStage = (typeof ARCHIVE_FAILURE_STAGES)[number];
export type ArchiveCollectionIssue = {
  id: string;
  code: string | null;
  dateFrom: string;
  dateTo: string;
  category: ArchiveFailureCategory;
  stage: ArchiveFailureStage;
  attempts: number;
  retryable: boolean;
  httpStatus: number | null;
  observedAt: string;
};
export type ArchiveDiagnosisPage = {
  source: 'kis' | 'fixture';
  runId: string;
  status: string;
  diagnosticsVersion: number;
  targetCount: number;
  legacyUnknown: { category: 'unknown'; failedCodes: string[] } | null;
  items: ArchiveCollectionIssue[];
  total: number;
  nextCursor: string | null;
};

export function isArchiveRunId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
// Existing list transport uses snake_case dates; keep the contract without exposing failure_codes in the BFF.
export type ArchiveCollectionRunRecord = Pick<
  ArchiveCollectionRun,
  'status' | 'attempted' | 'succeeded' | 'failedCount'
> & {
  id: string;
  source: 'kis' | 'fixture';
  date_from: string;
  date_to: string;
  started_at: string;
  finished_at: string | null;
  rows_written: number;
};
export type ArchiveTargetPage = {
  runId: string;
  available: boolean;
  items: string[];
  total: number;
  nextCursor: string | null;
};
