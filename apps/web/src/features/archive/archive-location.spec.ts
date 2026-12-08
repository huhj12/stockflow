import { describe, expect, it } from 'vitest';
import { archiveHref, parseArchiveLocation } from './archive-location';
describe('workspace URL contract', () => {
  it('preserves the six-digit code, Korean query and market across a URL roundtrip', () => {
    const state = {
      query: ' 삼성전자 ',
      market: 'KOSPI' as const,
      code: '005930',
    };
    const url = new URL(archiveHref(state), 'http://localhost');
    expect(parseArchiveLocation(url.searchParams)).toEqual({
      query: '삼성전자',
      market: 'KOSPI',
      code: '005930',
      days: '90',
      invalid: false,
    });
  });
  it('defaults missing fields and omits empty parameters', () => {
    expect(archiveHref({ query: '', market: '', code: '' })).toBe('/archive');
    expect(parseArchiveLocation(new URLSearchParams())).toEqual({
      query: '',
      market: '',
      code: '',
      days: '90',
      invalid: false,
    });
  });
  it('rejects invalid and repeated fields before requests', () => {
    for (const query of [
      'code=5930',
      'code=javascript:alert(1)',
      'code=005930&code=000660',
      'market=NASDAQ',
      'query=' + 'a'.repeat(101),
    ]) {
      const result = parseArchiveLocation(new URLSearchParams(query));
      expect(result.invalid).toBe(true);
      expect(result.code).toBe('');
      expect(result.market).toBe('');
      expect(result.query).toBe('');
    }
  });
  it('builds only a local allowlisted path and never propagates arbitrary URL fields', () => {
    const state = parseArchiveLocation(
      new URLSearchParams(
        'query=A%26B&code=005930&redirect=https://example.com&password=discard',
      ),
    );
    const href = archiveHref(state);
    expect(href).toBe('/archive?query=A%26B&code=005930');
    expect(href).not.toContain('password');
  });
});

it('restores uppercase alphanumeric selected codes without numeric conversion', () => {
  const url = new URL(
    archiveHref({ query: '', market: '', code: '0139F0' }),
    'http://localhost',
  );
  expect(parseArchiveLocation(url.searchParams).code).toBe('0139F0');
  expect(parseArchiveLocation(new URLSearchParams('code=0139f0')).invalid).toBe(
    true,
  );
});
