import {
  parseCollectionRuns,
  parseDiagnosisPage,
  parseTargetPage,
  isIssueCursor,
} from '../../../../features/archive/collection-diagnostics';
import { isArchiveRunId, isArchiveStockCode } from '@stockflow/shared';
import {
  archiveError,
  requestArchive,
} from '../../../../features/archive/server';
export const dynamic = 'force-dynamic';
export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const history = path.length === 1 && path[0] === 'collection-runs';
  const diagnosis =
    path.length === 3 &&
    path[0] === 'collection-runs' &&
    isArchiveRunId(path[1]) &&
    ['issues', 'targets'].includes(path[2]);
  if (history || diagnosis) {
    const params = new URL(request.url).searchParams;
    const keys = history ? ['source'] : ['source', 'limit', 'after'];
    if (
      [...params.keys()].some(
        (key) => !keys.includes(key) || params.getAll(key).length !== 1,
      ) ||
      (params.has('source') && params.get('source') !== 'kis')
    )
      return archiveError(400);
    if (history) params.set('source', 'kis');
    else {
      const limit = params.get('limit');
      const after = params.get('after');
      if (
        (limit !== null && !/^([1-9][0-9]?|100)$/.test(limit)) ||
        (after !== null &&
          !(path[2] === 'issues'
            ? isIssueCursor(after)
            : isArchiveStockCode(after)))
      )
        return archiveError(400);
    }
    const limit = Number(params.get('limit') ?? 50),
      after = params.get('after');
    const project = history
      ? parseCollectionRuns
      : (v: unknown) =>
          path[2] === 'issues'
            ? parseDiagnosisPage(v, path[1], after ?? '0', limit)
            : parseTargetPage(v, path[1], after ?? '', limit);
    return requestArchive(
      path.join('/'),
      '?' + params.toString(),
      request.headers.get('authorization'),
      request.signal,
      project,
    );
  }
  const allowed =
    (path.length === 1 && ['stocks', 'collection-status'].includes(path[0])) ||
    (path.length === 2 &&
      path[0] === 'stocks' &&
      isArchiveStockCode(path[1])) ||
    (path.length === 3 &&
      path[0] === 'stocks' &&
      isArchiveStockCode(path[1]) &&
      ['quote', 'candles'].includes(path[2]));
  if (!allowed) return archiveError(404);
  const url = new URL(request.url);
  // The private screen displays KIS rows exclusively; fixture data is only used by test servers.
  if (url.searchParams.getAll('source').some((value) => value !== 'kis'))
    return archiveError(400);
  return requestArchive(
    path.join('/'),
    url.search,
    request.headers.get('authorization'),
    request.signal,
  );
}
