import { describe, it, expect } from 'vitest'
import { forecastMatches, playOrder, toPercents, type ForecastMatch } from './match-forecast'
import { computeEloRatings, expectedScore } from './elo'
import { computePoissonModel, expectedGoals, outcomeProbabilities, START_GOALS_PER_TEAM } from './poisson'
import { winProbability } from './win-probability'
import type { Id } from './types'

let nextId = 0
function match(
  home: Id | null,
  away: Id | null,
  score: [number, number] | null,
  extra: Partial<ForecastMatch> = {},
): ForecastMatch {
  return {
    id: `m${nextId++}`,
    phase: 'group',
    round: 1,
    scheduledTime: '10:00',
    homeTeamId: home,
    awayTeamId: away,
    scoreHome: score ? score[0] : null,
    scoreAway: score ? score[1] : null,
    status: score ? 'finished' : 'scheduled',
    ...extra,
  }
}

const pools = (entries: Record<string, string[]>) =>
  new Map<Id, string>(Object.entries(entries).flatMap(([g, ids]) => ids.map((id) => [id, g] as [Id, string])))

const sum = (p: { home: number; draw: number; away: number }) => p.home + p.draw + p.away

describe('forecastMatches', () => {
  it('replays results in play order (phase, round, time), whatever the input order', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const r1 = match('a', 'b', [5, 0], { round: 1, scheduledTime: '10:00' })
    const r2 = match('b', 'a', [1, 0], { round: 2, scheduledTime: '10:20' })
    const ko = match('a', 'b', [2, 0], { phase: 'knockout', round: 1, scheduledTime: '11:00' })
    const next = match('a', 'b', null, { phase: 'knockout', round: 2, scheduledTime: '12:00' })

    // Order genuinely matters to Elo here, so the test would catch a missing sort.
    const asPlayed = [r1, r2, ko]
    const ids = ['a', 'b', 'c']
    const results = (ms: ForecastMatch[]) =>
      ms.map((m) => ({ homeTeamId: m.homeTeamId!, awayTeamId: m.awayTeamId, scoreHome: m.scoreHome, scoreAway: m.scoreAway, fairplayWinner: 'none' as const }))
    const right = computeEloRatings(ids, results(asPlayed), 'points')
    const wrong = computeEloRatings(ids, results([ko, r2, r1]), 'points')
    expect(right.get('a')).not.toBeCloseTo(wrong.get('a')!, 6)

    const shuffled = forecastMatches([next, ko, r2, r1], { sport: 'basket', groupOf })
    expect(shuffled.get(next.id)!.home).toBeCloseTo(expectedScore(right.get('a')!, right.get('b')!), 10)
  })

  it('orders by time within a round', () => {
    const early = match('a', 'b', [1, 0], { round: 1, scheduledTime: '09:00' })
    const late = match('a', 'b', [1, 0], { round: 1, scheduledTime: '10:00' })
    expect(playOrder(late, early)).toBeGreaterThan(0)
    expect(playOrder(early, late)).toBeLessThan(0)
  })

  it('orders the finals by time first (double elimination numbers its brackets apart)', () => {
    const losersR4 = match('a', 'b', [1, 0], { phase: 'knockout', round: 4, scheduledTime: '11:00' })
    const winnersR3 = match('c', 'd', [1, 0], { phase: 'knockout', round: 3, scheduledTime: '11:20' })
    expect(playOrder(losersR4, winnersR3)).toBeLessThan(0)
  })

  it('ignores a Swiss bye: not played, not counted, not forecast', () => {
    const groupOf = new Map<Id, string>()
    const bye = match('a', null, [0, 0], { phase: 'group' })
    const next = match('a', 'b', null, { round: 2 })
    const f = forecastMatches([bye, next], { sport: 'futsal', groupOf })
    expect(f.has(bye.id)).toBe(false)
    expect(f.get(next.id)!.home).toBeCloseTo(f.get(next.id)!.away, 10)
  })

  it('sorts knockout round 1 after the last group round', () => {
    const group = match('a', 'b', [1, 0], { round: 3 })
    const ko = match('a', 'b', [1, 0], { phase: 'knockout', round: 1 })
    expect(playOrder(group, ko)).toBeLessThan(0)
    expect(playOrder(ko, group)).toBeGreaterThan(0)
  })

  it('reads the regulation score only: a draw won on penalties stays a draw', () => {
    const groupOf = pools({ A: ['a', 'b'] })
    // Extra PublicMatch fields ride along; the forecast must not look at them.
    const shootout = { ...match('a', 'b', [1, 1], { phase: 'knockout' }), penaltyWinner: 'home', penaltyHome: 5, penaltyAway: 4 }
    const next = match('a', 'b', null, { phase: 'knockout', round: 2 })
    const f = forecastMatches([shootout, next], { sport: 'futsal', groupOf }).get(next.id)!
    expect(f.home).toBeCloseTo(f.away, 10)
  })

  it('uses Elo alone, with no draw, for a sport without a Poisson constant', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const played = match('a', 'c', [80, 60])
    const next = match('a', 'b', null, { round: 2 })
    const f = forecastMatches([played, next], { sport: 'basket', groupOf }).get(next.id)!
    const elo = computeEloRatings(['a', 'b', 'c'], [{ homeTeamId: 'a', awayTeamId: 'c', scoreHome: 80, scoreAway: 60, fairplayWinner: 'none' }], 'points')
    expect(f.draw).toBe(0)
    expect(f.home).toBeCloseTo(expectedScore(elo.get('a')!, elo.get('b')!), 10)
    expect(f.home).toBeGreaterThan(0.5)
  })

  it('blends in Poisson for a goal sport: a draw is possible and the three outcomes sum to 1', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const next = match('a', 'b', null, { round: 2 })
    const f = forecastMatches([match('a', 'c', [3, 1]), next], { sport: 'futsal', groupOf }).get(next.id)!
    expect(f.draw).toBeGreaterThan(0)
    expect(sum(f)).toBeCloseTo(1, 10)
    expect(f.home).toBeGreaterThan(f.away)
  })

  it('feeds the blend with the Elo and Poisson of the played results', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const played = [match('a', 'c', [3, 1]), match('b', 'c', [0, 2], { round: 2 })]
    const next = match('a', 'b', null, { round: 3 })
    const f = forecastMatches([...played, next], { sport: 'futsal', groupOf }).get(next.id)!

    const ids = ['a', 'b', 'c']
    const results = played.map((m) => ({ homeTeamId: m.homeTeamId!, awayTeamId: m.awayTeamId, scoreHome: m.scoreHome, scoreAway: m.scoreAway, fairplayWinner: 'none' as const }))
    const elo = computeEloRatings(ids, results, 'goals')
    const model = computePoissonModel(ids, results, START_GOALS_PER_TEAM.futsal!)
    const goals = expectedGoals(model, 'a', 'b')
    const expected = winProbability({
      eloHome: expectedScore(elo.get('a')!, elo.get('b')!),
      poisson: outcomeProbabilities(goals.home, goals.away),
      matchesHome: 1,
      matchesAway: 1,
      groupStageMatches: 2,
      comparable: true,
    })
    expect(f).toEqual({ ...expected, home: expect.closeTo(expected.home, 10), draw: expect.closeTo(expected.draw, 10), away: expect.closeTo(expected.away, 10) })
  })

  it('ignores a finished match whose score was erased', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const erased = { ...match('a', 'c', [4, 0]), scoreHome: null, scoreAway: null }
    const next = match('a', 'b', null, { round: 2 })
    const f = forecastMatches([erased, next], { sport: 'futsal', groupOf })
    expect(f.size).toBe(1)
    expect(f.get(next.id)!.home).toBeCloseTo(f.get(next.id)!.away, 10)
    expect(f.has(erased.id)).toBe(false)
  })

  // Pool A has 3 teams (2 group matches each), pool B has 4 (3 each).
  const uneven = pools({ A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3', 'b4'] })
  const groupGames = [
    match('a1', 'a2', [1, 0]),
    match('a1', 'a3', [1, 0], { round: 2 }),
    match('b1', 'b2', [1, 0]),
    match('b1', 'b3', [1, 0], { round: 2 }),
  ]

  it('measures the group stage on the larger of the two pools', () => {
    // a1 and b1 have 2 matches each: a full stage for pool A (good), not for pool B (medium).
    const link = match('a2', 'b2', [1, 0], { phase: 'knockout', round: 1 })
    const next = match('a1', 'b1', null, { phase: 'knockout', round: 2 })
    const f = forecastMatches([...groupGames, link, next], { sport: 'futsal', groupOf: uneven }).get(next.id)!
    expect(f.confidence).toBe('medium')
    // Same answer with the larger pool on the home side.
    const swapped = match('b1', 'a1', null, { phase: 'knockout', round: 2 })
    const g = forecastMatches([...groupGames, link, swapped], { sport: 'futsal', groupOf: uneven }).get(swapped.id)!
    expect(g.confidence).toBe('medium')
  })

  it('links pools transitively: A met B and B met C, so A and C are comparable', () => {
    const three = pools({ A: ['a1', 'a2', 'a3'], B: ['b1', 'b2', 'b3'], C: ['c1', 'c2', 'c3'] })
    const games = [
      match('a1', 'a2', [1, 0]),
      match('a1', 'a3', [1, 0], { round: 2 }),
      match('c1', 'c2', [1, 0]),
      match('c1', 'c3', [1, 0], { round: 2 }),
      match('a2', 'b2', [1, 0], { phase: 'knockout', round: 1 }),
      match('b3', 'c2', [1, 0], { phase: 'knockout', round: 1 }),
    ]
    const next = match('a1', 'c1', null, { phase: 'knockout', round: 2 })
    // Pools of 3: two matches each is a full group stage -> good when comparable.
    expect(forecastMatches([...games, next], { sport: 'futsal', groupOf: three }).get(next.id)!.confidence).toBe('good')
  })

  it('drops one confidence level for pools whose results never met', () => {
    const next = match('a1', 'b1', null, { phase: 'knockout', round: 1 })
    const f = forecastMatches([...groupGames, next], { sport: 'futsal', groupOf: uneven }).get(next.id)!
    expect(f.confidence).toBe('low')
  })

  it('treats two teams of the same pool as comparable', () => {
    const next = match('b1', 'b2', null, { round: 3 })
    const games = [...groupGames, match('b2', 'b4', [1, 0], { round: 2 })]
    const f = forecastMatches([...games, next], { sport: 'futsal', groupOf: uneven }).get(next.id)!
    expect(f.confidence).toBe('medium')
  })

  it('gives a knockout match two outcomes that sum to 1 (no draw survives)', () => {
    const groupOf = pools({ A: ['a', 'b', 'c'] })
    const next = match('a', 'b', null, { phase: 'knockout', round: 1 })
    const f = forecastMatches([match('a', 'c', [2, 2]), next], { sport: 'futsal', groupOf }).get(next.id)!
    expect(f.draw).toBe(0)
    expect(f.home + f.away).toBeCloseTo(1, 10)
    const third = match('a', 'b', null, { phase: 'classification', round: 1 })
    const c = forecastMatches([match('a', 'c', [2, 2]), third], { sport: 'futsal', groupOf }).get(third.id)!
    expect(c.draw).toBe(0)
  })

  it('forecasts only upcoming matches whose two teams are known', () => {
    const groupOf = pools({ A: ['a', 'b'] })
    const played = match('a', 'b', [1, 0])
    const tbd = match('a', null, null, { phase: 'knockout' })
    const f = forecastMatches([played, tbd], { sport: 'futsal', groupOf })
    expect(f.size).toBe(0)
  })

  it('counts teams without a pool as one field (single elimination)', () => {
    const next = match('x', 'y', null, { phase: 'knockout', round: 2 })
    const games = [
      match('x', 'z', [1, 0], { phase: 'knockout', round: 1 }),
      match('y', 'w', [1, 0], { phase: 'knockout', round: 1 }),
    ]
    const f = forecastMatches([...games, next], { sport: 'futsal', groupOf: new Map() }).get(next.id)!
    expect(f.confidence).toBe('low')
    expect(f.home).toBeCloseTo(0.5, 10)
  })

  it('still rates and counts teams missing from the pool map', () => {
    const games = [
      match('x', 'z', [3, 0], { phase: 'knockout', round: 1 }),
      match('x', 'w', [3, 0], { phase: 'knockout', round: 2 }),
      match('x', 'v', [3, 0], { phase: 'knockout', round: 3 }),
      match('y', 'u', [0, 0], { phase: 'knockout', round: 1 }),
      match('y', 't', [0, 0], { phase: 'knockout', round: 2 }),
      match('y', 's', [0, 0], { phase: 'knockout', round: 3 }),
    ]
    const next = match('x', 'y', null, { phase: 'knockout', round: 4 })
    const f = forecastMatches([...games, next], { sport: 'basket', groupOf: new Map() }).get(next.id)!
    expect(f.home).toBeGreaterThan(0.5)
    expect(f.confidence).toBe('good')
  })
})

describe('toPercents', () => {
  it('splits two outcomes into whole percentages that sum to 100', () => {
    expect(toPercents({ home: 0.624, draw: 0, away: 0.376 })).toEqual({ home: 62, draw: 0, away: 38 })
  })

  it('keeps three outcomes at 100 when each one rounds up', () => {
    expect(toPercents({ home: 0.335, draw: 0.335, away: 0.33 })).toEqual({ home: 34, draw: 33, away: 33 })
  })

  it('never shows a negative share when away is close to 0', () => {
    const p = toPercents({ home: 0.505, draw: 0.495, away: 0 })
    expect(p).toEqual({ home: 51, draw: 49, away: 0 })
  })

  it('lets a tiny draw round to 0', () => {
    const p = toPercents({ home: 0.9, draw: 0.004, away: 0.096 })
    expect(p.home + p.draw + p.away).toBe(100)
    expect(p.draw).toBe(0)
  })
})
