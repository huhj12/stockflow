'use client';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchArchiveStock } from './archive-data';
import { FAVORITE_LIMIT, useArchiveLibrary } from './archive-library';
const desktopQuery = '(min-width:1180px)';
function subscribeDesktop(listener: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}
const desktopSnapshot = () => window.matchMedia(desktopQuery).matches;
const serverSnapshot = () => false;
function LibraryRow({
  code,
  selected,
  onSelect,
  remove,
}: {
  code: string;
  selected: string;
  onSelect: (code: string) => void;
  remove?: () => void;
}) {
  const stock = useQuery({
    queryKey: ['private-archive', 'stock', code],
    queryFn: ({ signal }) => fetchArchiveStock(code, signal),
    retry: false,
    gcTime: 0,
  });
  return (
    <li>
      <button
        className="archive-library-select"
        aria-pressed={selected === code}
        onClick={() => onSelect(code)}
      >
        <strong>{stock.data?.name ?? code}</strong>
        <span>{code}</span>
      </button>
      {stock.isPending ? (
        <span>종목명 확인 중</span>
      ) : stock.isError ? (
        <div>
          <span>종목 정보 조회 실패</span>
          <button
            onClick={() => void stock.refetch()}
            aria-label={code + ' 종목 다시 조회'}
          >
            다시 조회
          </button>
        </div>
      ) : !stock.data ? (
        <span>현재 목록에 없는 종목</span>
      ) : null}
      {remove ? (
        <button onClick={remove} aria-label={code + ' 개인 관심종목 삭제'}>
          삭제
        </button>
      ) : null}
    </li>
  );
}
function LibraryContent({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (code: string) => void;
}) {
  const favorites = useArchiveLibrary((s) => s.favorites),
    recent = useArchiveLibrary((s) => s.recent),
    status = useArchiveLibrary((s) => s.status),
    ready = useArchiveLibrary((s) => s.ready),
    retry = useArchiveLibrary((s) => s.retry),
    reset = useArchiveLibrary((s) => s.reset),
    favorite = useArchiveLibrary((s) => s.favorite);
  const saving = useArchiveLibrary((s) => s.saving),
    pending = useArchiveLibrary((s) => s.pending.length);
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="stock-dashboard archive-library">
      <h2>개인 목록</h2>
      <p>개인 저장 일봉 전용 · 이 브라우저에 코드와 조회 시각만 저장합니다.</p>
      {pending > 0 && status === 'ready' ? (
        <p role="status">개인 목록 저장 중입니다.</p>
      ) : null}
      {!ready ? <p role="status">개인 목록을 불러오는 중입니다.</p> : null}
      {status === 'error' ? (
        <div role="alert">
          <p>개인 목록을 저장하지 못했습니다. 이 화면의 변경은 유지됩니다.</p>
          <button disabled={saving} onClick={() => void retry()}>
            개인 목록 저장 재시도
          </button>
        </div>
      ) : status === 'invalid' || status === 'future' ? (
        <div role="alert">
          <p>
            {status === 'future'
              ? '더 최신 형식의 개인 목록입니다. 기존 저장 내용을 보존했습니다.'
              : '개인 목록의 저장 형식을 읽을 수 없습니다. 기존 저장 내용을 보존했습니다.'}
          </p>
          <button onClick={() => void reset()}>개인 목록 초기화</button>
        </div>
      ) : null}
      <section aria-label="개인 관심종목">
        <h3 ref={heading} tabIndex={-1}>
          관심종목 ({favorites.length}/{FAVORITE_LIMIT})
        </h3>
        {favorites.length ? (
          <ul>
            {favorites.map((code) => (
              <LibraryRow
                key={code}
                code={code}
                selected={selected}
                onSelect={onSelect}
                remove={() => {
                  heading.current?.focus();
                  void favorite(code, false);
                }}
              />
            ))}
          </ul>
        ) : (
          <p>등록한 개인 관심종목이 없습니다.</p>
        )}
      </section>
      <section aria-label="최근 본 종목">
        <h3>최근 본 종목</h3>
        {recent.length ? (
          <ol>
            {recent.map((row) => (
              <LibraryRow
                key={row.code}
                code={row.code}
                selected={selected}
                onSelect={onSelect}
              />
            ))}
          </ol>
        ) : (
          <p>최근 본 종목이 없습니다.</p>
        )}
      </section>
    </div>
  );
}
export function ArchivePersonalPanel({
  code,
  onSelect,
  trigger,
}: {
  code: string;
  onSelect: (code: string) => void;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  // CSS-only hiding kept queries alive on mobile. Mount only the visible personal surface.
  // The server snapshot is false so SSR never touches window or starts hidden metadata queries.
  const desktop = useSyncExternalStore(
    subscribeDesktop,
    desktopSnapshot,
    serverSnapshot,
  );
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const selecting = useRef(false);
  useEffect(() => {
    const button = trigger.current;
    if (!button) return;
    const show = () => setOpen(true);
    button.addEventListener('click', show);
    return () => button.removeEventListener('click', show);
  }, [trigger]);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    const media = window.matchMedia(desktopQuery);
    const resize = () => {
      if (media.matches) element.close();
    };
    media.addEventListener('change', resize);
    return () => {
      media.removeEventListener('change', resize);
      if (element.open) element.close();
    };
  }, [open]);
  return (
    <>
      {desktop ? (
        <aside className="archive-personal-desktop" aria-label="개인 패널">
          <LibraryContent selected={code} onSelect={onSelect} />
        </aside>
      ) : null}
      <dialog
        className="archive-personal-dialog"
        aria-label="개인 관심종목과 최근 본 종목"
        ref={dialog}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          // Keep keyboard cycling in the panel instead of moving into browser chrome at its edges.
          const element = event.currentTarget;
          const controls = Array.from(
            element.querySelectorAll<HTMLElement>(
              'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter(
            (control) =>
              control.tabIndex >= 0 && control.getClientRects().length > 0,
          );
          const first = controls[0],
            last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onClose={() => {
          setOpen(false);
          if (selecting.current) {
            document.getElementById('archive-detail')?.focus();
          } else if (!window.matchMedia('(min-width:1180px)').matches) {
            trigger.current?.focus();
          }
          selecting.current = false;
        }}
      >
        {open ? (
          <>
            <button
              className="archive-dialog-close"
              onClick={() => dialog.current?.close()}
            >
              개인 패널 닫기
            </button>
            <LibraryContent
              selected={code}
              onSelect={(next) => {
                selecting.current = true;
                onSelect(next);
                dialog.current?.close();
              }}
            />
          </>
        ) : null}
      </dialog>
    </>
  );
}
