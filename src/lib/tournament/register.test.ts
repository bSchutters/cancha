import { describe, it, expect, beforeEach } from 'vitest'
import type { Payload } from 'payload'
import { registerTeam } from './register'
import { fakeTxDb } from './fake-tx-payload'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>

const tick = () => new Promise((r) => setTimeout(r, 2))

/**
 * A Payload stand-in with one tournament and its teams. Every call yields to the event loop,
 * so two registrations fired together interleave unless something serializes them.
 */
function setup(tournament: Doc) {
  const { db, events } = fakeTxDb()
  const teams: Doc[] = []
  const reqs: unknown[] = []
  const payload = {
    db,
    find: async ({ collection, req }: { collection: string; req?: unknown }) => {
      await tick()
      if (collection === 'tournaments') return { docs: [{ ...tournament }] }
      reqs.push(req)
      return { docs: teams.map((t) => ({ ...t })) }
    },
    findByID: async () => {
      await tick()
      return { ...tournament }
    },
    create: async ({ data, req }: { data: Doc; req?: unknown }) => {
      await tick()
      reqs.push(req)
      teams.push({ id: teams.length + 1, ...data })
      return data
    },
  } as unknown as Payload
  return { payload, teams, events, reqs }
}

const form = (teamName: string) => ({ teamName, email: `${teamName}@example.test`, phone: '0470000000' })

describe('registerTeam capacity', () => {
  beforeEach(() => {
    delete process.env.RESEND_API_KEY
  })

  it('gives the last place to one of two teams registering at the same moment', async () => {
    const { payload, teams } = setup({ id: 1, slug: 'cup', status: 'registration', num_groups: 1, group_size: 3 })
    await registerTeam(payload, 'cup', form('Alpha'))
    await registerTeam(payload, 'cup', form('Bravo'))

    const [a, b] = await Promise.all([registerTeam(payload, 'cup', form('Charlie')), registerTeam(payload, 'cup', form('Delta'))])

    expect([a.waitlisted, b.waitlisted].sort()).toEqual([false, true])
    expect(teams.filter((t) => t.registration_status === 'pending')).toHaveLength(3)
    expect(teams.filter((t) => t.registration_status === 'waitlist')).toHaveLength(1)
  })

  it('refuses the same name sent twice at once, instead of creating it twice', async () => {
    const { payload, teams } = setup({ id: 1, slug: 'cup', status: 'registration', num_groups: 2, group_size: 4 })
    const results = await Promise.allSettled([registerTeam(payload, 'cup', form('Alpha')), registerTeam(payload, 'cup', form('alpha'))])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(teams).toHaveLength(1)
  })

  it('runs the count and the insert in the locked transaction, then commits', async () => {
    const { payload, events, reqs } = setup({ id: 1, slug: 'cup', status: 'registration', num_groups: 2, group_size: 4 })
    await registerTeam(payload, 'cup', form('Alpha'))
    expect(events).toEqual(['begin:tx1', 'lock:tx1:1', 'locked:tx1:1', 'commit:tx1'])
    expect(reqs.map((r) => (r as { transactionID?: string }).transactionID)).toEqual(['tx1', 'tx1'])
  })

  it('rolls back and creates nothing once registration is over', async () => {
    const { payload, teams, events } = setup({ id: 1, slug: 'cup', status: 'draw_done', num_groups: 2, group_size: 4 })
    await expect(registerTeam(payload, 'cup', form('Alpha'))).rejects.toMatchObject({ code: 'REGISTRATION_CLOSED' })
    expect(teams).toHaveLength(0)
    expect(events.at(-1)).toBe('rollback:tx1')
  })
})
