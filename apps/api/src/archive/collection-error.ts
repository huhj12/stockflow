import { setTimeout as sleep } from 'node:timers/promises';
export type FailureCategory =
  | 'network'
  | 'timeout'
  | 'rate_limit'
  | 'upstream_unavailable'
  | 'authentication'
  | 'invalid_response'
  | 'business_unknown'
  | 'database'
  | 'configuration'
  | 'empty_result'
  | 'unknown'
  | 'cancelled';
export type FailureStage = 'token' | 'fetch' | 'normalize' | 'write';
const transient = new Set<FailureCategory>([
  'network',
  'timeout',
  'rate_limit',
  'upstream_unavailable',
]);
export class CollectionError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly category: FailureCategory,
    readonly stage: FailureStage,
    readonly httpStatus?: number,
    readonly retryAfterMs?: number,
    readonly attempts = 1,
  ) {
    super(
      category === 'network'
        ? 'KIS request failed'
        : category === 'business_unknown'
          ? 'KIS business request failed'
          : category === 'invalid_response' && stage === 'token'
            ? 'Invalid KIS token response'
            : 'Collection failure: ' + category,
    );
    this.name = 'CollectionError';
    this.retryable = transient.has(category);
  }
}
export function cancelled(stage: FailureStage = 'fetch') {
  return new CollectionError('cancelled', stage);
}
export function checkCancellation(signal?: AbortSignal) {
  if (signal?.aborted) throw cancelled();
}
export async function abortable<T>(
  task: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return task;
  // Register both branches even when already aborted, consuming any late producer rejection.
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancelled());
    signal.addEventListener('abort', abort, { once: true });
    task
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}
export function retryAfter(
  value: string | null,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const n = Number(value) * 1000;
    return Number.isSafeInteger(n) ? n : Infinity;
  }
  if (
    !/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)
  )
    return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}
export function httpFailure(
  status: number,
  stage: FailureStage,
  after?: number,
) {
  const category: FailureCategory =
    status === 401 || status === 403
      ? 'authentication'
      : status === 429
        ? 'rate_limit'
        : status >= 500 && status <= 599
          ? 'upstream_unavailable'
          : 'business_unknown';
  return new CollectionError(category, stage, status, after);
}
export async function withCollectionRetry<T>(
  operation: () => Promise<T>,
  options: {
    signal?: AbortSignal;
    wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
    random?: () => number;
  } = {},
) {
  const wait =
    options.wait ??
    (async (ms, signal) => {
      await sleep(ms, undefined, { signal });
    });
  for (let attempt = 1; ; attempt++) {
    checkCancellation(options.signal);
    try {
      return await abortable(
        Promise.resolve().then(() => {
          checkCancellation(options.signal);
          return operation();
        }),
        options.signal,
      );
    } catch (error) {
      checkCancellation(options.signal);
      const e =
        error instanceof CollectionError
          ? error
          : new CollectionError('unknown', 'fetch');
      if (!e.retryable || attempt === 3 || (e.retryAfterMs ?? 0) > 30000)
        throw new CollectionError(
          e.category,
          e.stage,
          e.httpStatus,
          e.retryAfterMs,
          attempt,
        );
      const jitter = Math.floor(
        Math.min(1, Math.max(0, (options.random ?? Math.random)())) * 250,
      );
      const delay = Math.max(
        500 * 2 ** (attempt - 1) + jitter,
        e.retryAfterMs ?? 0,
      );
      try {
        await abortable(wait(delay, options.signal), options.signal);
      } catch {
        checkCancellation(options.signal);
        throw new CollectionError('unknown', e.stage);
      }
    }
  }
}
