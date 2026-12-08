import type { ClientSession, Connection } from 'mongoose';

/** Run after the Mongo transaction commits successfully (emails, EventEmitter, ADS sync). */
export type BillingAfterCommit = (fn: () => void | Promise<void>) => void;

export type BillingTransactionWork<T> = (
  session: ClientSession,
  afterCommit: BillingAfterCommit,
) => Promise<T>;

function isTransientAtlasWriteError(err: unknown): boolean {
  const code = (err as { code?: number } | null)?.code;
  const message = err instanceof Error ? err.message : String(err ?? '');
  return code === 8000 || /MaxTimeMSExpired|space quota|context deadline exceeded/i.test(message);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run billing multi-document writes in one Mongo transaction.
 * Deferred after-commit callbacks run only if the transaction commits.
 * Nested callers must reuse the same `session` — do not start a second transaction.
 * Atlas sometimes times out its quota check on a large write; that attempt is retried.
 */
export async function withBillingTransaction<T>(
  connection: Connection,
  work: BillingTransactionWork<T>,
): Promise<T> {
  const maxAttempts = 3;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const session = await connection.startSession();
    const deferred: Array<() => void | Promise<void>> = [];
    const afterCommit: BillingAfterCommit = (fn) => {
      deferred.push(fn);
    };
    try {
      let result!: T;
      await session.withTransaction(async () => {
        result = await work(session, afterCommit);
      });
      for (const fn of deferred) {
        await fn();
      }
      return result;
    } catch (err) {
      lastError = err;
      if (!isTransientAtlasWriteError(err) || attempt === maxAttempts) throw err;
      await delay(400 * attempt);
    } finally {
      await session.endSession();
    }
  }
  throw lastError;
}

/** Optional session + after-commit hook for helper services. */
export type BillingSessionOptions = {
  session?: ClientSession;
  afterCommit?: BillingAfterCommit;
};
