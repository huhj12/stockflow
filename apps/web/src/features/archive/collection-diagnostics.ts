import {
  ARCHIVE_COLLECTION_STATUSES,
  ARCHIVE_FAILURE_CATEGORIES,
  ARCHIVE_FAILURE_STAGES,
  isArchiveRunId,
  isArchiveStockCode,
  type ArchiveCollectionRunRecord,
  type ArchiveDiagnosisPage,
  type ArchiveCollectionIssue,
  type ArchiveTargetPage,
  type ArchiveFailureCategory,
} from '@stockflow/shared';
import { isArchiveDate, isArchiveTime } from './collection-status';
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) >= 0;
function check(v: unknown): asserts v {
  if (!v) throw Error('Invalid collection diagnosis response');
}
const status = (v: unknown) => ARCHIVE_COLLECTION_STATUSES.some((s) => s === v);
export function isIssueCursor(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    /^(0|[1-9][0-9]{0,18})$/.test(v) &&
    BigInt(v) <= 9223372036854775807n
  );
}
export function parseCollectionRuns(v: unknown): ArchiveCollectionRunRecord[] {
  check(Array.isArray(v) && v.length <= 50);
  const seen = new Set<string>();
  return v.map((raw) => {
    check(
      record(raw) &&
        isArchiveRunId(raw.id) &&
        raw.source === 'kis' &&
        status(raw.status) &&
        isArchiveDate(raw.date_from) &&
        isArchiveDate(raw.date_to) &&
        raw.date_from <= raw.date_to &&
        isArchiveTime(raw.started_at) &&
        (raw.finished_at === null || isArchiveTime(raw.finished_at)) &&
        count(raw.attempted) &&
        count(raw.succeeded) &&
        count(raw.rows_written) &&
        count(raw.failedCount),
    );
    const id = raw.id.toLowerCase();
    check(!seen.has(id));
    seen.add(id);
    return {
      id,
      source: 'kis',
      status: raw.status as ArchiveCollectionRunRecord['status'],
      date_from: raw.date_from,
      date_to: raw.date_to,
      started_at: raw.started_at,
      finished_at: raw.finished_at,
      attempted: raw.attempted,
      succeeded: raw.succeeded,
      rows_written: raw.rows_written,
      failedCount: raw.failedCount,
    };
  });
}
function parseIssue(v: unknown): ArchiveCollectionIssue {
  check(
    record(v) &&
      isIssueCursor(v.id) &&
      v.id !== '0' &&
      (v.code === null || isArchiveStockCode(v.code)) &&
      isArchiveDate(v.dateFrom) &&
      isArchiveDate(v.dateTo) &&
      v.dateFrom <= v.dateTo &&
      ARCHIVE_FAILURE_CATEGORIES.some((c) => c === v.category) &&
      ARCHIVE_FAILURE_STAGES.some((s) => s === v.stage) &&
      count(v.attempts) &&
      v.attempts <= 3 &&
      typeof v.retryable === 'boolean' &&
      (v.httpStatus === null ||
        (Number.isInteger(v.httpStatus) &&
          Number(v.httpStatus) >= 100 &&
          Number(v.httpStatus) <= 599)) &&
      isArchiveTime(v.observedAt),
  );
  return {
    id: v.id,
    code: v.code,
    dateFrom: v.dateFrom,
    dateTo: v.dateTo,
    category: v.category as ArchiveCollectionIssue['category'],
    stage: v.stage as ArchiveCollectionIssue['stage'],
    attempts: v.attempts,
    retryable: v.retryable,
    httpStatus: v.httpStatus as number | null,
    observedAt: v.observedAt,
  };
}
export function parseDiagnosisPage(
  v: unknown,
  id: string,
  after = '0',
  limit = 50,
): ArchiveDiagnosisPage {
  check(
    record(v) &&
      isArchiveRunId(v.runId) &&
      v.runId.toLowerCase() === id.toLowerCase() &&
      v.source === 'kis' &&
      status(v.status) &&
      (v.diagnosticsVersion === 0 || v.diagnosticsVersion === 3) &&
      count(v.targetCount) &&
      count(v.total) &&
      Array.isArray(v.items) &&
      v.items.length <= limit &&
      v.total >= v.items.length,
  );
  const items = v.items.map(parseIssue);
  let previous = after;
  for (const issue of items) {
    check(BigInt(issue.id) > BigInt(previous));
    previous = issue.id;
  }
  check(
    v.nextCursor === null ||
      (isIssueCursor(v.nextCursor) &&
        items.length > 0 &&
        v.nextCursor === items.at(-1)?.id),
  );
  let legacyUnknown: ArchiveDiagnosisPage['legacyUnknown'] = null;
  if (v.diagnosticsVersion === 0) {
    check(
      record(v.legacyUnknown) &&
        v.legacyUnknown.category === 'unknown' &&
        Array.isArray(v.legacyUnknown.failedCodes) &&
        v.legacyUnknown.failedCodes.length <= 5000 &&
        v.legacyUnknown.failedCodes.every(isArchiveStockCode),
    );
    legacyUnknown = {
      category: 'unknown',
      failedCodes: [...v.legacyUnknown.failedCodes],
    };
  } else check(v.legacyUnknown === null);
  return {
    source: 'kis',
    runId: v.runId,
    status: v.status as string,
    diagnosticsVersion: v.diagnosticsVersion,
    targetCount: v.targetCount,
    legacyUnknown,
    items,
    total: v.total,
    nextCursor: v.nextCursor as string | null,
  };
}
export function parseTargetPage(
  v: unknown,
  id: string,
  after = '',
  limit = 50,
): ArchiveTargetPage {
  check(
    record(v) &&
      isArchiveRunId(v.runId) &&
      v.runId.toLowerCase() === id.toLowerCase() &&
      typeof v.available === 'boolean' &&
      count(v.total) &&
      Array.isArray(v.items) &&
      v.items.length <= limit &&
      v.total >= v.items.length,
  );
  let previous = after;
  const items = v.items.map((code) => {
    check(isArchiveStockCode(code) && code > previous);
    previous = code;
    return code;
  });
  check(
    v.nextCursor === null ||
      (isArchiveStockCode(v.nextCursor) &&
        items.length > 0 &&
        v.nextCursor === items.at(-1)),
  );
  check(
    v.available ||
      (v.total === 0 && items.length === 0 && v.nextCursor === null),
  );
  return {
    runId: v.runId,
    available: v.available,
    items,
    total: v.total,
    nextCursor: v.nextCursor as string | null,
  };
}
export const failureLabels: Record<ArchiveFailureCategory, string> = {
  network: '네트워크 오류',
  timeout: '요청 시간 초과',
  rate_limit: '호출 한도',
  upstream_unavailable: '공급자 응답 불가',
  authentication: '공급자 인증 오류',
  invalid_response: '응답 형식 오류',
  business_unknown: '공급자 업무 오류',
  database: 'DB 오류',
  configuration: '설정 오류',
  empty_result: '빈 응답 관측',
  unknown: '원인 불명',
  cancelled: '취소 기록',
};
export const stageLabels = {
  token: '토큰 발급',
  fetch: '시세 요청',
  normalize: '데이터 검증',
  write: 'DB 저장',
} as const;
