// Server-only configuration. Browser requests never receive the upstream URL or KIS keys.
export function archiveBaseUrl() {
  if (process.env.ENABLE_PRIVATE_ARCHIVE_UI !== '1') return null;
  try {
    const url = new URL(process.env.PRIVATE_ARCHIVE_API_URL ?? '');
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.replace(/\/+$/, '') !== '/api/archive'
    )
      return null;
    return url;
  } catch {
    return null;
  }
}
export const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};
export function archiveError(status: number) {
  return Response.json(
    {
      message:
        status === 401
          ? 'Authentication required'
          : 'Private archive request failed',
    },
    {
      status,
      headers: {
        ...privateHeaders,
        ...(status === 401
          ? {
              'WWW-Authenticate':
                'Basic realm="StockFlow private archive", charset="UTF-8"',
            }
          : {}),
      },
    },
  );
}
export async function requestArchive(
  path: string,
  search: string,
  authorization: string | null,
  signal?: AbortSignal,
  project?: (value: unknown) => unknown,
) {
  const base = archiveBaseUrl();
  if (!base) return archiveError(404);
  if (!authorization?.startsWith('Basic ') || authorization.length > 4096)
    return archiveError(401);
  try {
    const url = new URL(base.toString().replace(/\/+$/, '') + '/' + path);
    url.search = search;
    // The URL comes only from server config and allowlisted route segments. Never follow redirects with credentials.
    const response = await fetch(url, {
      headers: { Authorization: authorization, Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
        : AbortSignal.timeout(8000),
    });
    if (!response.ok)
      return archiveError(
        [400, 401, 404].includes(response.status) ? response.status : 502,
      );
    const body: unknown = await response.json();
    return Response.json(project ? project(body) : body, {
      headers: privateHeaders,
    });
  } catch {
    return archiveError(502);
  }
}
