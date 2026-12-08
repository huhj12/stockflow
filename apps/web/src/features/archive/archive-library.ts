'use client';
import { isArchiveStockCode } from '@stockflow/shared';
import { create } from 'zustand';
import { useEffect } from 'react';
export const ARCHIVE_LIBRARY_KEY = 'stockflow.archive.library.v1';
export const FAVORITE_LIMIT = 100,
  RECENT_LIMIT = 20;
type Library = {
  version: 1;
  favorites: string[];
  recent: { code: string; viewedAt: number }[];
};
type Operation =
  | { kind: 'favorite'; code: string; selected: boolean }
  | { kind: 'visit'; code: string; viewedAt: number };
type Status = 'ready' | 'error' | 'invalid' | 'future';
class LibraryFormatError extends Error {
  constructor(readonly status: 'invalid' | 'future') {
    super(status);
  }
}
const empty = (): Library => ({ version: 1, favorites: [], recent: [] });
const code = (v: unknown): v is string => isArchiveStockCode(v);
export function readArchiveLibrary(raw: string | null): Library {
  if (raw === null) return empty();
  let value;
  try {
    if (raw.length > 50000) throw new Error();
    value = JSON.parse(raw);
  } catch {
    throw new LibraryFormatError('invalid');
  }
  if (value && typeof value.version === 'number' && value.version > 1)
    throw new LibraryFormatError('future');
  if (
    !value ||
    value.version !== 1 ||
    !Array.isArray(value.favorites) ||
    value.favorites.length > FAVORITE_LIMIT ||
    !value.favorites.every(code) ||
    new Set(value.favorites).size !== value.favorites.length ||
    !Array.isArray(value.recent) ||
    value.recent.length > RECENT_LIMIT ||
    !value.recent.every(
      (r: { code: unknown; viewedAt: unknown }) =>
        r &&
        code(r.code) &&
        Number.isSafeInteger(r.viewedAt) &&
        Number(r.viewedAt) >= 0,
    ) ||
    new Set(value.recent.map((r: { code: string }) => r.code)).size !==
      value.recent.length
  )
    throw new LibraryFormatError('invalid');
  return {
    version: 1,
    favorites: [...value.favorites],
    recent: value.recent.map((r: { code: string; viewedAt: number }) => ({
      code: r.code,
      viewedAt: r.viewedAt,
    })),
  };
}
function apply(data: Library, op: Operation): Library {
  if (op.kind === 'favorite')
    return {
      ...data,
      favorites: op.selected
        ? [...new Set([...data.favorites, op.code])].slice(0, FAVORITE_LIMIT)
        : data.favorites.filter((c) => c !== op.code),
    };
  const existing = data.recent.find((r) => r.code === op.code);
  if (existing && existing.viewedAt > op.viewedAt) return data;
  return {
    ...data,
    recent: [
      { code: op.code, viewedAt: op.viewedAt },
      ...data.recent.filter((r) => r.code !== op.code),
    ]
      .sort((a, b) => b.viewedAt - a.viewedAt)
      .slice(0, RECENT_LIMIT),
  };
}
type State = Library & {
  ready: boolean;
  saving: boolean;
  status: Status;
  pending: Operation[];
  load: () => void;
  retry: () => Promise<void>;
  favorite: (code: string, selected: boolean) => Promise<void>;
  visit: (code: string) => Promise<void>;
  reset: () => Promise<void>;
};
type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem'>;
type Lock = (job: () => void) => Promise<void>;
export function createArchiveLibrary(
  storage: StorageAccess,
  lock: Lock = async (job) => job(),
) {
  let flushing: Promise<void> | null = null;
  return create<State>((set, get) => {
    function failure(error: unknown) {
      set({
        ready: true,
        status: error instanceof LibraryFormatError ? error.status : 'error',
      });
    }
    async function flush(): Promise<void> {
      if (flushing) return flushing;
      if (!get().pending.length) {
        get().load();
        return;
      }
      if (['invalid', 'future'].includes(get().status)) return;
      set({ saving: true });
      flushing = lock(() => {
        // Read the latest disk state INSIDE the cross-tab lock. Replay absolute user intents.
        const latest = readArchiveLibrary(
          storage().getItem(ARCHIVE_LIBRARY_KEY),
        );
        const saved = get().pending.reduce(apply, latest);
        storage().setItem(ARCHIVE_LIBRARY_KEY, JSON.stringify(saved));
        set({ ...saved, pending: [], status: 'ready' });
      })
        .catch(failure)
        .finally(() => {
          flushing = null;
          set({ saving: false });
          if (get().pending.length && get().status === 'ready') void flush();
        });
      return flushing;
    }
    function change(op: Operation) {
      if (!get().ready || ['invalid', 'future'].includes(get().status))
        return Promise.resolve();
      set({
        ...apply(get(), op),
        // Capacity and insertion order depend on earlier removals: retain the full journal.
        pending: [...get().pending, op],
      });
      return flush();
    }
    return {
      ...empty(),
      ready: false,
      saving: false,
      status: 'ready',
      pending: [],
      load: () => {
        try {
          const latest = readArchiveLibrary(
            storage().getItem(ARCHIVE_LIBRARY_KEY),
          );
          set({
            ...get().pending.reduce(apply, latest),
            ready: true,
            status: get().pending.length && !get().saving ? 'error' : 'ready',
          });
        } catch (error) {
          failure(error);
        }
      },
      retry: flush,
      favorite: (stockCode, selected) =>
        !code(stockCode) ||
        (selected &&
          !get().favorites.includes(stockCode) &&
          get().favorites.length >= FAVORITE_LIMIT)
          ? Promise.resolve()
          : change({ kind: 'favorite', code: stockCode, selected }),
      visit: (stockCode) =>
        code(stockCode)
          ? change({ kind: 'visit', code: stockCode, viewedAt: Date.now() })
          : Promise.resolve(),
      reset: async () => {
        try {
          await lock(() => {
            const data = empty();
            storage().setItem(ARCHIVE_LIBRARY_KEY, JSON.stringify(data));
            set({ ...data, ready: true, status: 'ready', pending: [] });
          });
        } catch (error) {
          failure(error);
        }
      },
    };
  });
}
export const useArchiveLibrary = createArchiveLibrary(
  () => localStorage,
  (job) =>
    navigator.locks
      ? navigator.locks.request(ARCHIVE_LIBRARY_KEY, job)
      : Promise.resolve().then(job),
);
export function useLoadArchiveLibrary() {
  const load = useArchiveLibrary((s) => s.load);
  useEffect(() => {
    load();
    function sync(event: StorageEvent) {
      if (event.key === ARCHIVE_LIBRARY_KEY || event.key === null) load();
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [load]);
}
