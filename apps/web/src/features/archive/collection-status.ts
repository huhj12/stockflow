import {
  ARCHIVE_COLLECTION_STATUSES,
  type ArchiveCollectionRun,
  type ArchiveCollectionStatus,
} from '@stockflow/shared';
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const date = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const time = (v: unknown): v is string =>
  typeof v === 'string' &&
  /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v) &&
  Number.isFinite(Date.parse(v));
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
function run(v: unknown): v is ArchiveCollectionRun | null {
  return (
    v === null ||
    (record(v) &&
      ARCHIVE_COLLECTION_STATUSES.some((s) => s === v.status) &&
      date(v.dateFrom) &&
      date(v.dateTo) &&
      v.dateFrom <= v.dateTo &&
      time(v.startedAt) &&
      (v.finishedAt === null || time(v.finishedAt)) &&
      ['attempted', 'succeeded', 'rowsWritten', 'failedCount'].every((k) =>
        count(v[k]),
      ))
  );
}
export function parseCollectionStatus(v: unknown): ArchiveCollectionStatus {
  if (
    !record(v) ||
    v.source !== 'kis' ||
    v.exchange !== 'KRX' ||
    v.adjusted !== false ||
    v.scope !== 'stored-archive' ||
    !time(v.checkedAt) ||
    !run(v.latestRun) ||
    !run(v.lastSuccessfulRun) ||
    (v.lastSuccessfulRun && v.lastSuccessfulRun.status !== 'success') ||
    (v.latestStoredDate !== null && !date(v.latestStoredDate)) ||
    (v.lastCollectedAt !== null && !time(v.lastCollectedAt))
  )
    throw Error('Invalid archive collection status');
  return v as ArchiveCollectionStatus;
}
export const collectionStatusLabels: Record<
  ArchiveCollectionRun['status'],
  string
> = {
  running: '진행 중 기록',
  success: '성공',
  partial: '일부 실패',
  failed: '실패',
  interrupted: '중단 기록',
};
const kst = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});
export function archiveTime(value: string | null) {
  return value ? kst.format(new Date(value)) : '기록 없음';
}

export { date as isArchiveDate, time as isArchiveTime };
