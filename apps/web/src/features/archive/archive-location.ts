import type { Market } from '@stockflow/shared';
export type ArchiveLocation = {
  query: string;
  market: Market | '';
  code: string;
};
export function parseArchiveLocation(params: URLSearchParams) {
  const rawQuery = params.get('query') ?? '';
  const rawMarket = params.get('market') ?? '';
  const rawCode = params.get('code') ?? '';
  const validQuery =
    rawQuery.length <= 100 && params.getAll('query').length <= 1;
  const validMarket =
    ['', 'KOSPI', 'KOSDAQ'].includes(rawMarket) &&
    params.getAll('market').length <= 1;
  const validCode =
    (rawCode === '' || /^[0-9]{6}$/.test(rawCode)) &&
    params.getAll('code').length <= 1;
  const duplicate = ['query', 'market', 'code'].some(
    (key) => params.getAll(key).length > 1,
  );
  return {
    query: validQuery ? rawQuery.trim() : '',
    market: validMarket ? (rawMarket as Market | '') : '',
    code: validCode ? rawCode : '',
    invalid: duplicate || !validQuery || !validMarket || !validCode,
  };
}
export function archiveHref(location: ArchiveLocation) {
  const checked = parseArchiveLocation(new URLSearchParams(location));
  const params = new URLSearchParams();
  if (checked.query) params.set('query', checked.query);
  if (checked.market) params.set('market', checked.market);
  if (checked.code) params.set('code', checked.code);
  return '/archive' + (params.size ? '?' + params.toString() : '');
}
