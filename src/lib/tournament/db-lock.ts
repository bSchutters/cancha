import type { Payload, PayloadRequest } from 'payload'
import { sql } from '@payloadcms/db-postgres'
import type { Id } from './types'

// First key of this app's advisory locks, so a tournament never shares a lock with another use.
const LOCK_NAMESPACE = 7341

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
  // hashtext: the id can arrive as a number or a string; both map to the same int4 key.
  await session.db.execute(sql`select pg_advisory_xact_lock(${LOCK_NAMESPACE}, hashtext(${String(tournamentId)}))`)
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
    const result = await fn({ transactionID })
    await payload.db.commitTransaction(transactionID)
    return result
  } catch (err) {
    await payload.db.rollbackTransaction(transactionID).catch(() => undefined)
    throw err
  }
}
