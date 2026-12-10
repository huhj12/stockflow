'use client';
import { useQuery } from '@tanstack/react-query';
import { ArchiveApiError, fetchArchiveCollectionStatus } from './archive-data';
import { archiveTime, collectionStatusLabels } from './collection-status';
export function ArchiveCollectionStatusPanel() {
  const status = useQuery({
    queryKey: ['private-archive', 'collection-status'],
    queryFn: ({ signal }) => fetchArchiveCollectionStatus(signal),
    retry: false,
    gcTime: 0,
    staleTime: 30000,
  });
  const data = status.data;
  return (
    <section
      className="stock-dashboard archive-collection-status"
      aria-label="수집 상태 및 저장 기준일"
    >
      <h2>수집 상태 및 저장 기준일</h2>
      <p>DB 전체 KIS · KRX 원주가 일봉 · 시각은 한국 시간(KST)</p>
      {status.isPending ? (
        <p role="status">수집 상태를 불러오는 중입니다.</p>
      ) : null}
      {status.isError ? (
        <div role="alert">
          <p>
            {status.error instanceof ArchiveApiError &&
            status.error.status === 401
              ? '인증이 만료되었습니다. 페이지를 새로고침해 다시 로그인해 주세요.'
              : '수집 상태를 조회하지 못했습니다.'}{' '}
            {data ? '아래 정보는 이전 조회 결과입니다.' : ''}
          </p>
        </div>
      ) : null}
      <button
        disabled={status.isFetching}
        onClick={() => void status.refetch()}
      >
        {status.isFetching
          ? '수집 상태 확인 중'
          : status.isError
            ? '수집 상태 다시 시도'
            : '수집 상태 새로고침'}
      </button>
      {data ? (
        <>
          <dl className="archive-status-facts">
            <div>
              <dt>최근 실행 상태</dt>
              <dd>
                {data.latestRun
                  ? collectionStatusLabels[data.latestRun.status]
                  : '실행 기록 없음'}
              </dd>
            </div>
            <div>
              <dt>마지막 성공 종료</dt>
              <dd>{archiveTime(data.lastSuccessfulRun?.finishedAt ?? null)}</dd>
            </div>
            <div>
              <dt>최신 저장 거래일</dt>
              <dd>{data.latestStoredDate ?? '저장 일봉 없음'}</dd>
            </div>
            <div>
              <dt>마지막 일봉 저장 시각</dt>
              <dd>{archiveTime(data.lastCollectedAt)}</dd>
            </div>
          </dl>
          {data.latestRun ? (
            <details>
              <summary>최근 실행 상세</summary>
              <p>
                요청 구간: {data.latestRun.dateFrom} ~ {data.latestRun.dateTo}
              </p>
              <p>
                시작: {archiveTime(data.latestRun.startedAt)} · 종료:{' '}
                {archiveTime(data.latestRun.finishedAt)}
              </p>
              <p>
                시도 {data.latestRun.attempted}종목 · 성공{' '}
                {data.latestRun.succeeded}종목 · 실패{' '}
                {data.latestRun.failedCount}종목 · 처리{' '}
                {data.latestRun.rowsWritten}행
              </p>
              <p>처리 행 수는 새로 추가된 고유 일봉 수와 다를 수 있습니다.</p>
            </details>
          ) : null}
          <p>조회 기준 시각: {archiveTime(data.checkedAt)}</p>
        </>
      ) : null}
      <p>
        최신 저장 거래일은 일부 저장 종목의 최대 날짜입니다. 모든 종목의 수집
        완료나 거래일 누락 여부를 뜻하지 않습니다. 종목별 저장 범위를 함께
        확인하세요.
      </p>
      <p>
        진행 중·중단 상태는 DB 실행 기록이며 현재 프로세스의 동작 여부를
        보장하지 않습니다. 이 화면에서 수집을 실행하지 않습니다.
      </p>
    </section>
  );
}
