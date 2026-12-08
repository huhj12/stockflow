import { isArchiveStockCode } from '@stockflow/shared';
import type { Market } from '@stockflow/shared';
import type { ArchiveDays } from './archive-period';
export type ArchiveLocation = {
  query: string;
  market: Market | '';
  code: string;
  days?: ArchiveDays;
};
export function parseArchiveLocation(params: URLSearchParams) {
  const rawDays = params.get('days') ?? '90';
  const validDays =
    ['30', '90', '365'].includes(rawDays) && params.getAll('days').length <= 1;
  const rawQuery = params.get('query') ?? '';
  const rawMarket = params.get('market') ?? '';
  const rawCode = params.get('code') ?? '';
  const validQuery =
    rawQuery.length <= 100 && params.getAll('query').length <= 1;
  const validMarket =
    ['', 'KOSPI', 'KOSDAQ'].includes(rawMarket) &&
    params.getAll('market').length <= 1;
  const validCode =
    (rawCode === '' || isArchiveStockCode(rawCode)) &&
    params.getAll('code').length <= 1;
  const duplicate = ['query', 'market', 'code', 'days'].some(
    (key) => params.getAll(key).length > 1,
  );
  return {
    query: validQuery ? rawQuery.trim() : '',
    market: validMarket ? (rawMarket as Market | '') : '',
    code: validCode ? rawCode : '',
    days: validDays ? (rawDays as ArchiveDays) : '90',
    invalid:
      duplicate || !validQuery || !validMarket || !validCode || !validDays,
  };
}
export function archiveHref(location: ArchiveLocation) {
  const checked = parseArchiveLocation(
    new URLSearchParams({
      query: location.query,
      market: location.market,
      code: location.code,
      days: location.days ?? '90',
    }),
  );
  const params = new URLSearchParams();
  if (checked.query) params.set('query', checked.query);
  if (checked.market) params.set('market', checked.market);
  if (checked.code) params.set('code', checked.code);
  if (checked.days !== '90') params.set('days', checked.days);
  return '/archive' + (params.size ? '?' + params.toString() : '');
}
