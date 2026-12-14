import type { Payload, PayloadRequest } from 'payload'
import { sql } from '@payloadcms/db-postgres'
import type { Id } from './types'
import { TournamentError } from './orchestrator'
import { revalidateTags, TAGS_AFTER_COMMIT } from '../../payload/hooks/revalidateCache'

// First key of this app's advisory locks, so a tournament never shares a lock with another use.
const LOCK_NAMESPACE = 7341

// How long a caller waits for the lock before giving up. Without it a caller stuck behind a
// frozen instance would hold its connection until the function times out.
const LOCK_TIMEOUT = '10s'

const isLockTimeout = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } } | null
  return e?.code === '55P03' || e?.cause?.code === '55P03'
}

/** What a write inside the transaction passes to the Local API, so it joins the transaction. */
export type TxReq = Partial<PayloadRequest>

type Session = { db: { execute: (query: unknown) => Promise<unknown> } }

/**
 * Takes this tournament's lock inside the transaction `transactionID` belongs to. Postgres holds
 * it until that transaction commits or rolls back. Taking it again in the same transaction does
 * not wait (advisory locks are re-entrant for their session). Returns false, without locking,
 * when the transaction is unknown (none, already ended, or an adapter without sessions).
 */
export async function lockTournament(payload: Payload, transactionID: unknown, tournamentId: Id): Promise<boolean> {
  const id = transactionID instanceof Promise ? await transactionID : transactionID
  if (id == null) return false
  const session = (payload.db as unknown as { sessions?: Record<string, Session> }).sessions?.[String(id)]
  if (!session) return false
  try {
    // Local to this transaction (third argument true): other queries keep the default.
    await session.db.execute(sql`select set_config('lock_timeout', ${LOCK_TIMEOUT}::text, true)`)
    // hashtext: the id can arrive as a number or a string; both map to the same int4 key.
    await session.db.execute(
      sql`select pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${String(tournamentId)}::text))`,
    )
  } catch (err) {
    if (isLockTimeout(err)) {
      throw new TournamentError('BUSY', 'Une autre action est en cours sur ce tournoi. Réessayez dans un instant.')
    }
    throw err
  }
  return true
}

/**
 * Runs `fn` in one Postgres transaction that holds this tournament's lock until it ends.
 *
 * The lock is `pg_advisory_xact_lock`: Postgres itself queues the callers, so it holds across
 * server instances (an in-memory queue only serialized one process), and it is released by the
 * commit or the rollback, even if the process dies. Every write in `fn` must pass `req` to the
 * Local API: then a failure halfway rolls everything back instead of leaving half a draw.
 */
export async function withTournamentTransaction<T>(
  payload: Payload,
  tournamentId: Id,
  fn: (req: TxReq) => Promise<T>,
): Promise<T> {
  const transactionID = await payload.db.beginTransaction()
  if (transactionID == null) throw new Error('The database adapter does not support transactions')
  try {
    if (!(await lockTournament(payload, transactionID, tournamentId))) {
      throw new Error('The transaction has no database session to lock')
    }
    const afterCommit = new Set<string>()
    const result = await fn({ transactionID, context: { [TAGS_AFTER_COMMIT]: afterCommit } })
    // A Payload operation that failed inside fn rolls the whole transaction back, even when its
    // caller caught the error. Committing would then report a success for writes that are gone.
    if (!(payload.db as unknown as { sessions?: Record<string, unknown> }).sessions?.[String(transactionID)]) {
      throw new Error('The transaction was rolled back by a failed operation inside it')
    }
    await payload.db.commitTransaction(transactionID)
    revalidateTags(afterCommit)
    return result
  } catch (err) {
    await payload.db.rollbackTransaction(transactionID).catch(() => undefined)
    throw err
  }
}
