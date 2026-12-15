'use client';
import { useRef, useState } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import type { ArchiveCollectionRunRecord } from '@stockflow/shared';
import { ArchiveApiError, readArchive } from './archive-data';
import { archiveTime, collectionStatusLabels } from './collection-status';
import {
  parseCollectionRuns,
  parseDiagnosisPage,
  parseTargetPage,
  failureLabels,
  stageLabels,
} from './collection-diagnostics';
const queryPolicy = { retry: false, gcTime: 0, staleTime: 30000 };
function errorText(error: unknown) {
  return error instanceof ArchiveApiError && error.status === 401
    ? '인증이 만료되었습니다. 페이지를 새로고침해 다시 로그인해 주세요.'
    : error instanceof ArchiveApiError && error.status === 404
      ? '선택한 실행 기록이 없습니다. 이력을 새로고침해 주세요.'
      : '수집 기록을 조회하지 못했습니다.';
}
function QueryNotice({
  pending,
  error,
  previous,
}: {
  pending: boolean;
  error: unknown;
  previous: boolean;
}) {
  return (
    <>
      {pending ? <p role="status">수집 기록을 불러오는 중입니다.</p> : null}
      {error ? (
        <p role="alert">
          {errorText(error)} {previous ? '이전 조회 결과를 표시합니다.' : ''}
        </p>
      ) : null}
    </>
  );
}
type StockSelection = {
  selectedCode: string;
  onSelect: (code: string) => void;
};
function DiagnosisStockButton({
  code,
  selectedCode,
  onSelect,
}: StockSelection & { code: string }) {
  return (
    <button
      type="button"
      aria-label={code + ' 저장 종목 분석'}
      aria-pressed={selectedCode === code}
      aria-controls="archive-detail"
      onClick={() => onSelect(code)}
    >
      {code}
    </button>
  );
}
function RunDiagnosis({
  run,
  ...selection
}: StockSelection & { run: ArchiveCollectionRunRecord }) {
  const issues = useInfiniteQuery({
    queryKey: ['private-archive', 'collection-issues', run.id],
    initialPageParam: '0',
    queryFn: async ({ signal, pageParam }) =>
      parseDiagnosisPage(
        await readArchive<unknown>(
          'collection-runs/' +
            run.id +
            '/issues?' +
            new URLSearchParams({ limit: '50', after: pageParam }),
          signal,
        ),
        run.id,
        pageParam,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    ...queryPolicy,
  });
  const targets = useInfiniteQuery({
    queryKey: ['private-archive', 'collection-targets', run.id],
    initialPageParam: '',
    queryFn: async ({ signal, pageParam }) =>
      parseTargetPage(
        await readArchive<unknown>(
          'collection-runs/' +
            run.id +
            '/targets?' +
            new URLSearchParams({
              limit: '50',
              ...(pageParam ? { after: pageParam } : {}),
            }),
          signal,
        ),
        run.id,
        pageParam,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    ...queryPolicy,
  });
  const diagnosis = issues.data?.pages.at(-1),
    target = targets.data?.pages.at(-1);
  const allIssues = issues.data?.pages.flatMap((p) => p.items) ?? [],
    codes = targets.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="archive-diagnosis">
      <h3>선택한 수집 실행</h3>
      <p>
        {archiveTime(run.started_at)} · {collectionStatusLabels[run.status]}
      </p>
      <dl className="archive-status-facts">
        <div>
          <dt>요청 구간</dt>
          <dd>
            {run.date_from} ~ {run.date_to}
          </dd>
        </div>
        <div>
          <dt>종료 시각(KST)</dt>
          <dd>{archiveTime(run.finished_at)}</dd>
        </div>
        <div>
          <dt>시도 / 성공 / 실패</dt>
          <dd>
            {run.attempted} / {run.succeeded} / {run.failedCount}종목
          </dd>
        </div>
        <div>
          <dt>처리 행 수</dt>
          <dd>{run.rows_written}행</dd>
        </div>
      </dl>
      <p>
        처리 행 수는 새 고유 일봉 수와 다를 수 있습니다. 진행 중·중단은 실행
        기록이며 프로세스 생존 여부를 뜻하지 않습니다.
      </p>
      <section aria-label="수집 대상 스냅샷" aria-busy={targets.isFetching}>
        <h4>수집 대상 스냅샷</h4>
        <QueryNotice
          pending={targets.isPending}
          error={targets.error}
          previous={!!targets.data}
        />
        {targets.isError ? (
          <button
            disabled={targets.isFetching}
            onClick={() =>
              void (targets.isFetchNextPageError
                ? targets.fetchNextPage()
                : targets.refetch())
            }
          >
            대상 조회 다시 시도
          </button>
        ) : null}
        {target ? (
          <>
            <p>
              {target.available
                ? '불러온 대상 ' +
                  codes.length +
                  '개 · 마지막 조회 전체 ' +
                  target.total +
                  '개'
                : '이전 실행은 대상 스냅샷이 없습니다. 대상이 0개였다는 뜻이 아닙니다.'}
            </p>
            {target.available && codes.length === 0 ? (
              <p>저장된 대상 스냅샷이 비어 있습니다.</p>
            ) : null}
            <ul className="archive-target-codes">
              {codes.map((code) => (
                <li key={code}>
                  <DiagnosisStockButton code={code} {...selection} />
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {targets.hasNextPage ? (
          <button
            disabled={targets.isFetching}
            onClick={() => void targets.fetchNextPage()}
          >
            {targets.isFetchingNextPage ? '대상 확인 중' : '대상 더 보기'}
          </button>
        ) : null}
        <button
          disabled={targets.isFetching}
          onClick={() => void targets.refetch()}
        >
          대상 새로고침
        </button>
      </section>
      <section aria-label="수집 실패 진단" aria-busy={issues.isFetching}>
        <h4>수집 실패 진단</h4>
        <QueryNotice
          pending={issues.isPending}
          error={issues.error}
          previous={!!issues.data}
        />
        {issues.isError ? (
          <button
            disabled={issues.isFetching}
            onClick={() =>
              void (issues.isFetchNextPageError
                ? issues.fetchNextPage()
                : issues.refetch())
            }
          >
            진단 조회 다시 시도
          </button>
        ) : null}
        {diagnosis ? (
          <>
            {diagnosis.legacyUnknown ? (
              <p>
                이전 기록: 실패 원인 분류가 없습니다. 기록된 실패 종목:{' '}
                {diagnosis.legacyUnknown.failedCodes.length === 0
                  ? '없음'
                  : Array.from(
                      new Set(diagnosis.legacyUnknown.failedCodes),
                    ).map((code) => (
                      <DiagnosisStockButton
                        key={code}
                        code={code}
                        {...selection}
                      />
                    ))}
                .
              </p>
            ) : null}
            <p>
              불러온 진단 {allIssues.length}건 · 마지막 조회 전체{' '}
              {diagnosis.total}건
            </p>
            {allIssues.length === 0 ? (
              <p>
                저장된 진단이 없습니다. 실패 원인이나 미시도 구간이 없다는
                보장은 아닙니다.
              </p>
            ) : null}
            <ol className="archive-issue-list">
              {allIssues.map((issue) => (
                <li key={issue.id}>
                  <p>
                    <strong>
                      {issue.code ? (
                        <DiagnosisStockButton
                          code={issue.code}
                          {...selection}
                        />
                      ) : (
                        '실행 전체'
                      )}{' '}
                      · {failureLabels[issue.category]}
                    </strong>
                  </p>
                  <p>
                    {issue.dateFrom} ~ {issue.dateTo} ·{' '}
                    {stageLabels[issue.stage]} · 시도 {issue.attempts}회
                  </p>
                  <p>
                    {archiveTime(issue.observedAt)} · 재시도 가능 기록:{' '}
                    {issue.retryable ? '예' : '아니오'}
                    {issue.httpStatus === null
                      ? ''
                      : ' · HTTP ' + issue.httpStatus}
                  </p>
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {issues.hasNextPage ? (
          <button
            disabled={issues.isFetching}
            onClick={() => void issues.fetchNextPage()}
          >
            {issues.isFetchingNextPage ? '진단 확인 중' : '진단 더 보기'}
          </button>
        ) : null}
        <button
          disabled={issues.isFetching}
          onClick={() => void issues.refetch()}
        >
          진단 새로고침
        </button>
        <p>
          빈 응답은 휴장·거래정지를 판정하지 않습니다. 각 페이지는 별도 조회
          시점이며 모든 실패나 미시도 구간을 복원하지 않습니다. 재시도 가능
          표시는 기록된 분류이며 수집 실행 요청이 아닙니다.
        </p>
      </section>
    </div>
  );
}
function CollectionHistory(selection: StockSelection) {
  const [selectedId, setSelectedId] = useState('');
  const history = useQuery({
    queryKey: ['private-archive', 'collection-runs'],
    queryFn: async ({ signal }) =>
      parseCollectionRuns(
        await readArchive<unknown>('collection-runs', signal),
      ),
    ...queryPolicy,
  });
  const selected = history.data?.find((run) => run.id === selectedId);
  return (
    <div>
      <p>최근 KIS 실행 최대 50건 · 시각은 한국 시간(KST)</p>
      <QueryNotice
        pending={history.isPending}
        error={history.error}
        previous={!!history.data}
      />
      <button
        disabled={history.isFetching}
        onClick={() => void history.refetch()}
      >
        {history.isFetching
          ? '이력 확인 중'
          : history.isError
            ? '이력 조회 다시 시도'
            : '수집 이력 새로고침'}
      </button>
      {history.data?.length === 0 ? (
        <p>저장된 KIS 수집 실행이 없습니다.</p>
      ) : null}
      {history.data?.length ? (
        <>
          <label htmlFor="archive-history-selection">수집 실행 선택</label>
          <select
            id="archive-history-selection"
            value={selected?.id ?? ''}
            onChange={(e) => setSelectedId(e.target.value)}
            aria-controls="archive-run-diagnosis"
          >
            <option value="">실행을 선택하세요</option>
            {history.data.map((run, i) => (
              <option key={run.id} value={run.id}>
                {i + 1}. {archiveTime(run.started_at)} ·{' '}
                {collectionStatusLabels[run.status]}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <div id="archive-run-diagnosis">
        {selected ? (
          <RunDiagnosis key={selected.id} run={selected} {...selection} />
        ) : selectedId ? (
          <p role="status">
            선택한 실행이 최근 목록에 없습니다. 다른 실행을 선택해 주세요.
          </p>
        ) : null}
      </div>
    </div>
  );
}
export function ArchiveCollectionHistoryPanel(selection: StockSelection) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <section
      className="stock-dashboard archive-collection-history"
      aria-label="수집 이력 및 실패 진단"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <h2>수집 이력 및 실패 진단</h2>
      <p>
        저장된 기록만 조회합니다. 종목코드를 선택하면 저장 종목 분석으로
        이동합니다. 수집·재수집은 실행하지 않습니다.
      </p>
      <button
        ref={toggle}
        aria-expanded={open}
        aria-controls="archive-collection-history"
        onClick={() => setOpen((value) => !value)}
      >
        {open ? '수집 이력 닫기' : '수집 이력 열기'}
      </button>
      <div id="archive-collection-history" hidden={!open}>
        {open ? <CollectionHistory {...selection} /> : null}
      </div>
    </section>
  );
}
