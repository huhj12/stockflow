import { NextResponse, type NextRequest } from 'next/server';
import {
  archiveBaseUrl,
  archiveError,
  privateHeaders,
  requestArchive,
} from './features/archive/server';
export async function proxy(request: NextRequest) {
  if (!archiveBaseUrl()) return archiveError(404);
  // Data handlers authenticate independently; the page shell also requires an upstream-validated login.
  if (request.nextUrl.pathname.startsWith('/archive/data/'))
    return NextResponse.next();
  const checked = await requestArchive(
    'stocks',
    '?query=005930',
    request.headers.get('authorization'),
    request.signal,
  );
  if (!checked.ok) return checked;
  const response = NextResponse.next();
  for (const [name, value] of Object.entries(privateHeaders))
    response.headers.set(name, value);
  return response;
}
export const config = { matcher: '/archive/:path*' };
