import {
  diagnosisRuns,
  diagnosisFixture,
} from './archive-diagnosis-fixture.mjs';
// Test-only synthetic server. No credentials, KIS requests or operational database access.
import { createServer } from 'node:http';
const port = Number(process.env.ARCHIVE_UI_FIXTURE_PORT ?? 4551);
const stocks = [
  {
    code: '005930',
    name: '삼성전자',
    market: 'KOSPI',
    sector: '반도체',
    metadataSource: 'test-only',
  },
  {
    code: '000660',
    name: 'SK하이닉스',
    market: 'KOSPI',
    sector: '반도체',
    metadataSource: 'test-only',
  },
  {
    code: '035420',
    name: 'NAVER',
    market: 'KOSPI',
    sector: '인터넷',
    metadataSource: 'test-only',
  },
  {
    code: '247540',
    name: '에코프로비엠',
    market: 'KOSDAQ',
    sector: '이차전지',
    metadataSource: 'test-only',
  },
  {
    code: '0139F0',
    name: '영문코드 테스트종목',
    market: 'KOSPI',
    sector: '테스트 전용',
    metadataSource: 'test-only',
  },
  ...Array.from({ length: 120 }, (_, i) => ({
    code: String(900000 + i),
    name: '페이지테스트 ' + i,
    market: 'KOSPI',
    sector: '테스트 전용',
    metadataSource: 'test-only',
  })),
].map((stock) => ({
  ...stock,
  metadataUpdatedAt: '2026-11-27T10:10:00Z',
  masterAsOf: '2026-11-27',
  storedCandleCount: stock.code === '035420' ? 0 : 4,
  firstTradeDate: stock.code === '035420' ? null : '2026-02-01',
  lastTradeDate: stock.code === '035420' ? null : '2026-11-27',
}));
createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(data));
  };
  if (url.pathname === '/health') return send(200, { status: 'ok' });
  if (
    req.headers.authorization !==
    'Basic ' + Buffer.from('stockflow:fixture-ui-only').toString('base64')
  )
    return send(401, { message: 'Unauthorized' });
  if (url.pathname === '/api/archive/collection-runs')
    return send(200, diagnosisRuns);
  const diagnosis = url.pathname.match(
    /^\/api\/archive\/collection-runs\/([a-f0-9-]+)\/(issues|targets)$/i,
  );
  if (diagnosis) {
    const result = diagnosisFixture(
      diagnosis[1],
      diagnosis[2],
      url.searchParams.get('after') ?? '',
      Number(url.searchParams.get('limit') ?? 50),
    );
    return send(result ? 200 : 404, result ?? {});
  }
  if (url.pathname === '/api/archive/collection-status')
    return send(200, {
      source: 'kis',
      exchange: 'KRX',
      adjusted: false,
      scope: 'stored-archive',
      checkedAt: '2026-11-27T10:20:00Z',
      latestRun: {
        status: 'partial',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-27',
        startedAt: '2026-11-27T10:00:00Z',
        finishedAt: '2026-11-27T10:10:00Z',
        attempted: 30,
        succeeded: 29,
        rowsWritten: 580,
        failedCount: 1,
      },
      lastSuccessfulRun: {
        status: 'success',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-26',
        startedAt: '2026-11-26T10:00:00Z',
        finishedAt: '2026-11-26T10:10:00Z',
        attempted: 30,
        succeeded: 30,
        rowsWritten: 600,
        failedCount: 0,
      },
      latestStoredDate: '2026-11-27',
      lastCollectedAt: '2026-11-27T10:10:00Z',
    });
  if (url.pathname === '/api/archive/stocks') {
    const query = url.searchParams.get('query') ?? '';
    const market = url.searchParams.get('market');
    const items = stocks.filter(
      (s) =>
        (s.name.toLowerCase().includes(query.toLowerCase()) ||
          s.code.toLowerCase().includes(query.toLowerCase())) &&
        (!market || s.market === market),
    );
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const after = url.searchParams.get('after') ?? '';
    const sorted = items
      .filter((s) => s.code > after)
      .sort((a, b) => (a.code < b.code ? -1 : 1));
    const page = sorted.slice(0, limit);
    return send(200, {
      items: page,
      total: items.length,
      limit,
      nextCursor: sorted.length > limit ? page.at(-1).code : null,
      scope: 'stored-catalog',
      source: 'kis',
    });
  }
  const exact = url.pathname.match(/^\/api\/archive\/stocks\/([0-9A-Z]{6})$/);
  if (exact) {
    const stock = stocks.find((s) => s.code === exact[1]);
    return send(stock ? 200 : 404, stock ?? {});
  }
  const match = url.pathname.match(
    /^\/api\/archive\/stocks\/([0-9A-Z]{6})\/(quote|candles)$/,
  );
  if (!match) return send(404, {});
  const [, code, kind] = match;
  const empty = code === '035420';
  const price = code === '000660' ? 200 : 100;
  const bars = Array.from({ length: 3 }, (_, index) => ({
    date: '2026-11-' + (25 + index),
    open: price,
    high: price + 20,
    low: price - 10,
    close: price + index,
    volume: 100 + index,
    collectedAt: '2026-11-27T10:10:00Z',
  }));
  if (kind === 'quote')
    return empty
      ? send(404, {})
      : send(200, {
          code,
          source: 'kis',
          exchange: 'KRX',
          kind: 'daily-close',
          ...bars[2],
        });
  const all = [{ ...bars[0], date: '2026-02-01' }, ...bars];
  const from = url.searchParams.get('from'),
    to = url.searchParams.get('to');
  const selected =
    from && to ? all.filter((bar) => bar.date >= from && bar.date <= to) : bars;
  send(200, {
    code,
    source: 'kis',
    exchange: 'KRX',
    adjusted: false,
    items: empty ? [] : selected,
    total: empty ? 0 : selected.length,
  });
}).listen(port, '127.0.0.1');
