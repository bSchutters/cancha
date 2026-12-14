import { describe, it, expect, vi } from 'vitest'

const revalidated: string[] = []
vi.mock('next/cache', () => ({ revalidateTag: (tag: string) => revalidated.push(tag) }))
import type { Payload } from 'payload'
import { lockTournament, withTournamentTransaction } from './db-lock'
import { fakeTxDb } from './fake-tx-payload'

const tick = () => new Promise((r) => setTimeout(r, 5))

function setup() {
  const { db, events } = fakeTxDb()
  return { payload: { db } as unknown as Payload, events }
}

describe('withTournamentTransaction', () => {
  it('locks the tournament first, hands the transaction to fn, then commits', async () => {
    const { payload, events } = setup()
    const result = await withTournamentTransaction(payload, 7, async (req) => {
      events.push(`fn:${String(req.transactionID)}`)
      return 'ok'
    })
    expect(result).toBe('ok')
    expect(events).toEqual(['begin:tx1', 'lock:tx1:7', 'locked:tx1:7', 'fn:tx1', 'commit:tx1'])
  })

  it('purges again, after the commit, the cache tags written inside the transaction', async () => {
    const { payload } = setup()
    const seen: string[] = []
    await withTournamentTransaction(payload, 7, async (req) => {
      ;(req.context?.revalidateAfterCommit as Set<string>).add('tournament-cup')
      seen.push('fn')
    })
    expect(revalidated).toContain('tournament-cup')
    expect(seen).toEqual(['fn'])
  })

  it('rolls back and rethrows when fn fails', async () => {
    const { payload, events } = setup()
    await expect(
      withTournamentTransaction(payload, 7, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(events.at(-1)).toBe('rollback:tx1')
    expect(events).not.toContain('commit:tx1')
  })

  it('serializes two callers on the same tournament (the second waits for the commit)', async () => {
    const { payload, events } = setup()
    const job = (name: string) => async () => {
      events.push(`${name}:start`)
      await tick()
      events.push(`${name}:end`)
    }
    await Promise.all([
      withTournamentTransaction(payload, 7, job('a')),
      withTournamentTransaction(payload, 7, job('b')),
    ])
    const order = events.filter((e) => /:(start|end)$/.test(e) || e.startsWith('commit'))
    expect(order).toEqual(['a:start', 'a:end', 'commit:tx1', 'b:start', 'b:end', 'commit:tx2'])
  })

  it('does not serialize different tournaments', async () => {
    const { payload, events } = setup()
    const job = (name: string) => async () => {
      events.push(`${name}:start`)
      await tick()
      events.push(`${name}:end`)
    }
    await Promise.all([
      withTournamentTransaction(payload, 1, job('a')),
      withTournamentTransaction(payload, 2, job('b')),
    ])
    expect(events.indexOf('b:start')).toBeLessThan(events.indexOf('a:end'))
  })

  it('releases the lock after a failure, so the next caller runs', async () => {
    const { payload } = setup()
    await withTournamentTransaction(payload, 3, async () => {
      throw new Error('boom')
    }).catch(() => undefined)
    await expect(withTournamentTransaction(payload, 3, async () => 'next')).resolves.toBe('next')
  })
})

describe('lockTournament', () => {
  it('does nothing outside a transaction (nothing would release the lock)', async () => {
    const { payload, events } = setup()
    expect(await lockTournament(payload, undefined, 7)).toBe(false)
    expect(await lockTournament(payload, 'unknown', 7)).toBe(false)
    expect(events).toEqual([])
  })

  it('does not wait on a lock its own transaction already holds', async () => {
    const { payload } = setup()
    const result = await withTournamentTransaction(payload, 7, async (req) => {
      expect(await lockTournament(payload, req.transactionID, 7)).toBe(true)
      return 'ok'
    })
    expect(result).toBe('ok')
  })

  it('makes a second transaction wait until the first ends', async () => {
    const { payload, events } = setup()
    const other = await payload.db.beginTransaction()
    await withTournamentTransaction(payload, 7, async () => {
      const waiting = lockTournament(payload, other, 7).then(() => events.push('other:locked'))
      await tick()
      events.push('first:done')
      void waiting
    })
    await tick()
    expect(events.indexOf('first:done')).toBeLessThan(events.indexOf('other:locked'))
  })

  it('refuses to report success when an operation inside rolled the transaction back', async () => {
    const { payload, events } = setup()
    const db = payload.db as unknown as { sessions: Record<string, unknown> }
    await expect(
      withTournamentTransaction(payload, 7, async (req) => {
        delete db.sessions[String(req.transactionID)] // what Payload's killTransaction does
        return 'looks fine'
      }),
    ).rejects.toThrow('rolled back')
    expect(events).not.toContain('commit:tx1')
  })

  it('answers BUSY when the lock is not free within the timeout', async () => {
    const sessions = { tx: { db: { execute: async () => Promise.reject(Object.assign(new Error('timeout'), { code: '55P03' })) } } }
    const payload = { db: { sessions } } as unknown as Payload
    await expect(lockTournament(payload, 'tx', 7)).rejects.toMatchObject({ code: 'BUSY' })
  })

  it('also recognises the timeout when the driver error is wrapped', async () => {
    const wrapped = Object.assign(new Error('Failed query'), { cause: { code: '55P03' } })
    const payload = { db: { sessions: { tx: { db: { execute: async () => Promise.reject(wrapped) } } } } } as unknown as Payload
    await expect(lockTournament(payload, 'tx', 7)).rejects.toMatchObject({ code: 'BUSY' })
  })
})
