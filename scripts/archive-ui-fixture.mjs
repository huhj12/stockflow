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
];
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
  if (url.pathname === '/api/archive/stocks') {
    const query = url.searchParams.get('query') ?? '';
    const market = url.searchParams.get('market');
    const items = stocks.filter(
      (s) =>
        (s.name.includes(query) || s.code.includes(query)) &&
        (!market || s.market === market),
    );
    return send(200, { items, total: items.length });
  }
  const match = url.pathname.match(
    /^\/api\/archive\/stocks\/(\d{6})\/(quote|candles)$/,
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
  send(200, {
    code,
    source: 'kis',
    exchange: 'KRX',
    adjusted: false,
    items: empty ? [] : bars,
    total: empty ? 0 : 3,
  });
}).listen(port, '127.0.0.1');
