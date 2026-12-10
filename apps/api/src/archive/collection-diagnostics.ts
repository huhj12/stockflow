import type { PoolClient } from 'pg';
import { CollectionError } from './collection-error';
export function diagnosisPage(
  id: unknown,
  limit: unknown,
  after: unknown,
  targets = false,
) {
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    throw Error('Invalid run id');
  if (
    limit !== undefined &&
    (typeof limit !== 'string' || !/^([1-9][0-9]?|100)$/.test(limit))
  )
    throw Error('Invalid page limit');
  if (
    after !== undefined &&
    (typeof after !== 'string' ||
      (targets
        ? !/^[0-9A-Z]{6}$/.test(after)
        : !/^([1-9][0-9]{0,18}|0)$/.test(after)))
  )
    throw Error('Invalid cursor');
  if (
    !targets &&
    typeof after === 'string' &&
    BigInt(after) > 9223372036854775807n
  )
    throw Error('Invalid cursor');
  return {
    id,
    limit: limit === undefined ? 50 : Number(limit),
    after: after as string | undefined,
  };
}
export async function recordIssue(
  client: PoolClient,
  runId: string,
  code: string | null,
  from: string,
  to: string,
  error: unknown,
  attempts: number,
) {
  const safe =
    error instanceof CollectionError
      ? error
      : new CollectionError('unknown', 'fetch');
  // Explicit columns only. Never serialize the Error object, message, cause or HTTP body.
  await client.query(
    `INSERT INTO archive_collection_issues(run_id,code,date_from,date_to,category,stage,attempts,retryable,http_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      runId,
      code,
      from,
      to,
      safe.category,
      safe.stage,
      attempts,
      safe.retryable,
      safe.httpStatus ?? null,
    ],
  );
}
