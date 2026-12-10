import type { ArchiveFailureCategory } from '@stockflow/shared';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Stock } from '@stockflow/shared';
import { isArchiveStockCode } from '@stockflow/shared';
import { closedDate, dateWindows, validDate } from './config';
import { collectDaily } from './collector';
import type { ArchiveRepository } from './archive.repository';
import type { DailyProvider } from './kis-client';
export type RecoveryRequest = {
  runId: string;
  codes?: string[];
  from?: string;
  to?: string;
};
export type RecoveryPlan = {
  format: 1;
  schemaVersion: 4;
  createdAt: string;
  request: RecoveryRequest;
  originalFingerprint: string;
  catalogFingerprint: string;
  items: {
    code: string;
    from: string;
    to: string;
    category: ArchiveFailureCategory;
    reason: 'recorded-failure' | 'explicit-replay' | 'interrupted-replay';
  }[];
  estimatedWindowRequests: number;
  mayOverwrite: true;
  hash: string;
};
function ensure(v: unknown): asserts v {
  if (!v) throw Error('Invalid recovery plan or source state');
}
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, sorted(x)]),
    );
  return v;
}
export function canonical(v: unknown) {
  return JSON.stringify(sorted(JSON.parse(JSON.stringify(v))));
}
export function digest(v: unknown) {
  return createHash('sha256').update(canonical(v)).digest('hex');
}
function requestValid(r: RecoveryRequest) {
  ensure(
    r &&
      typeof r.runId === 'string' &&
      /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
        r.runId,
      ),
  );
  ensure(
    !r.codes ||
      (Array.isArray(r.codes) &&
        r.codes.length > 0 &&
        r.codes.length <= 30 &&
        new Set(r.codes).size === r.codes.length &&
        r.codes.every(isArchiveStockCode)),
  );
  ensure(
    (r.from === undefined && r.to === undefined) ||
      (validDate(r.from) && validDate(r.to)),
  );
}
async function build(
  client: PoolClient,
  request: RecoveryRequest,
  createdAt: string,
  now: Date,
  lock = false,
): Promise<RecoveryPlan> {
  requestValid(request);
  const versions = await client.query(
    'SELECT max(version) AS v FROM archive_schema_versions',
  );
  ensure(versions.rows[0].v === 4);
  const runs = await client.query(
    "SELECT id,source,status,date_from::text,date_to::text,started_at::text,finished_at::text,attempted,succeeded,rows_written,failure_codes,diagnostics_version FROM archive_collection_runs WHERE id=$1 AND source='kis'" +
      (lock ? ' FOR SHARE' : ''),
    [request.runId],
  );
  const run = runs.rows[0];
  ensure(run && ['failed', 'partial', 'interrupted'].includes(run.status));
  const targets = (
    await client.query(
      'SELECT code FROM archive_collection_targets WHERE run_id=$1 ORDER BY code COLLATE "C" LIMIT 3001',
      [run.id],
    )
  ).rows.map((r) => r.code as string);
  ensure(targets.length <= 3000);
  const issues = (
    await client.query(
      'SELECT id::text,code,date_from::text,date_to::text,category,stage,attempts,retryable,http_status,observed_at::text FROM archive_collection_issues WHERE run_id=$1 ORDER BY id LIMIT 5001',
      [run.id],
    )
  ).rows;
  ensure(issues.length <= 5000);
  if (run.status === 'interrupted' && run.diagnostics_version !== 3)
    ensure(request.codes);
  const selected =
    request.codes ??
    (run.status === 'interrupted' && run.diagnostics_version === 3
      ? targets
      : run.failure_codes);
  ensure(
    Array.isArray(selected) &&
      selected.length > 0 &&
      selected.length <= 30 &&
      selected.every(isArchiveStockCode) &&
      new Set(selected).size === selected.length,
  );
  const codes = [...selected].sort();
  if (run.diagnostics_version === 3)
    ensure(codes.every((code) => targets.includes(code)));
  const from = request.from ?? run.date_from,
    to = request.to ?? run.date_to;
  ensure(
    validDate(from) &&
      validDate(to) &&
      from <= to &&
      from >= run.date_from &&
      to <= run.date_to &&
      to <= closedDate(now) &&
      Date.parse(to) - Date.parse(from) <= 89 * 86400000,
  );
  const catalog = (
    await client.query(
      'SELECT code,name,market,sector,metadata_source,updated_at::text,master_as_of::text FROM archive_stocks WHERE code=ANY($1::text[]) ORDER BY code COLLATE "C"' +
        (lock ? ' FOR SHARE' : ''),
      [codes],
    )
  ).rows;
  ensure(catalog.length === codes.length);
  const items: RecoveryPlan['items'] = [];
  for (const code of codes) {
    const failures = issues.filter(
      (i) => i.code === code && i.category !== 'empty_result',
    );
    if (!request.from && run.status !== 'interrupted' && failures.length) {
      for (const issue of failures)
        for (const w of dateWindows(issue.date_from, issue.date_to)) {
          ensure(w.from >= from && w.to <= to);
          items.push({
            code,
            ...w,
            category: issue.category,
            reason: 'recorded-failure',
          });
        }
    } else
      for (const w of dateWindows(from, to))
        items.push({
          code,
          ...w,
          category: 'unknown',
          reason:
            run.status === 'interrupted'
              ? 'interrupted-replay'
              : 'explicit-replay',
        });
  }
  const unique = [
    ...new Map(
      items.map((i) => [i.code + ':' + i.from + ':' + i.to, i]),
    ).values(),
  ].sort(
    (a, b) => a.code.localeCompare(b.code) || a.from.localeCompare(b.from),
  );
  ensure(unique.length > 0 && unique.length <= 60);
  const data: Omit<RecoveryPlan, 'hash'> = {
    format: 1,
    schemaVersion: 4,
    createdAt,
    request: { runId: run.id, codes, ...(request.from ? { from, to } : {}) },
    originalFingerprint: digest({ run, targets, issues }),
    catalogFingerprint: digest(catalog),
    items: unique,
    estimatedWindowRequests: unique.length,
    mayOverwrite: true,
  };
  return { ...data, hash: digest(data) };
}
export async function planRecovery(
  repo: ArchiveRepository,
  request: RecoveryRequest,
  now = new Date(),
) {
  const c = await repo.pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const plan = await build(c, request, now.toISOString(), now);
    await c.query('COMMIT');
    return plan;
  } catch {
    await c.query('ROLLBACK');
    throw Error('Recovery planning failed; check source run and limits');
  } finally {
    c.release();
  }
}
export function parseRecoveryPlan(
  value: unknown,
  confirmation: string,
  now = new Date(),
): RecoveryPlan {
  ensure(value && typeof value === 'object');
  const p = value as RecoveryPlan;
  ensure(
    p.format === 1 &&
      p.schemaVersion === 4 &&
      typeof p.hash === 'string' &&
      /^[a-f0-9]{64}$/.test(p.hash) &&
      p.hash === confirmation,
  );
  ensure(
    typeof p.createdAt === 'string' &&
      Number.isFinite(Date.parse(p.createdAt)) &&
      new Date(p.createdAt).toISOString() === p.createdAt,
  );
  ensure(
    now.getTime() >= Date.parse(p.createdAt) &&
      now.getTime() - Date.parse(p.createdAt) < 15 * 60000,
  );
  requestValid(p.request);
  const { hash, ...data } = p;
  ensure(digest(data) === hash);
  return p;
}
export async function applyRecovery(
  repo: ArchiveRepository,
  value: unknown,
  confirmation: string,
  provider: DailyProvider,
  now?: Date,
) {
  const plan = parseRecoveryPlan(value, confirmation, now ?? new Date());
  ensure(provider.source === 'kis');
  const stocks: Stock[] = [];
  ensure(Array.isArray(plan.items) && plan.items.length > 0);
  const from = plan.items.map((i) => i.from).sort()[0],
    to = plan.items
      .map((i) => i.to)
      .sort()
      .at(-1)!;
  return collectDaily(repo, provider, stocks, from, to, undefined, {
    beforeStart: async (c) => {
      parseRecoveryPlan(plan, confirmation, now ?? new Date());
      const expected = await build(
        c,
        plan.request,
        plan.createdAt,
        now ?? new Date(),
        true,
      );
      ensure(canonical(expected) === canonical(plan));
      stocks.push(
        ...(
          await c.query(
            'SELECT code,name,market,sector FROM archive_stocks WHERE code=ANY($1::text[]) ORDER BY code COLLATE "C"',
            [plan.request.codes],
          )
        ).rows,
      );
    },
    onStart: async (c, id) => {
      parseRecoveryPlan(plan, confirmation, now ?? new Date());
      await c.query(
        'INSERT INTO archive_recovery_claims(plan_hash,original_run_id,run_id) VALUES($1,$2,$3)',
        [plan.hash, plan.request.runId, id],
      );
    },
    windowsFor: (code) =>
      plan.items
        .filter((i) => i.code === code)
        .map((i) => ({ from: i.from, to: i.to })),
  });
}
