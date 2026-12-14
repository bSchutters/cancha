import { describe, it, expect } from 'vitest'
import {
  runDraw,
  generateSchedule,
  generateKnockoutPhase,
  generateBracket,
  generateSwissRound,
  resetTournament,
  assignRefereesRandomly,
  devSeedTeams,
  enterScore,
} from './orchestrator'
import { fakeStore, type Doc } from './fake-payload-store'

const team = (id: number, extra: Doc = {}): Doc => ({
  id,
  tournament: 1,
  tenant: 1,
  name: `Team ${id}`,
  registration_status: 'confirmed',
  ...extra,
})
const tournament = (extra: Doc = {}): Doc => ({
  id: 1,
  tenant: 1,
  slug: 'cup',
  sport: 'football',
  status: 'registration_closed',
  format: 'groups',
  num_groups: 2,
  group_size: 4,
  referee_assignment: 'manual',
  ...extra,
})
const eight = () => [1, 2, 3, 4, 5, 6, 7, 8].map((id) => team(id))

describe('runDraw', () => {
  it('spreads the confirmed teams over the pools and hides them until the reveal', async () => {
    const store = fakeStore({ tournaments: [tournament()], 'tournament-teams': eight() })
    const result = await runDraw(store.payload, 1)
    expect(result.groups.map((g) => g.teams.length)).toEqual([4, 4])
    const labels = store.rows('tournament-teams').map((t) => t.group_label)
    expect(labels.filter((l) => l === 'A')).toHaveLength(4)
    expect(labels.filter((l) => l === 'B')).toHaveLength(4)
    expect(store.rows('tournaments')[0]).toMatchObject({ status: 'draw_done', draw_revealed: false })
  })

  it('ignores teams that are not confirmed', async () => {
    const teams = [...eight(), team(9, { registration_status: 'pending' }), team(10, { registration_status: 'waitlist' })]
    const store = fakeStore({ tournaments: [tournament()], 'tournament-teams': teams })
    await runDraw(store.payload, 1)
    expect(store.rows('tournament-teams').filter((t) => t.group_label)).toHaveLength(8)
  })

  it('refuses with fewer than 3 confirmed teams', async () => {
    const store = fakeStore({ tournaments: [tournament({ num_groups: 4 })], 'tournament-teams': [team(1), team(2)] })
    await expect(runDraw(store.payload, 1)).rejects.toMatchObject({ code: 'POOLS_TOO_SMALL', details: { teams: 2, maxGroups: 0 } })
  })

  it('never draws a pool of 2: 7 teams in 3 pools is refused, proposing 2 pools', async () => {
    const teams = [1, 2, 3, 4, 5, 6, 7].map((id) => team(id))
    const store = fakeStore({ tournaments: [tournament({ num_groups: 3 })], 'tournament-teams': teams })
    await expect(runDraw(store.payload, 1)).rejects.toMatchObject({
      code: 'POOLS_TOO_SMALL',
      details: { teams: 7, groups: 3, maxGroups: 2, minSize: 3 },
    })
    expect(store.rows('tournament-teams').every((t) => t.group_label == null)).toBe(true)
  })

  it('draws 9 teams into 3 pools of 3', async () => {
    const teams = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => team(id))
    const store = fakeStore({ tournaments: [tournament({ num_groups: 3 })], 'tournament-teams': teams })
    await runDraw(store.payload, 1)
    const sizes = Object.values(
      store.rows('tournament-teams').reduce<Record<string, number>>((m, t) => ({ ...m, [t.group_label]: (m[t.group_label] ?? 0) + 1 }), {}),
    )
    expect(sizes).toEqual([3, 3, 3])
  })

  it('refuses once a schedule exists, instead of orphaning it', async () => {
    const store = fakeStore({
      tournaments: [tournament()],
      'tournament-teams': eight(),
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'group' }],
    })
    await expect(runDraw(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(store.rows('tournament-teams').every((t) => t.group_label == null)).toBe(true)
  })

  it('reports an unknown tournament as not found', async () => {
    const store = fakeStore({ tournaments: [] })
    await expect(runDraw(store.payload, 404)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('generateSchedule', () => {
  const drawn = () => eight().map((t, i) => ({ ...t, group_label: i < 4 ? 'A' : 'B' }))

  it('creates every pool match once and puts the tournament live', async () => {
    const store = fakeStore({ tournaments: [tournament({ status: 'draw_done' })], 'tournament-teams': drawn() })
    const result = await generateSchedule(store.payload, 1)
    expect(result).toEqual({ created: 12, groups: 2 })
    const pairs = store.rows('tournament-matches').map((m) => [m.home_team, m.away_team].sort().join('-'))
    expect(new Set(pairs).size).toBe(12)
    expect(store.rows('tournaments')[0].status).toBe('live')
  })

  it('replaces an unscored schedule instead of adding to it', async () => {
    const store = fakeStore({ tournaments: [tournament({ status: 'live' })], 'tournament-teams': drawn() })
    await generateSchedule(store.payload, 1)
    await generateSchedule(store.payload, 1)
    expect(store.rows('tournament-matches')).toHaveLength(12)
  })

  it('refuses once a score is entered', async () => {
    const store = fakeStore({
      tournaments: [tournament({ status: 'live' })],
      'tournament-teams': drawn(),
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'group', score_home: 1, score_away: 0 }],
    })
    await expect(generateSchedule(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(store.rows('tournament-matches')).toHaveLength(1)
  })

  it('refuses before the draw', async () => {
    const store = fakeStore({ tournaments: [tournament()], 'tournament-teams': eight() })
    await expect(generateSchedule(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('does not reopen a finished tournament', async () => {
    const store = fakeStore({ tournaments: [tournament({ status: 'finished' })], 'tournament-teams': drawn() })
    await generateSchedule(store.payload, 1)
    expect(store.rows('tournaments')[0].status).toBe('finished')
  })

  it('assigns referees, never one on two matches of the same round', async () => {
    const store = fakeStore({
      tournaments: [tournament({ status: 'draw_done', referee_assignment: 'random' })],
      'tournament-teams': drawn(),
      'tournament-referees': [1, 2, 3, 4].map((id) => ({ id, tournament: 1, tenant: 1 })),
    })
    await generateSchedule(store.payload, 1)
    const matches = store.rows('tournament-matches')
    expect(matches.every((m) => m.referee != null)).toBe(true)
    const byRound = new Map<number, number[]>()
    for (const m of matches) byRound.set(m.round, [...(byRound.get(m.round) ?? []), m.referee])
    for (const refs of byRound.values()) expect(new Set(refs).size).toBe(Math.min(refs.length, 4))
  })
})

describe('generateKnockoutPhase', () => {
  function played(unfinished = 0) {
    const teams: Doc[] = eight().map((t, i) => ({ ...t, group_label: i < 4 ? 'A' : 'B' }))
    const matches: Doc[] = []
    let id = 1
    for (const label of ['A', 'B']) {
      const ids = teams.filter((t) => t.group_label === label).map((t) => t.id)
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++)
          matches.push({
            id: id++, tournament: 1, phase: 'group', group_label: label, round: 1, home_team: ids[i], away_team: ids[j],
            score_home: 3, score_away: 1, fairplay_winner: 'none', status: 'finished',
          })
    }
    for (let k = 0; k < unfinished; k++) Object.assign(matches[k], { score_home: null, score_away: null, status: 'scheduled' })
    return { teams, matches }
  }

  it('seeds the pool winners into the bracket', async () => {
    const { teams, matches } = played()
    const store = fakeStore({
      tournaments: [tournament({ status: 'live', qualifiers_per_group: 2 })],
      'tournament-teams': teams,
      'tournament-matches': matches,
    })
    const result = await generateKnockoutPhase(store.payload, 1)
    expect(result.qualified).toBe(4)
    const firstRound = store.rows('tournament-matches').filter((m) => m.phase === 'knockout' && m.home_team && m.away_team)
    const seeded = firstRound.flatMap((m) => [m.home_team, m.away_team])
    // The home team always won: the first two of each pool are teams 1, 2 and 5, 6.
    expect(seeded.sort()).toEqual([1, 2, 5, 6])
    // Every match but the last ones feeds a later one.
    expect(store.rows('tournament-matches').some((m) => m.next_match != null && m.next_slot)).toBe(true)
  })

  it('refuses while a pool match has no score', async () => {
    const { teams, matches } = played(1)
    const store = fakeStore({ tournaments: [tournament({ status: 'live' })], 'tournament-teams': teams, 'tournament-matches': matches })
    await expect(generateKnockoutPhase(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('refuses a second bracket on top of the first', async () => {
    const { teams, matches } = played()
    const store = fakeStore({ tournaments: [tournament({ status: 'live' })], 'tournament-teams': teams, 'tournament-matches': matches })
    await generateKnockoutPhase(store.payload, 1)
    const count = store.rows('tournament-matches').length
    await expect(generateKnockoutPhase(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(store.rows('tournament-matches')).toHaveLength(count)
  })

  it('refuses for a league, which has no finals', async () => {
    const store = fakeStore({ tournaments: [tournament({ format: 'league' })] })
    await expect(generateKnockoutPhase(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('refuses without any pool match', async () => {
    const store = fakeStore({ tournaments: [tournament({ status: 'live' })], 'tournament-teams': eight() })
    await expect(generateKnockoutPhase(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })
})

describe('generateBracket', () => {
  it('single elimination: refuses with fewer than two teams', async () => {
    const store = fakeStore({ tournaments: [tournament({ format: 'single_elim' })], 'tournament-teams': [team(1)] })
    await expect(generateBracket(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('single elimination: a field of 5 gets byes and every team appears once', async () => {
    const store = fakeStore({ tournaments: [tournament({ format: 'single_elim' })], 'tournament-teams': [1, 2, 3, 4, 5].map((id) => team(id)) })
    await generateBracket(store.payload, 1)
    const placed = store.rows('tournament-matches').flatMap((m) => [m.home_team, m.away_team]).filter((t) => t != null)
    expect(new Set(placed).size).toBe(placed.length)
    expect(placed.sort()).toEqual([1, 2, 3, 4, 5])
  })

  it('refuses a second bracket', async () => {
    const store = fakeStore({
      tournaments: [tournament({ format: 'single_elim' })],
      'tournament-teams': [team(1), team(2)],
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'knockout' }],
    })
    await expect(generateBracket(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('double elimination: refuses a field that is not a power of two', async () => {
    const store = fakeStore({ tournaments: [tournament({ format: 'double_elim' })], 'tournament-teams': [1, 2, 3, 4, 5, 6].map((id) => team(id)) })
    await expect(generateBracket(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('double elimination: sends losers to the losers bracket', async () => {
    const store = fakeStore({ tournaments: [tournament({ format: 'double_elim' })], 'tournament-teams': [1, 2, 3, 4].map((id) => team(id)) })
    await generateBracket(store.payload, 1)
    const winners = store.rows('tournament-matches').filter((m) => m.bracket_side === 'winners' && m.round === 1)
    expect(winners.length).toBe(2)
    expect(winners.every((m) => m.loser_next_match != null)).toBe(true)
    expect(store.rows('tournaments')[0].status).toBe('live')
  })
})

describe('generateSwissRound', () => {
  const swiss = (extra: Doc = {}) => tournament({ format: 'swiss', swiss_rounds: 2, ...extra })

  it('pairs every team, with a bye for an odd field', async () => {
    const store = fakeStore({ tournaments: [swiss()], 'tournament-teams': [1, 2, 3, 4, 5].map((id) => team(id)) })
    const result = await generateSwissRound(store.payload, 1)
    expect(result).toEqual({ round: 1, totalRounds: 2 })
    const matches = store.rows('tournament-matches')
    expect(matches).toHaveLength(3)
    const bye = matches.filter((m) => m.away_team == null)
    expect(bye).toHaveLength(1)
    expect(bye[0].status).toBe('finished')
  })

  it('refuses the next round while the current one is unfinished', async () => {
    const store = fakeStore({ tournaments: [swiss()], 'tournament-teams': [1, 2, 3, 4].map((id) => team(id)) })
    await generateSwissRound(store.payload, 1)
    await expect(generateSwissRound(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('does not pair the same teams twice and stops at the last round', async () => {
    const store = fakeStore({ tournaments: [swiss()], 'tournament-teams': [1, 2, 3, 4].map((id) => team(id)) })
    await generateSwissRound(store.payload, 1)
    for (const m of store.rows('tournament-matches')) Object.assign(m, { score_home: 1, score_away: 0, status: 'finished' })
    await generateSwissRound(store.payload, 1)
    const pairs = store.rows('tournament-matches').map((m) => [m.home_team, m.away_team].sort().join('-'))
    expect(new Set(pairs).size).toBe(pairs.length)
    for (const m of store.rows('tournament-matches')) Object.assign(m, { score_home: 1, score_away: 0, status: 'finished' })
    await expect(generateSwissRound(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })
})

describe('resetTournament', () => {
  it('deletes the matches, clears the pools and reopens registration, keeping the teams', async () => {
    const store = fakeStore({
      tournaments: [tournament({ status: 'live', draw_revealed: true })],
      'tournament-teams': eight().map((t) => ({ ...t, group_label: 'A' })),
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'group' }, { id: 51, tournament: 1, phase: 'knockout' }],
    })
    const result = await resetTournament(store.payload, 1)
    expect(result.deletedMatches).toBe(2)
    expect(store.rows('tournament-matches')).toHaveLength(0)
    expect(store.rows('tournament-teams')).toHaveLength(8)
    expect(store.rows('tournament-teams').every((t) => t.group_label == null)).toBe(true)
    expect(store.rows('tournaments')[0]).toMatchObject({ status: 'registration', draw_revealed: false })
  })

  it('resets the tournament with that id, not another organization’s whose slug is the same number', async () => {
    const store = fakeStore({
      tournaments: [
        tournament({ id: 1, tenant: 1, slug: '2', status: 'live' }),
        tournament({ id: 2, tenant: 2, slug: 'other-cup', status: 'live' }),
      ],
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'group' }],
    })
    await resetTournament(store.payload, '2')
    expect(store.rows('tournament-matches')).toHaveLength(1)
    expect(store.rows('tournaments').find((t) => t.id === 1)?.status).toBe('live')
    expect(store.rows('tournaments').find((t) => t.id === 2)?.status).toBe('registration')
  })

  it('touches no other tournament’s matches or teams', async () => {
    const store = fakeStore({
      tournaments: [tournament(), tournament({ id: 2, tenant: 2, slug: 'other' })],
      'tournament-teams': [team(1, { group_label: 'A' }), team(2, { tournament: 2, tenant: 2, group_label: 'A' })],
      'tournament-matches': [{ id: 50, tournament: 1 }, { id: 60, tournament: 2 }],
    })
    await resetTournament(store.payload, 1)
    expect(store.rows('tournament-matches').map((m) => m.id)).toEqual([60])
    expect(store.rows('tournament-teams').find((t) => t.id === 2)?.group_label).toBe('A')
  })
})

describe('resolving a tournament reference', () => {
  it('treats only a finite whole number as an id', async () => {
    const { isNumericRef } = await import('./orchestrator')
    expect(isNumericRef(2)).toBe(true)
    expect(isNumericRef('2')).toBe(true)
    expect(isNumericRef('cup')).toBe(false)
    expect(isNumericRef('02')).toBe(false)
    expect(isNumericRef('NaN')).toBe(false)
    expect(isNumericRef('Infinity')).toBe(false)
  })

  it('a reset by an unknown id is NOT_FOUND', async () => {
    const store = fakeStore({ tournaments: [tournament()] })
    await expect(resetTournament(store.payload, 404)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})

describe('assignRefereesRandomly', () => {
  it('refuses without referees', async () => {
    const store = fakeStore({ tournaments: [tournament()], 'tournament-matches': [{ id: 50, tournament: 1 }] })
    await expect(assignRefereesRandomly(store.payload, 1)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('works on the tournament with that id, not on a slug that looks like it', async () => {
    const store = fakeStore({
      tournaments: [tournament({ id: 1, slug: '2' }), tournament({ id: 2, tenant: 2, slug: 'other' })],
      'tournament-matches': [{ id: 50, tournament: 1, phase: 'group', round: 1 }, { id: 60, tournament: 2, phase: 'group', round: 1 }],
      'tournament-referees': [{ id: 7, tournament: 2, tenant: 2 }],
    })
    await assignRefereesRandomly(store.payload, 2)
    expect(store.rows('tournament-matches').find((m) => m.id === 60)?.referee).toBe(7)
    expect(store.rows('tournament-matches').find((m) => m.id === 50)?.referee).toBeUndefined()
  })
})

describe('dev helpers', () => {
  it('refuse when dev mode is off', async () => {
    const store = fakeStore({ tournaments: [tournament({ dev_mode: false })] })
    await expect(devSeedTeams(store.payload, 'cup')).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  it('seed up to the capacity, with unique names', async () => {
    const store = fakeStore({ tournaments: [tournament({ dev_mode: true })], 'tournament-teams': [team(1, { name: 'Les Lynx' })] })
    const result = await devSeedTeams(store.payload, 'cup')
    expect(result).toEqual({ created: 7, total: 8 })
    const names = store.rows('tournament-teams').map((t) => t.name)
    expect(new Set(names).size).toBe(8)
  })
})

describe('enterScore validation', () => {
  const store = () =>
    fakeStore({
      'tournament-matches': [
        { id: 1, tournament: 1, phase: 'group', status: 'scheduled' },
        { id: 2, tournament: 1, phase: 'knockout', status: 'scheduled' },
      ],
    })

  it.each([
    ['NaN', { scoreHome: Number.NaN, scoreAway: 1 }],
    ['negative', { scoreHome: -1, scoreAway: 1 }],
    ['decimal', { scoreHome: 1.5, scoreAway: 1 }],
    ['over 999', { scoreHome: 1000, scoreAway: 1 }],
  ])('refuses a %s score and writes nothing', async (_label, input) => {
    const s = store()
    await expect(enterScore(s.payload, 1, input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(s.calls.filter((c) => c.op === 'update')).toEqual([])
  })

  it('refuses a knockout draw without a decisive shootout', async () => {
    const s = store()
    await expect(enterScore(s.payload, 2, { scoreHome: 1, scoreAway: 1 })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(enterScore(s.payload, 2, { scoreHome: 1, scoreAway: 1, penaltyHome: 4, penaltyAway: 4 })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
  })

  it('keeps a shootout only for a knockout draw', async () => {
    const s = store()
    await enterScore(s.payload, 1, { scoreHome: 1, scoreAway: 1, penaltyHome: 5, penaltyAway: 4 })
    expect(s.rows('tournament-matches')[0]).toMatchObject({ score_home: 1, score_away: 1, penalty_home: null })
    await enterScore(s.payload, 2, { scoreHome: 1, scoreAway: 1, penaltyHome: 5, penaltyAway: 4 })
    expect(s.rows('tournament-matches')[1]).toMatchObject({ penalty_home: 5, penalty_away: 4 })
  })

  it('derives a set-based score from the sets won', async () => {
    const s = store()
    await enterScore(s.payload, 1, {
      scoreHome: 0,
      scoreAway: 0,
      setScores: [
        { home: 6, away: 3 },
        { home: 4, away: 6 },
        { home: 7, away: 5 },
      ],
    })
    expect(s.rows('tournament-matches')[0]).toMatchObject({ score_home: 2, score_away: 1 })
  })
})
