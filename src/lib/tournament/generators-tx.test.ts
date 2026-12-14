import { describe, it, expect } from 'vitest'
import { generateKnockoutPhase, generateBracket, generateSwissRound } from './orchestrator'
import { withTournamentTransaction } from './db-lock'
import { fakeStore, allIn, type Doc } from './fake-payload-store'

const team = (id: number, group?: string): Doc => ({
  id,
  tournament: 1,
  name: `Team ${id}`,
  registration_status: 'confirmed',
  group_label: group,
})

/** Two pools of four, every pool match played (the home team always wins). */
function groupsFinished() {
  const teams = [101, 102, 103, 104].map((id) => team(id, 'A')).concat([201, 202, 203, 204].map((id) => team(id, 'B')))
  const matches: Doc[] = []
  let id = 1
  for (const label of ['A', 'B']) {
    const ids = teams.filter((t) => t.group_label === label).map((t) => t.id)
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        matches.push({
          id: id++, tournament: 1, phase: 'group', group_label: label, round: 1,
          home_team: ids[i], away_team: ids[j], score_home: 2, score_away: 0, fairplay_winner: 'none', status: 'finished',
        })
  }
  return { teams, matches }
}

const tournament = (extra: Doc): Doc => ({ id: 1, sport: 'football', status: 'live', referee_assignment: 'manual', ...extra })

describe('finals and swiss generators inside one transaction', () => {
  it('the knockout phase creates and links its matches through the transaction, then commits', async () => {
    const { teams, matches } = groupsFinished()
    const store = fakeStore({
      tournaments: [tournament({ format: 'groups', num_groups: 2, qualifiers_per_group: 2 })],
      'tournament-teams': teams,
      'tournament-matches': matches,
    })
    const result = await withTournamentTransaction(store.payload, 1, (req) => generateKnockoutPhase(store.payload, 1, req))
    expect(result.knockout).toBeGreaterThan(0)
    expect(store.rows('tournament-matches').some((m) => m.phase === 'knockout' && m.next_match != null)).toBe(true)
    expect(allIn(store.calls, 'tx1')).toBe(true)
    expect(store.events.at(-1)).toBe('commit:tx1')
  })

  // This proves the failure reaches the transaction and asks for the rollback; that the writes
  // were inside it is what the allIn checks prove. The fake keeps written rows either way.
  it('a knockout phase failing halfway rolls back', async () => {
    const { teams, matches } = groupsFinished()
    const store = fakeStore(
      {
        tournaments: [tournament({ format: 'groups', num_groups: 2, qualifiers_per_group: 2 })],
        'tournament-teams': teams,
        'tournament-matches': matches,
      },
      { failOnWrite: 3 },
    )
    await expect(
      withTournamentTransaction(store.payload, 1, (req) => generateKnockoutPhase(store.payload, 1, req)),
    ).rejects.toThrow('database went away')
    expect(store.events.at(-1)).toBe('rollback:tx1')
  })

  it('a single-elimination bracket runs through the transaction and goes live', async () => {
    const store = fakeStore({
      tournaments: [tournament({ format: 'single_elim', status: 'registration_closed' })],
      'tournament-teams': [1, 2, 3, 4, 5, 6].map((id) => team(id)),
    })
    await withTournamentTransaction(store.payload, 1, (req) => generateBracket(store.payload, 1, req))
    expect(store.rows('tournaments')[0].status).toBe('live')
    expect(allIn(store.calls, 'tx1')).toBe(true)
  })

  it('a double-elimination bracket runs through the transaction', async () => {
    const store = fakeStore({
      tournaments: [tournament({ format: 'double_elim', status: 'registration_closed' })],
      'tournament-teams': [1, 2, 3, 4].map((id) => team(id)),
    })
    await withTournamentTransaction(store.payload, 1, (req) => generateBracket(store.payload, 1, req))
    expect(store.rows('tournament-matches').some((m) => m.bracket_side === 'losers')).toBe(true)
    expect(allIn(store.calls, 'tx1')).toBe(true)
  })

  it('a swiss round, pool labels included, runs through the transaction', async () => {
    const store = fakeStore({
      tournaments: [tournament({ format: 'swiss', swiss_rounds: 3, status: 'registration_closed' })],
      'tournament-teams': [1, 2, 3, 4].map((id) => team(id)),
    })
    const result = await withTournamentTransaction(store.payload, 1, (req) => generateSwissRound(store.payload, 1, req))
    expect(result.round).toBe(1)
    expect(store.rows('tournament-teams').every((t) => t.group_label === 'A')).toBe(true)
    expect(store.rows('tournament-matches')).toHaveLength(2)
    expect(allIn(store.calls, 'tx1')).toBe(true)
  })

  it('the knockout referee draw runs through the transaction too', async () => {
    const { teams, matches } = groupsFinished()
    const store = fakeStore({
      tournaments: [tournament({ format: 'groups', num_groups: 2, qualifiers_per_group: 2, referee_assignment: 'random' })],
      'tournament-teams': teams,
      'tournament-matches': matches,
      'tournament-referees': [{ id: 7, tournament: 1 }, { id: 8, tournament: 1 }],
    })
    await withTournamentTransaction(store.payload, 1, (req) => generateKnockoutPhase(store.payload, 1, req))
    expect(store.rows('tournament-matches').filter((m) => m.phase !== 'group').every((m) => m.referee != null)).toBe(true)
    expect(allIn(store.calls, 'tx1')).toBe(true)
  })

  it('a swiss bye is created through the transaction too', async () => {
    const store = fakeStore({
      tournaments: [tournament({ format: 'swiss', swiss_rounds: 3, status: 'registration_closed' })],
      'tournament-teams': [1, 2, 3, 4, 5].map((id) => team(id)),
    })
    await withTournamentTransaction(store.payload, 1, (req) => generateSwissRound(store.payload, 1, req))
    expect(store.rows('tournament-matches').filter((m) => m.away_team == null && m.status === 'finished')).toHaveLength(1)
    expect(allIn(store.calls, 'tx1')).toBe(true)
  })

  it('still runs without a transaction (demo seed)', async () => {
    const { teams, matches } = groupsFinished()
    const store = fakeStore({
      tournaments: [tournament({ format: 'groups', num_groups: 2, qualifiers_per_group: 2 })],
      'tournament-teams': teams,
      'tournament-matches': matches,
    })
    await expect(generateKnockoutPhase(store.payload, 1)).resolves.toMatchObject({ qualified: 4 })
  })
})
