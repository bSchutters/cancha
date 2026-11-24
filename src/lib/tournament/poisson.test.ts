import { describe, it, expect } from 'vitest'
import { computePoissonModel, expectedGoals, outcomeProbabilities, START_GOALS_PER_TEAM } from './poisson'
import type { Id, MatchResult } from './types'

const m = (h: Id, a: Id, sh: number, sa: number): MatchResult => ({
  homeTeamId: h,
  awayTeamId: a,
  scoreHome: sh,
  scoreAway: sa,
  fairplayWinner: 'none',
})

const futsal = START_GOALS_PER_TEAM.futsal!
const ids = ['A', 'B', 'C', 'D', 'E']
const model = (matches: MatchResult[]) => computePoissonModel(ids, matches, futsal)

describe('outcomeProbabilities', () => {
  it('matches the hand-computed example: 1.5 vs 1.0 expected goals', () => {
    const p = outcomeProbabilities(1.5, 1.0)
    expect(p.home).toBeCloseTo(0.488, 2)
    expect(p.draw).toBeCloseTo(0.26, 2)
    expect(p.away).toBeCloseTo(0.252, 2)
  })

  it('sums to 1, even with handball-sized scores', () => {
    for (const [h, a] of [[1.5, 1.0], [25, 24]]) {
      const p = outcomeProbabilities(h, a)
      expect(p.home + p.draw + p.away).toBeCloseTo(1, 9)
    }
  })

  it('gives equal teams the same chance to win', () => {
    const p = outcomeProbabilities(2, 2)
    expect(p.home).toBeCloseTo(p.away)
  })
})

describe('computePoissonModel', () => {
  it('starts from the sport constant, every team average, before any match', () => {
    const { average, strengths } = model([])
    expect(average).toBe(futsal)
    for (const id of ids) expect(strengths.get(id)).toEqual({ attack: 1, defence: 1 })
  })

  it('never turns a 0 into a certainty: a team beaten 0-3 keeps half an attack and a chance', () => {
    const md = model([m('A', 'B', 3, 0)])
    expect(md.strengths.get('B')!.attack).toBeCloseTo(0.5)
    const goals = expectedGoals(md, 'A', 'B')
    expect(outcomeProbabilities(goals.home, goals.away).away).toBeGreaterThan(0.05)
  })

  it('moves the tournament average towards its real goals, without dropping the sport constant', () => {
    // Four 6-6 matches: 6 goals per team per match, against a futsal constant of 3.
    const { average } = model([m('A', 'B', 6, 6), m('C', 'D', 6, 6), m('A', 'C', 6, 6), m('B', 'D', 6, 6)])
    expect(average).toBeGreaterThan(futsal)
    expect(average).toBeLessThan(6)
    // The constant weighs like 4 matches: (3 x 4 + 24) / (4 + 4).
    expect(average).toBeCloseTo(4.5)
  })

  it('lets real results take over: a team scoring 6 a match is rated well above average', () => {
    const { strengths } = model([m('A', 'B', 6, 0), m('A', 'C', 6, 0), m('A', 'D', 6, 0)])
    expect(strengths.get('A')!.attack).toBeGreaterThan(1.5)
  })

  it('does not depend on the order of the matches', () => {
    const matches = [m('A', 'B', 3, 1), m('C', 'A', 2, 2), m('B', 'C', 0, 4)]
    expect(model([...matches].reverse())).toEqual(model(matches))
  })

  it('ignores unplayed matches, half-entered scores and byes', () => {
    const played = [m('A', 'B', 3, 1)]
    const unplayed: MatchResult = { ...m('A', 'C', 0, 0), scoreHome: null, scoreAway: null }
    const halfEntered: MatchResult = { ...m('A', 'C', 2, 0), scoreAway: null }
    const homeMissing: MatchResult = { ...m('A', 'C', 0, 2), scoreHome: null }
    const bye: MatchResult = { homeTeamId: 'A', awayTeamId: null, scoreHome: null, scoreAway: null, fairplayWinner: 'none' }
    expect(model([...played, unplayed, halfEntered, homeMissing, bye])).toEqual(model(played))
  })

  it('multiplies my attack by their defence and the average', () => {
    // Values chosen so that any wrong pairing (their attack, my defence…) gives another number.
    const md = {
      average: 2,
      strengths: new Map<Id, { attack: number; defence: number }>([
        ['H', { attack: 2, defence: 0.5 }],
        ['A', { attack: 0.5, defence: 3 }],
      ]),
    }
    expect(expectedGoals(md, 'H', 'A')).toEqual({ home: 12, away: 0.5 })
  })

  it('still rates a team found in a match but missing from the team list', () => {
    const missing = computePoissonModel(['A'], [m('A', 'Z', 0, 4)], futsal)
    const listed = computePoissonModel(['A', 'Z'], [m('A', 'Z', 0, 4)], futsal)
    expect(missing.strengths.get('Z')).toEqual(listed.strengths.get('Z'))
  })

  it('treats a team missing from the model as average', () => {
    expect(expectedGoals(model([]), 'X', 'Y')).toEqual({ home: futsal, away: futsal })
  })

  it('gives more expected goals to a better attack and against a weaker defence', () => {
    // A scores a lot, B little; D concedes a lot, E little.
    const md = model([m('A', 'D', 5, 1), m('B', 'E', 1, 0), m('C', 'D', 4, 0), m('C', 'E', 1, 0)])
    expect(expectedGoals(md, 'A', 'C').home).toBeGreaterThan(expectedGoals(md, 'B', 'C').home)
    expect(expectedGoals(md, 'C', 'D').home).toBeGreaterThan(expectedGoals(md, 'C', 'E').home)
  })
})
