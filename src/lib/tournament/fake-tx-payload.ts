// Test helper (no runtime use): a stand-in for Payload's Postgres adapter that models what the
// transaction code relies on: begin / commit / rollback, and an advisory lock that blocks a
// second transaction on the same key until the first one ends, as pg_advisory_xact_lock does.

type Waiter = () => void

export function fakeTxDb() {
  const events: string[] = []
  const held = new Map<string, string>() // lock key -> transaction id
  const queues = new Map<string, Waiter[]>()
  const owned = new Map<string, string[]>() // transaction id -> keys
  let next = 0

  const release = (tx: string) => {
    for (const key of owned.get(tx) ?? []) {
      held.delete(key)
      queues.get(key)?.shift()?.()
    }
    owned.delete(tx)
  }

  const sessions: Record<string, { db: { execute: (q: unknown) => Promise<void> } }> = {}
  const db = {
    sessions,
    beginTransaction: async () => {
      const tx = `tx${++next}`
      events.push(`begin:${tx}`)
      sessions[tx] = {
        db: {
          execute: async (q: unknown) => {
            // The lock key is the tournament id, the last value bound into the query.
            const values = (q as { queryChunks?: unknown[] }).queryChunks ?? []
            const bound = values.filter((c) => typeof c === 'number' || typeof c === 'string')
            if (bound.length < 2) return // set_config(lock_timeout): nothing to model
            const key = String(bound.at(-1))
            events.push(`lock:${tx}:${key}`)
            // Re-entrant for the same transaction, as Postgres advisory locks are for their session.
            while (held.has(key) && held.get(key) !== tx) await new Promise<void>((r) => queues.set(key, [...(queues.get(key) ?? []), r]))
            held.set(key, tx)
            owned.set(tx, [...(owned.get(tx) ?? []), key])
            events.push(`locked:${tx}:${key}`)
          },
        },
      }
      return tx
    },
    commitTransaction: async (tx: string) => {
      events.push(`commit:${tx}`)
      release(tx)
    },
    rollbackTransaction: async (tx: string) => {
      events.push(`rollback:${tx}`)
      release(tx)
    },
  }
  return { db, events }
}
