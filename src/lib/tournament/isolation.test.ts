import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeStore, type Doc } from './fake-payload-store'

// The route guards fetch their Payload client and the caller's session themselves: both are
// swapped for the in-memory store and a chosen user.
let current: { payload: unknown; user: Doc | null } = { payload: null, user: null }
vi.mock('@/lib/payload', () => ({ getPayloadClient: async () => current.payload }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

const { requireManager, requireTournamentManager, requireMatchManager } = await import('./server')
const { buildManageTournament } = await import('./manage-view')
const { isAdminOrOwnTenant, userHasTenant } = await import('../../payload/access')

const manager = (...tenants: number[]): Doc => ({ id: 100 + tenants[0], role: 'manager', tenants: tenants.map((tenant) => ({ tenant })) })
const admin: Doc = { id: 1, role: 'admin', tenants: [] }
const request = { headers: new Headers() }

/** Two organizations, each with a tournament that has the same slug, a team and a match. */
function twoOrgs() {
  return {
    tournaments: [
      { id: 1, tenant: 1, slug: 'cup', name: 'Cup A' },
      { id: 2, tenant: 2, slug: 'cup', name: 'Cup B' },
    ],
    'tournament-teams': [
      { id: 11, tournament: 1, tenant: 1, name: 'A1', representative_email: 'a@example.test' },
      { id: 21, tournament: 2, tenant: 2, name: 'B1', representative_email: 'b@example.test' },
    ],
    'tournament-matches': [
      { id: 111, tournament: 1, tenant: 1, phase: 'group' },
      { id: 211, tournament: 2, tenant: 2, phase: 'group' },
    ],
  }
}

function as(user: Doc | null) {
  const store = fakeStore(twoOrgs())
  ;(store.payload as unknown as { auth: unknown }).auth = async () => ({ user })
  current = { payload: store.payload, user }
  return store
}

beforeEach(() => {
  current = { payload: null, user: null }
})

describe('route guards between organizations', () => {
  it('requireManager admits organizers only', async () => {
    as(null)
    expect(await requireManager(request)).toBeNull()
    as({ id: 5, role: 'user' })
    expect(await requireManager(request)).toBeNull()
    as(manager(1))
    expect(await requireManager(request)).not.toBeNull()
  })

  it('a manager reaches their own tournament by id, never the other organization’s', async () => {
    as(manager(1))
    expect((await requireTournamentManager(request, '1'))?.tournamentId).toBe(1)
    expect(await requireTournamentManager(request, '2')).toBeNull()
  })

  it('a slug shared by two organizations resolves to the caller’s own tournament', async () => {
    as(manager(2))
    expect((await requireTournamentManager(request, 'cup'))?.tournamentId).toBe(2)
    as(manager(1))
    expect((await requireTournamentManager(request, 'cup'))?.tournamentId).toBe(1)
  })

  it('a manager with no organization reaches nothing', async () => {
    as({ id: 9, role: 'manager', tenants: [] })
    expect(await requireTournamentManager(request, '1')).toBeNull()
    expect(await requireTournamentManager(request, 'cup')).toBeNull()
    expect(await requireMatchManager(request as never, '111')).toBeNull()
  })

  it('a super-admin reaches every organization', async () => {
    as(admin)
    expect((await requireTournamentManager(request, '2'))?.tournamentId).toBe(2)
    expect((await requireMatchManager(request as never, '211'))?.matchId).toBe(211)
  })

  it('a manager scores their own match, never the other organization’s', async () => {
    as(manager(1))
    expect(await requireMatchManager(request as never, '111')).toMatchObject({ matchId: 111, tournamentId: 1 })
    expect(await requireMatchManager(request as never, '211')).toBeNull()
    expect(await requireMatchManager(request as never, 'junk')).toBeNull()
  })

  it('a manager of both organizations reaches both', async () => {
    as(manager(1, 2))
    expect((await requireTournamentManager(request, '2'))?.tournamentId).toBe(2)
    expect((await requireMatchManager(request as never, '111'))?.matchId).toBe(111)
  })
})

describe('organizer console read between organizations', () => {
  it('loads only the caller’s tournament, even with a shared slug', async () => {
    const store = as(manager(2))
    const view = await buildManageTournament(store.payload as never, 'cup')
    expect(view?.id).toBe(2)
    expect(JSON.stringify(view)).not.toContain('a@example.test')
  })

  it('shows nothing to a manager without an organization', async () => {
    const store = as({ id: 9, role: 'manager', tenants: [] })
    expect(await buildManageTournament(store.payload as never, 'cup')).toBeNull()
  })
})

describe('REST access rules between organizations', () => {
  const args = (user: Doc | null) => ({ req: { user } }) as never

  it('a delete is limited to the caller’s organizations', () => {
    expect(isAdminOrOwnTenant(args(manager(1)))).toEqual({ tenant: { in: [1] } })
    expect(isAdminOrOwnTenant(args(manager(1, 2)))).toEqual({ tenant: { in: [1, 2] } })
    expect(isAdminOrOwnTenant(args({ id: 9, role: 'manager', tenants: [] }))).toBe(false)
    expect(isAdminOrOwnTenant(args(null))).toBe(false)
    expect(isAdminOrOwnTenant(args(admin))).toBe(true)
  })

  it('a write is limited to an organization the caller belongs to', () => {
    expect(userHasTenant(manager(1) as never, 1)).toBe(true)
    expect(userHasTenant(manager(1) as never, { id: 1 })).toBe(true)
    expect(userHasTenant(manager(1) as never, 2)).toBe(false)
    expect(userHasTenant(manager(1) as never, null)).toBe(false)
    expect(userHasTenant(admin as never, 2)).toBe(true)
  })
})
