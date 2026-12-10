import type { PoolClient } from 'pg';
import { recordIssue } from './collection-diagnostics';
import { randomUUID } from 'node:crypto';
import {
  withCollectionRetry,
  checkCancellation,
  CollectionError,
} from './collection-error';
import type { Stock } from '@stockflow/shared';
import { ArchiveRepository, collectionLock } from './archive.repository';
import { dateWindows } from './config';
import type { DailyProvider } from './kis-client';
export async function collectDaily(
  repo: ArchiveRepository,
  provider: DailyProvider,
  stocks: readonly Stock[],
  from: string,
  to: string,
  signal?: AbortSignal,
  control?: {
    beforeStart: (client: PoolClient) => Promise<void>;
    onStart: (client: PoolClient, id: string) => Promise<void>;
    windowsFor: (code: string) => { from: string; to: string }[];
  },
) {
  checkCancellation(signal);
  const windows = dateWindows(from, to);
  const client = await repo.pool.connect();
  let locked = false,
    runCreated = false,
    recorded = false,
    diagnosticsFailed = false;
  const id = randomUUID();
  let attempted = 0,
    succeeded = 0,
    rowsWritten = 0;
  const failed: string[] = [];
  try {
    locked = (
      await client.query('SELECT pg_try_advisory_lock($1) AS locked', [
        collectionLock,
      ])
    ).rows[0].locked;
    if (!locked) return { status: 'locked' as const };
    await client.query('BEGIN');
    try {
      await control?.beforeStart(client);
      // Only mark stale runs after validation, within the start transaction.
      await client.query(
        "UPDATE archive_collection_runs SET status='interrupted',finished_at=now() WHERE status='running' AND source=$1",
        [provider.source],
      );
      await repo.seed(stocks, client);
      await client.query(
        "INSERT INTO archive_collection_runs(id,source,status,date_from,date_to,diagnostics_version) VALUES($1,$2,'running',$3,$4,3)",
        [id, provider.source, from, to],
      );
      for (const stock of stocks)
        await client.query(
          'INSERT INTO archive_collection_targets(run_id,code) VALUES($1,$2)',
          [id, stock.code],
        );
      await control?.onStart(client, id);
      await client.query('COMMIT');
      runCreated = true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    for (const stock of stocks) {
      recorded = false;
      checkCancellation(signal);
      attempted++;
      try {
        for (const window of control
          ? control.windowsFor(stock.code)
          : windows) {
          let calls = 0;
          try {
            const bars = await withCollectionRetry(
              () => {
                calls++;
                return provider.daily(
                  stock.code,
                  window.from,
                  window.to,
                  signal,
                );
              },
              { signal },
            );
            checkCancellation(signal);
            try {
              await repo.writeBars(client, stock.code, bars, provider.source);
            } catch {
              throw new CollectionError('database', 'write');
            }
            rowsWritten += bars.length;
            if (!bars.length)
              await recordIssue(
                client,
                id,
                stock.code,
                window.from,
                window.to,
                new CollectionError('empty_result', 'fetch'),
                calls,
              ).catch((error) => {
                diagnosticsFailed = true;
                throw error;
              });
          } catch (error) {
            if (diagnosticsFailed) throw error;
            recorded = true;
            await recordIssue(
              client,
              id,
              stock.code,
              window.from,
              window.to,
              error,
              calls,
            ).catch((error) => {
              diagnosticsFailed = true;
              throw error;
            });
            throw error;
          }
        }
        succeeded++;
      } catch {
        if (diagnosticsFailed) throw new CollectionError('database', 'write');
        checkCancellation(signal);
        failed.push(stock.code);
      }
      await client.query(
        'UPDATE archive_collection_runs SET attempted=$2,succeeded=$3,rows_written=$4,failure_codes=$5 WHERE id=$1',
        [id, attempted, succeeded, rowsWritten, failed],
      );
    }
    const status =
      rowsWritten === 0 || succeeded === 0
        ? 'failed'
        : failed.length
          ? 'partial'
          : 'success';
    await client.query(
      'UPDATE archive_collection_runs SET status=$2,finished_at=now() WHERE id=$1',
      [id, status],
    );
    return { id, status, attempted, succeeded, rowsWritten, failed };
  } catch {
    if (runCreated && !recorded)
      await recordIssue(
        client,
        id,
        null,
        from,
        to,
        signal?.aborted
          ? new CollectionError('cancelled', 'fetch')
          : new CollectionError('unknown', 'write'),
        0,
      ).catch(() => {});
    if (locked)
      await client
        .query(
          "UPDATE archive_collection_runs SET status='failed',finished_at=now() WHERE id=$1 AND status='running'",
          [id],
        )
        .catch(() => {});
    checkCancellation(signal);
    throw new Error('Collection failed; inspect private run history');
  } finally {
    // Destroy a damaged connection if unlock fails; never return a held session lock to the pool.
    let damaged = false;
    if (locked)
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [collectionLock]);
      } catch {
        damaged = true;
      }
    client.release(damaged);
  }
}
