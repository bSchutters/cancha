import { describe, it, expect } from 'vitest'
import { computeEloRatings, expectedScore, marginMultiplier, ELO_START } from './elo'
import type { Id, MatchResult } from './types'
import type { ScoreLabel } from '../sport'

const m = (h: Id, a: Id, sh: number, sa: number): MatchResult => ({
  homeTeamId: h,
  awayTeamId: a,
  scoreHome: sh,
  scoreAway: sa,
  fairplayWinner: 'none',
})

const ids = ['A', 'B', 'C', 'D', 'E']
const ratings = (matches: MatchResult[]) => computeEloRatings(ids, matches, 'goals')

describe('computeEloRatings', () => {
  it('keeps teams that have not played at the start rating, as an even match', () => {
    const r = ratings([])
    expect(r.get('A')).toBe(ELO_START)
    expect(expectedScore(r.get('A')!, r.get('B')!)).toBe(0.5)
  })

  it('moves the winner up and the loser down by the same amount', () => {
    const r = ratings([m('A', 'B', 2, 0), m('C', 'A', 1, 1), m('B', 'C', 3, 1)])
    const total = ids.reduce((sum, id) => sum + r.get(id)!, 0)
    expect(total).toBeCloseTo(ELO_START * ids.length)
    const one = ratings([m('A', 'B', 2, 0)])
    expect(one.get('A')! - ELO_START).toBeCloseTo(ELO_START - one.get('B')!)
    expect(one.get('A')).toBeGreaterThan(ELO_START)
  })

  it('does not move two equal teams that draw', () => {
    const r = ratings([m('A', 'B', 1, 1)])
    expect(r.get('A')).toBe(ELO_START)
    expect(r.get('B')).toBe(ELO_START)
  })

  it('lowers the favourite when it draws with an underdog', () => {
    const before = ratings([m('A', 'C', 2, 0)]).get('A')!
    const after = ratings([m('A', 'C', 2, 0), m('A', 'B', 1, 1)]).get('A')!
    expect(after).toBeLessThan(before)
  })

  it('gives more for beating a strong team than a weak one', () => {
    // C wins first (strong), D loses first (weak); then A beats each of them 1-0.
    const vsStrong = ratings([m('C', 'E', 1, 0), m('A', 'C', 1, 0)]).get('A')!
    const vsWeak = ratings([m('E', 'D', 1, 0), m('A', 'D', 1, 0)]).get('A')!
    expect(vsStrong).toBeGreaterThan(vsWeak)
  })

  it('pins K = 40: a 1-0 between equal teams moves the winner to about 1533.9', () => {
    expect(ratings([m('A', 'B', 1, 0)]).get('A')).toBeCloseTo(1533.86, 2)
  })

  it('gives more for a wider win', () => {
    const gain = (sh: number) => ratings([m('A', 'B', sh, 0)]).get('A')! - ELO_START
    expect(gain(3)).toBeGreaterThan(gain(1))
  })

  it('weighs the margin with 1 + ln(margin + 1): a draw counts, a rout is damped', () => {
    expect(marginMultiplier(0, 'goals')).toBe(1)
    expect(marginMultiplier(1, 'goals')).toBeCloseTo(1 + Math.LN2)
    expect(marginMultiplier(3, 'goals')).toBeCloseTo(1 + Math.log(4))
  })

  it('weighs a 15-point basketball margin like a 1.5-goal margin', () => {
    expect(marginMultiplier(15, 'points')).toBeCloseTo(marginMultiplier(1.5, 'goals'))
  })

  it('scales the margin by the score type it is given', () => {
    const gain = (match: MatchResult, label: ScoreLabel) =>
      computeEloRatings(ids, [match], label).get('A')! - ELO_START
    expect(gain(m('A', 'B', 15, 0), 'points')).toBeLessThan(gain(m('A', 'B', 15, 0), 'goals'))
    expect(gain(m('A', 'B', 2, 0), 'sets')).toBeCloseTo(gain(m('A', 'B', 2, 0), 'goals'))
  })

  it('gives the same result for an away win as for a home win', () => {
    const awayWin = ratings([m('A', 'B', 0, 2)]).get('B')!
    const homeWin = ratings([m('B', 'A', 2, 0)]).get('B')!
    expect(awayWin).toBeCloseTo(homeWin)
  })

  it('ignores unplayed matches, half-entered scores and byes', () => {
    const played = [m('A', 'B', 2, 0)]
    const unplayed: MatchResult = { ...m('A', 'C', 0, 0), scoreHome: null, scoreAway: null }
    const halfEntered: MatchResult = { ...m('A', 'C', 2, 0), scoreAway: null }
    const bye: MatchResult = { homeTeamId: 'A', awayTeamId: null, scoreHome: null, scoreAway: null, fairplayWinner: 'none' }
    // Teams already differ, so a wrongly counted 0-0 would move them.
    const r = ratings([...played, unplayed, halfEntered, bye])
    expect(r).toEqual(ratings(played))
    expect(r.size).toBe(ids.length)
  })

  it('rates a team missing from the team list from the start rating, without dropping the match', () => {
    const r = computeEloRatings(['A'], [m('A', 'Z', 1, 0)], 'goals')
    expect(r.get('Z')).toBeCloseTo(ELO_START - (r.get('A')! - ELO_START))
  })

  it('depends on the order the matches were played', () => {
    const cFirst = ratings([m('C', 'D', 1, 0), m('A', 'C', 1, 0)]).get('A')!
    const aFirst = ratings([m('A', 'C', 1, 0), m('C', 'D', 1, 0)]).get('A')!
    expect(cFirst).not.toBeCloseTo(aFirst)
  })

  it('gives a clear but not certain edge after a 3-0 group against a 0-3 group', () => {
    const r = ratings([
      m('A', 'C', 2, 0),
      m('B', 'C', 0, 2),
      m('A', 'D', 2, 0),
      m('B', 'D', 0, 2),
      m('A', 'E', 2, 0),
      m('B', 'E', 0, 2),
    ])
    const p = expectedScore(r.get('A')!, r.get('B')!)
    expect(p).toBeGreaterThan(0.7)
    expect(p).toBeLessThan(0.9)
  })
})
