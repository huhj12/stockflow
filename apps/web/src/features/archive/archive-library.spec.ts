import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  createArchiveLibrary,
  readArchiveLibrary,
  ARCHIVE_LIBRARY_KEY,
} from './archive-library';
afterEach(() => vi.restoreAllMocks());
function memory() {
  let raw: string | null = null,
    fail = false;
  return {
    get raw() {
      return raw;
    },
    set raw(value: string | null) {
      raw = value;
    },
    set fail(value: boolean) {
      fail = value;
    },
    getItem: (key: string) => {
      expect(key).toBe(ARCHIVE_LIBRARY_KEY);
      return raw;
    },
    setItem: (key: string, value: string) => {
      expect(key).toBe(ARCHIVE_LIBRARY_KEY);
      if (fail) throw new Error('quota');
      raw = value;
    },
  };
}
describe('personal archive library', () => {
  it('keeps codes and view times only, deduplicates recents and bounds both lists', async () => {
    const disk = memory(),
      store = createArchiveLibrary(() => disk);
    store.getState().load();
    let time = 100;
    vi.spyOn(Date, 'now').mockImplementation(() => ++time);
    for (let i = 0; i < 25; i++)
      await store.getState().visit(String(i).padStart(6, '0'));
    await store.getState().visit('000000');
    expect(store.getState().recent).toHaveLength(20);
    expect(store.getState().recent[0].code).toBe('000000');
    for (let i = 0; i < 101; i++)
      await store.getState().favorite(String(i).padStart(6, '0'), true);
    expect(store.getState().favorites).toHaveLength(100);
    expect(store.getState().favorites[0]).toBe('000000');
    const saved = JSON.parse(disk.raw!);
    expect(Object.keys(saved).sort()).toEqual([
      'favorites',
      'recent',
      'version',
    ]);
    expect(Object.keys(saved.recent[0]).sort()).toEqual(['code', 'viewedAt']);
  });
  it('replays failed absolute edits on the latest disk state without losing session changes', async () => {
    const disk = memory(),
      store = createArchiveLibrary(() => disk);
    store.getState().load();
    disk.fail = true;
    await store.getState().favorite('005930', true);
    await store.getState().favorite('000660', true);
    await store.getState().favorite('005930', false);
    expect(store.getState().favorites).toEqual(['000660']);
    expect(store.getState().status).toBe('error');
    disk.raw = JSON.stringify({
      version: 1,
      favorites: ['035420'],
      recent: [],
    });
    store.getState().load();
    expect(store.getState().favorites).toEqual(['035420', '000660']);
    disk.fail = false;
    await store.getState().retry();
    expect(readArchiveLibrary(disk.raw).favorites).toEqual([
      '035420',
      '000660',
    ]);
    expect(store.getState().pending).toHaveLength(0);
  });
  it('merges two tabs under a shared lock and reloads removals', async () => {
    const disk = memory();
    let queue = Promise.resolve();
    const lock = (job: () => void) => {
      queue = queue.then(job);
      return queue;
    };
    const a = createArchiveLibrary(() => disk, lock),
      b = createArchiveLibrary(() => disk, lock);
    a.getState().load();
    b.getState().load();
    await Promise.all([
      a.getState().favorite('005930', true),
      b.getState().favorite('000660', true),
    ]);
    expect(readArchiveLibrary(disk.raw).favorites).toEqual([
      '005930',
      '000660',
    ]);
    await a.getState().favorite('005930', false);
    b.getState().load();
    expect(b.getState().favorites).toEqual(['000660']);
  });
  it('preserves malformed and future data until explicit reset', async () => {
    for (const raw of [
      'broken',
      JSON.stringify({ version: 2, favorites: ['005930'], recent: [] }),
    ]) {
      const disk = memory();
      disk.raw = raw;
      const store = createArchiveLibrary(() => disk);
      store.getState().load();
      expect(['invalid', 'future']).toContain(store.getState().status);
      await store.getState().favorite('000660', true);
      await store.getState().visit('000660');
      expect(disk.raw).toBe(raw);
      await store.getState().reset();
      expect(readArchiveLibrary(disk.raw)).toEqual({
        version: 1,
        favorites: [],
        recent: [],
      });
    }
  });
  it('rejects invalid codes, duplicates and invalid view times', () => {
    for (const value of [
      { version: 1, favorites: ['5930'], recent: [] },
      { version: 1, favorites: ['005930', '005930'], recent: [] },
      { version: 1, favorites: [], recent: [{ code: '005930', viewedAt: -1 }] },
    ])
      expect(() => readArchiveLibrary(JSON.stringify(value))).toThrow();
  });
});

it('keeps an in-flight save distinct from a failed save during a storage event', async () => {
  let raw: string | null = null;
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value;
    },
  };
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = createArchiveLibrary(
    () => storage,
    async (job) => {
      await gate;
      job();
    },
  );
  store.getState().load();
  const saving = store.getState().favorite('005930', true);
  raw = JSON.stringify({ version: 1, favorites: ['000660'], recent: [] });
  store.getState().load();
  expect(store.getState().saving).toBe(true);
  expect(store.getState().status).toBe('ready');
  expect(store.getState().favorites).toEqual(['000660', '005930']);
  release();
  await saving;
  expect(store.getState().pending).toHaveLength(0);
  expect(store.getState().saving).toBe(false);
});

it('replays all failed removals and additions in order at the 100-stock limit', async () => {
  let fail = false;
  let raw = JSON.stringify({
    version: 1,
    favorites: Array.from({ length: 100 }, (_, i) =>
      String(i).padStart(6, '0'),
    ),
    recent: [],
  });
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      if (fail) throw new Error('quota');
      raw = value;
    },
  };
  const store = createArchiveLibrary(() => storage);
  store.getState().load();
  fail = true;
  await store.getState().favorite('000000', false);
  await store.getState().favorite('000100', true);
  await store.getState().favorite('000001', false);
  await store.getState().favorite('000000', true);
  const expected = [...store.getState().favorites];
  expect(expected).toHaveLength(100);
  expect(expected).toContain('000100');
  expect(expected.at(-1)).toBe('000000');
  fail = false;
  await store.getState().retry();
  expect(store.getState().favorites).toEqual(expected);
  expect(readArchiveLibrary(raw).favorites).toEqual(expected);
  expect(store.getState().status).toBe('ready');
});

it('retains old numeric favorites and new uppercase codes in the same v1 format', async () => {
  const disk = memory();
  disk.raw = JSON.stringify({ version: 1, favorites: ['005930'], recent: [] });
  const store = createArchiveLibrary(() => disk);
  store.getState().load();
  await store.getState().favorite('0139F0', true);
  await store.getState().visit('0139F0');
  const saved = readArchiveLibrary(disk.raw);
  expect(saved.favorites).toEqual(['005930', '0139F0']);
  expect(saved.recent[0].code).toBe('0139F0');
});
