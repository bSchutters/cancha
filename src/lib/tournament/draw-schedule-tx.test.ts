import { describe, it, expect } from 'vitest'
import type { Payload } from 'payload'
import { runDraw, generateSchedule } from './orchestrator'
import { withTournamentTransaction } from './db-lock'
import { fakeTxDb } from './fake-tx-payload'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>

/**
 * A Payload stand-in that records the `req` of every call and can fail the n-th write, to check
 * that the draw and the schedule run every read and write inside the caller's transaction.
 */
function setup(opts: { failOnWrite?: number } = {}) {
  const { db, events } = fakeTxDb()
  const tournament: Doc = { id: 1, num_groups: 2, status: 'registration_closed', referee_assignment: 'manual' }
  const teams: Doc[] = Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, name: `Team ${i}`, registration_status: 'confirmed' }))
  const matches: Doc[] = []
  const calls: { op: string; req: unknown }[] = []
  let writes = 0
  const write = (op: string, req: unknown) => {
    calls.push({ op, req })
    writes++
    if (opts.failOnWrite === writes) throw new Error('database went away')
  }
  const payload = {
    db,
    findByID: async ({ req }: { req?: unknown }) => {
      calls.push({ op: 'findByID', req })
      return { ...tournament }
    },
    find: async ({ collection, req }: { collection: string; req?: unknown }) => {
      calls.push({ op: `find:${collection}`, req })
      if (collection === 'tournament-teams') return { docs: teams.map((t) => ({ ...t })) }
      if (collection === 'tournament-matches') return { docs: matches.map((m) => ({ ...m })) }
      return { docs: [] }
    },
    update: async ({ collection, id, data, req }: { collection: string; id: number; data: Doc; req?: unknown }) => {
      write(`update:${collection}`, req)
      const target = collection === 'tournaments' ? tournament : teams.find((t) => t.id === id)
      Object.assign(target ?? {}, data)
      return target
    },
    create: async ({ data, req }: { data: Doc; req?: unknown }) => {
      write('create', req)
      matches.push({ id: 1000 + matches.length, ...data })
      return data
    },
    delete: async ({ req }: { req?: unknown }) => {
      write('delete', req)
      return {}
    },
  } as unknown as Payload
  return { payload, calls, events, teams, matches, tournament }
}

describe('draw and schedule inside one transaction', () => {
  it('the draw reads and writes only through the transaction, then commits', async () => {
    const { payload, calls, events, tournament } = setup()
    await withTournamentTransaction(payload, 1, (req) => runDraw(payload, 1, req))
    expect(calls.length).toBeGreaterThan(8)
    expect(calls.every((c) => (c.req as Doc | undefined)?.transactionID === 'tx1')).toBe(true)
    expect(tournament.status).toBe('draw_done')
    expect(events.at(-1)).toBe('commit:tx1')
  })

  it('a draw failing halfway rolls back instead of committing half the pools', async () => {
    const { payload, events } = setup({ failOnWrite: 4 })
    await expect(withTournamentTransaction(payload, 1, (req) => runDraw(payload, 1, req))).rejects.toThrow('database went away')
    expect(events.at(-1)).toBe('rollback:tx1')
    expect(events).not.toContain('commit:tx1')
  })

  it('the schedule creates its matches through the transaction', async () => {
    const { payload, calls, teams, matches, events } = setup()
    teams.forEach((t, i) => (t.group_label = i % 2 ? 'B' : 'A'))
    await withTournamentTransaction(payload, 1, (req) => generateSchedule(payload, 1, req))
    expect(matches.length).toBe(12) // two pools of four: 6 matches each
    expect(calls.every((c) => (c.req as Doc | undefined)?.transactionID === 'tx1')).toBe(true)
    expect(events.at(-1)).toBe('commit:tx1')
  })

  it('a schedule failing halfway rolls back', async () => {
    const { payload, teams, events } = setup({ failOnWrite: 5 })
    teams.forEach((t, i) => (t.group_label = i % 2 ? 'B' : 'A'))
    await expect(withTournamentTransaction(payload, 1, (req) => generateSchedule(payload, 1, req))).rejects.toThrow()
    expect(events.at(-1)).toBe('rollback:tx1')
  })

  it('still runs without a transaction (demo seed)', async () => {
    const { payload, tournament } = setup()
    await runDraw(payload, 1)
    expect(tournament.status).toBe('draw_done')
  })
})
