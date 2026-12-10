import { isArchiveStockCode } from '@stockflow/shared';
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
