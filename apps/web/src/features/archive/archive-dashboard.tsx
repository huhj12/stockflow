'use client';
import { ArchiveCollectionHistoryPanel } from './archive-collection-history';
import { ArchiveCollectionStatusPanel } from './archive-collection-status';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  archiveHref,
  parseArchiveLocation,
  type ArchiveLocation,
} from './archive-location';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { isArchiveStockCode } from '@stockflow/shared';
import { StockChart } from '../stocks/components/stock-chart';
import {
  ArchiveApiError,
  fetchArchiveDetail,
  fetchArchiveStocks,
  fetchArchiveStock,
  type ArchiveStock,
} from './archive-data';
import { archiveRange, type ArchiveDays } from './archive-period';
import {
  useArchiveLibrary,
  useLoadArchiveLibrary,
  FAVORITE_LIMIT,
} from './archive-library';
import { ArchivePersonalPanel } from './archive-personal-panel';
import './archive.css';
const number = new Intl.NumberFormat('ko-KR');
function Retry({
  error,
  retry,
  message = '저장 데이터를 불러오지 못했습니다.',
}: {
  error: Error;
  retry: () => void;
  message?: string;
}) {
  return (
    <div role="alert">
      <p>
        {error instanceof ArchiveApiError && error.status === 401
          ? '인증이 만료되었습니다. 페이지를 새로고침해 다시 로그인해 주세요.'
          : message}
      </p>
      <button onClick={retry}>다시 시도</button>
    </div>
  );
}
function ArchiveDetail({
  stock,
  days,
}: {
  stock: ArchiveStock;
  days: ArchiveDays;
}) {
  const [openedAt] = useState(() => new Date());
  const range = archiveRange(days, openedAt);
  const favorites = useArchiveLibrary((s) => s.favorites),
    favorite = useArchiveLibrary((s) => s.favorite),
    visit = useArchiveLibrary((s) => s.visit),
    ready = useArchiveLibrary((s) => s.ready),
    status = useArchiveLibrary((s) => s.status);
  const writable = ready && status !== 'invalid' && status !== 'future';
  useEffect(() => {
    if (writable) void visit(stock.code);
  }, [stock.code, visit, writable]);
  const detail = useQuery({
    queryKey: ['private-archive', 'detail', stock.code, range.from, range.to],
    queryFn: ({ signal }) => fetchArchiveDetail(stock.code, signal, range),
    retry: false,
    gcTime: 0,
  });
  return (
    <section
      className="archive-detail stock-dashboard"
      aria-label="저장 종목 상세"
    >
      <p className="eyebrow">
        {stock.market} · {stock.code} · {stock.sector}
      </p>
      <h2>{stock.name}</h2>
      <details>
        <summary>종목 메타데이터·저장 범위</summary>
        <p>
          출처: {stock.metadataSource} · 마스터 기준일:{' '}
          {stock.masterAsOf ?? '미확인'}
        </p>
        <p>DB 메타데이터 갱신: {stock.metadataUpdatedAt ?? '미확인'}</p>
        <p>
          저장 일봉 전체 {stock.storedCandleCount ?? 0}개 ·{' '}
          {stock.firstTradeDate ?? '없음'} ~ {stock.lastTradeDate ?? '없음'}
        </p>
        <p>이 정보만으로 거래정지·상장폐지 여부를 판정하지 않습니다.</p>
      </details>
      <button
        aria-pressed={favorites.includes(stock.code)}
        disabled={
          !writable ||
          (!favorites.includes(stock.code) &&
            favorites.length >= FAVORITE_LIMIT)
        }
        onClick={() =>
          void favorite(stock.code, !favorites.includes(stock.code))
        }
      >
        {favorites.includes(stock.code)
          ? '개인 관심종목 해제'
          : '개인 관심종목 등록'}
      </button>
      <label className="archive-period">
        차트 기간
        <select
          value={days}
          onChange={(event) =>
            navigate({ days: event.target.value as ArchiveDays })
          }
        >
          <option value="30">30일</option>
          <option value="90">90일</option>
          <option value="365">365일</option>
        </select>
      </label>
      <p>
        {range.from} ~ {range.to} · 달력일 기준
      </p>
      {detail.isPending ? (
        <p role="status">저장 일봉을 불러오는 중입니다.</p>
      ) : detail.isError ? (
        <Retry error={detail.error} retry={() => void detail.refetch()} />
      ) : (
        <>
          {detail.data.quote ? (
            <dl className="stock-metrics">
              <div>
                <dt>최신 저장 종가</dt>
                <dd>{number.format(detail.data.quote.close)}원</dd>
              </div>
              <div>
                <dt>거래일</dt>
                <dd>{detail.data.quote.date}</dd>
              </div>
              <div>
                <dt>거래량</dt>
                <dd>{number.format(detail.data.quote.volume)}주</dd>
              </div>
            </dl>
          ) : (
            <p>저장된 종가가 없습니다.</p>
          )}
          {detail.data.quote ? (
            <p>
              수집 시각:{' '}
              {new Date(detail.data.quote.collectedAt).toLocaleString('ko-KR', {
                timeZone: 'Asia/Seoul',
              })}{' '}
              (한국시간)
            </p>
          ) : null}
          <h3>일봉 · 거래량</h3>
          <p>최근 {days}일 구간 · KRX · 원주가 · 실시간 현재가가 아닙니다.</p>
          <p role="status" aria-label="저장 일봉 개수">
            저장 일봉 {detail.data.candles.length}개
          </p>
          {!detail.data.quote && !detail.data.candles.length ? (
            <p>이 종목은 저장된 일봉이 없습니다.</p>
          ) : !detail.data.candles.length ? (
            <p>
              선택 기간에 저장된 일봉이 없습니다. 수집 누락 여부는 현재
              데이터만으로 확정할 수 없습니다.
            </p>
          ) : null}
          <StockChart
            code={stock.code}
            candles={detail.data.candles}
            mode="archive"
          />
          {detail.data.candles.length ? (
            <details>
              <summary>일봉 데이터를 표로 보기</summary>
              <div className="stock-table-scroll">
                <table>
                  <caption>저장 일봉 · 가격 원 · 거래량 주</caption>
                  <thead>
                    <tr>
                      {['거래일', '시가', '고가', '저가', '종가', '거래량'].map(
                        (label) => (
                          <th key={label} scope="col">
                            {label}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.candles.map((bar) => (
                      <tr key={bar.timestamp}>
                        <th scope="row">
                          {new Date(bar.timestamp).toISOString().slice(0, 10)}
                        </th>
                        {[
                          bar.open,
                          bar.high,
                          bar.low,
                          bar.close,
                          bar.volume,
                        ].map((value, index) => (
                          <td key={index}>{number.format(value)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

function navigate(patch: Partial<ArchiveLocation>, replace = false) {
  // Read current URL at commit time: a pending search must not overwrite a newer stock selection.
  const state = parseArchiveLocation(
    new URLSearchParams(window.location.search),
  );
  const href = archiveHref({ ...state, ...patch });
  if (href !== window.location.pathname + window.location.search)
    window.history[replace ? 'replaceState' : 'pushState'](null, '', href);
}
function ArchiveFilters({
  query,
  market,
}: {
  query: string;
  market: ArchiveLocation['market'];
}) {
  const [draft, setDraft] = useState({
    query,
    market,
    input: query,
    commit: null as { query: string; market: ArchiveLocation['market'] } | null,
  });
  // Synchronize external navigation during render without remounting the focused input.
  if (draft.query !== query || draft.market !== market)
    setDraft({
      query,
      market,
      // A delayed acknowledgment of our own search must not erase a newer keystroke.
      input:
        (draft.commit?.query === query && draft.commit.market === market) ||
        draft.input.trim() === query
          ? draft.input
          : query,
      commit: null,
    });
  const input = draft.input;
  const pendingSearch = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    function restore() {
      if (pendingSearch.current !== null) clearTimeout(pendingSearch.current);
      const state = parseArchiveLocation(
        new URLSearchParams(window.location.search),
      );
      setDraft({
        query: state.query,
        market: state.market,
        input: state.query,
        commit: null,
      });
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    if (input.trim() === query) return;
    const timer = setTimeout(() => {
      const current = parseArchiveLocation(
        new URLSearchParams(window.location.search),
      );
      setDraft((draft) => ({
        ...draft,
        commit: { query: input.trim(), market: current.market },
      }));
      navigate({ query: input.trim() }, true);
    }, 275);
    pendingSearch.current = timer;
    return () => {
      clearTimeout(timer);
      pendingSearch.current = null;
    };
  }, [input, query]);
  return (
    <div className="stock-filters">
      <label>
        종목명 또는 종목코드
        <input
          type="search"
          maxLength={100}
          value={input}
          onChange={(event) =>
            setDraft((draft) => ({ ...draft, input: event.target.value }))
          }
        />
      </label>
      <label>
        시장
        <select
          value={market}
          onChange={(event) => {
            const nextMarket = event.target.value as ArchiveLocation['market'];
            setDraft((draft) => ({
              ...draft,
              commit: { query: input.trim(), market: nextMarket },
            }));
            navigate({ market: nextMarket, query: input.trim() });
          }}
        >
          <option value="">전체</option>
          <option>KOSPI</option>
          <option>KOSDAQ</option>
        </select>
      </label>
    </div>
  );
}
function ArchiveSelection({
  code,
  matched,
  days,
}: {
  code: string;
  matched?: ArchiveStock;
  days: ArchiveDays;
}) {
  // A selected stock can be outside the current list filter, including on a pasted URL.
  const metadata = useQuery({
    queryKey: ['private-archive', 'stock', code],
    queryFn: ({ signal }) => fetchArchiveStock(code, signal),
    initialData: matched,
    enabled: !matched,
    gcTime: 0,
    retry: false,
  });
  const stock = matched ?? metadata.data;
  if (stock) return <ArchiveDetail stock={stock} days={days} />;
  return (
    <section
      className="stock-dashboard archive-detail"
      aria-label="저장 종목 상세"
    >
      {metadata.isPending ? (
        <p role="status">선택 종목을 확인하는 중입니다.</p>
      ) : metadata.isError ? (
        <Retry error={metadata.error} retry={() => void metadata.refetch()} />
      ) : (
        <>
          <h2>저장된 종목을 찾을 수 없습니다.</h2>
          <p>종목코드 {code}를 확인해 주세요.</p>
          <button onClick={() => navigate({ code: '' })}>종목 선택 해제</button>
        </>
      )}
    </section>
  );
}
function ArchiveWorkspace({
  location,
}: {
  location: ArchiveLocation & { invalid: boolean };
}) {
  const { query, market, code } = location;
  const days = location.days ?? '90';
  useLoadArchiveLibrary();
  const libraryStatus = useArchiveLibrary((s) => s.status);
  const personalTrigger = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<{ code: string; pane: 'list' | 'detail' }>(
    { code, pane: code ? 'detail' : 'list' },
  );
  if (panel.code !== code) setPanel({ code, pane: code ? 'detail' : 'list' });
  const pane = panel.pane;
  const previousCode = useRef(code);
  const [diagnosisSelection, setDiagnosisSelection] = useState(0);
  useEffect(() => {
    if (diagnosisSelection > 0)
      document.getElementById('archive-detail')?.focus();
  }, [diagnosisSelection]);
  const stocks = useInfiniteQuery({
    queryKey: ['private-archive', 'stock-pages', query, market],
    initialPageParam: null as string | null,
    queryFn: ({ signal, pageParam }) =>
      fetchArchiveStocks(query, market, signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    gcTime: 0,
  });
  const catalogItems = stocks.data?.pages.flatMap((page) => page.items) ?? [];
  const catalogTotal = stocks.data?.pages[0].total ?? 0;
  useEffect(() => {
    const hadSelection = previousCode.current;
    previousCode.current = code;
    if (
      (!code && !hadSelection) ||
      !window.matchMedia('(max-width:760px)').matches
    )
      return;
    const target =
      pane === 'detail'
        ? document.getElementById('archive-detail')
        : document.querySelector<HTMLInputElement>('#archive-list input');
    target?.focus();
  }, [code, pane]);
  const matched = catalogItems.find((stock) => stock.code === code);
  return (
    <main className="archive-workspace">
      <header>
        <p className="eyebrow">StockFlow · 개인용 데이터</p>
        <h1>저장 일봉 워크스페이스</h1>
        <p>
          한국투자증권에서 수집한 본인 분석용 KRX 일봉입니다. 거래일과 수집
          시각을 확인해 주세요.
        </p>
        <Link className="stock-link" href="/">
          공개 Mock 화면으로 이동
        </Link>
      </header>
      <ArchiveCollectionStatusPanel />
      <ArchiveCollectionHistoryPanel
        selectedCode={code}
        onSelect={(next) => {
          navigate({ code: next });
          setPanel({ code: next, pane: 'detail' });
          // Focus after React commits the mobile pane, including reselecting the same code.
          setDiagnosisSelection((value) => value + 1);
        }}
      />
      {libraryStatus !== 'ready' ? (
        <p role="status" className="portfolio-error">
          {libraryStatus === 'error'
            ? '개인 목록을 저장하지 못했습니다. 개인 목록에서 재시도해 주세요.'
            : '개인 목록의 저장 형식을 확인해 주세요. 기존 내용은 보존했습니다.'}
        </p>
      ) : null}
      {location.invalid ? (
        <p role="alert">
          주소의 검색 조건이 올바르지 않습니다. 잘못된 조건은 기본값으로
          표시합니다.
        </p>
      ) : null}
      <div
        className="archive-pane-controls"
        role="group"
        aria-label="모바일 작업 영역"
      >
        <button
          aria-pressed={pane === 'list'}
          aria-controls="archive-list"
          onClick={() => setPanel({ code, pane: 'list' })}
        >
          종목 목록 보기
        </button>
        <button
          aria-pressed={pane === 'detail'}
          aria-controls="archive-detail"
          disabled={!code}
          onClick={() => setPanel({ code, pane: 'detail' })}
        >
          선택 종목 보기
        </button>
      </div>
      <button
        className="archive-personal-trigger"
        ref={personalTrigger}
        aria-haspopup="dialog"
      >
        개인 목록 열기
      </button>
      <div className="archive-grid" data-pane={pane}>
        <section
          id="archive-list"
          className="stock-dashboard archive-list"
          aria-label="저장 종목 검색"
        >
          <h2>종목 탐색</h2>
          <p>DB 등록 종목 · 거래소 전체 상장 목록이 아닙니다.</p>
          <ArchiveFilters query={query} market={market} />
          {stocks.isPending ? (
            <p role="status">저장 종목을 불러오는 중입니다.</p>
          ) : stocks.isError && !stocks.data ? (
            <Retry error={stocks.error} retry={() => void stocks.refetch()} />
          ) : (
            <>
              <p role="status">검색 결과 {catalogTotal}개</p>
              {!catalogItems.length ? (
                <p>검색 결과가 없습니다.</p>
              ) : (
                <ul className="archive-stock-list">
                  {catalogItems.map((stock) => (
                    <li key={stock.code}>
                      <button
                        disabled={!isArchiveStockCode(stock.code)}
                        aria-pressed={code === stock.code}
                        onClick={() => {
                          navigate({ code: stock.code });
                          setPanel({ code, pane: 'detail' });
                        }}
                      >
                        <strong>{stock.name}</strong>
                        <span>
                          {stock.code} · {stock.market}
                          <br />
                          {stock.lastTradeDate
                            ? '최신 저장 ' + stock.lastTradeDate
                            : '저장 일봉 없음'}
                          {!isArchiveStockCode(stock.code)
                            ? ' · 조회 준비 중'
                            : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p>
                불러온 종목 {catalogItems.length}개 / 검색 결과 {catalogTotal}개
              </p>
              {stocks.isRefetchError ? (
                <Retry
                  error={stocks.error}
                  retry={() => void stocks.refetch()}
                  message="목록을 새로 불러오지 못했습니다. 현재 목록은 이전 조회 결과입니다."
                />
              ) : null}
              {stocks.isFetchNextPageError ? (
                <p role="alert">
                  다음 종목 목록을 불러오지 못했습니다. 현재 목록은 유지됩니다.
                </p>
              ) : null}
              {stocks.hasNextPage ? (
                <button
                  disabled={stocks.isFetchingNextPage}
                  onClick={() => void stocks.fetchNextPage()}
                >
                  {stocks.isFetchingNextPage
                    ? '종목 불러오는 중'
                    : '종목 더 불러오기'}
                </button>
              ) : null}
            </>
          )}
        </section>
        <div id="archive-detail" tabIndex={-1}>
          {code ? (
            <ArchiveSelection
              key={code}
              code={code}
              matched={matched}
              days={days}
            />
          ) : (
            <section className="stock-dashboard" aria-label="저장 종목 상세">
              <h2>종목을 선택해 주세요</h2>
              <p>종목 목록에서 선택하면 저장 종가와 일봉 차트가 표시됩니다.</p>
            </section>
          )}
        </div>
        <ArchivePersonalPanel
          code={code}
          trigger={personalTrigger}
          onSelect={(next) => {
            navigate({ code: next });
            setPanel({ code, pane: 'detail' });
          }}
        />
      </div>
    </main>
  );
}
export function ArchiveDashboard() {
  const params = useSearchParams();
  const location = parseArchiveLocation(new URLSearchParams(params.toString()));
  // Only the detail owns a per-code lifecycle; search drafts survive stock changes.
  return <ArchiveWorkspace location={location} />;
}
