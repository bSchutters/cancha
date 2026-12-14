import { describe, it, expect } from 'vitest'
import { advanceProbability, confidenceLevel, poissonWeight, winProbability, type WinProbabilityInput } from './win-probability'

const poisson = { home: 0.5, draw: 0.25, away: 0.25 }
const input = (over: Partial<WinProbabilityInput>): WinProbabilityInput => ({
  eloHome: 0.6,
  poisson,
  matchesHome: 2,
  matchesAway: 2,
  groupStageMatches: 3,
  comparable: true,
  ...over,
})
const total = (p: { home: number; draw: number; away: number }) => p.home + p.draw + p.away

describe('poissonWeight', () => {
  it('starts at 0, reaches half after 2 matches and never all of it', () => {
    expect(poissonWeight(0)).toBe(0)
    expect(poissonWeight(2)).toBe(0.5)
    expect(poissonWeight(1000)).toBeLessThan(1)
  })
})

describe('confidenceLevel', () => {
  it('is low up to 1 match, medium at 2, good from 3', () => {
    expect(confidenceLevel(0, 0, 5, true)).toBe('low')
    expect(confidenceLevel(1, 1, 5, true)).toBe('low')
    expect(confidenceLevel(2, 2, 5, true)).toBe('medium')
    expect(confidenceLevel(3, 3, 5, true)).toBe('good')
  })

  it('is good once a pool of 3 has played its whole group stage (2 matches)', () => {
    expect(confidenceLevel(2, 2, 2, true)).toBe('good')
  })

  it('never says good on a single match, even when a pool of 2 is over', () => {
    expect(confidenceLevel(1, 1, 1, true)).toBe('low')
  })

  it('goes by the team that has played the least, on either side', () => {
    expect(confidenceLevel(5, 1, 3, true)).toBe('low')
    expect(confidenceLevel(1, 5, 3, true)).toBe('low')
  })

  it('stays low at 0 match in a tournament without a group stage', () => {
    expect(confidenceLevel(0, 0, 0, true)).toBe('low')
  })

  it('drops one level for teams that were never compared, never below low', () => {
    expect(confidenceLevel(3, 3, 3, false)).toBe('medium')
    expect(confidenceLevel(2, 2, 3, false)).toBe('low')
    expect(confidenceLevel(0, 0, 3, false)).toBe('low')
  })
})

describe('winProbability', () => {
  it('uses Elo alone, with no draw, for sports without a goal model', () => {
    const p = winProbability(input({ eloHome: 0.7, poisson: null }))
    expect(p.home).toBeCloseTo(0.7)
    expect(p.draw).toBe(0)
    expect(p.away).toBeCloseTo(0.3)
  })

  it('is all Elo before any match, split into three outcomes with Poisson draw share', () => {
    // Elo 0.6 counts a draw as half a win: 0.6 - 0.25/2 = 0.475 win, 0.4 - 0.125 = 0.275 loss.
    const p = winProbability(input({ matchesHome: 0, matchesAway: 0 }))
    expect(p.home).toBeCloseTo(0.475)
    expect(p.draw).toBeCloseTo(0.25)
    expect(p.away).toBeCloseTo(0.275)
  })

  it('weighs Poisson by the team that has played the least', () => {
    // 4 matches against 0: Poisson knows nothing about one side, so its weight stays at 0.
    for (const [matchesHome, matchesAway] of [[4, 0], [0, 4]]) {
      const p = winProbability(input({ matchesHome, matchesAway }))
      expect(p.home).toBeCloseTo(0.475)
      expect(p.away).toBeCloseTo(0.275)
    }
  })

  it('returns the confidence of the match, in both the blend and the Elo-only case', () => {
    expect(winProbability(input({ comparable: false })).confidence).toBe('low')
    expect(winProbability(input({ poisson: null, matchesHome: 3, matchesAway: 3 })).confidence).toBe('good')
  })

  it('is half Elo, half Poisson after 2 matches each', () => {
    const p = winProbability(input({}))
    expect(p.home).toBeCloseTo((0.475 + 0.5) / 2)
    expect(p.draw).toBeCloseTo(0.25)
    expect(p.away).toBeCloseTo((0.275 + 0.25) / 2)
  })

  it('always sums to 1, even when a lopsided Elo leaves no room for a win', () => {
    // 0.05 - 0.3/2 < 0: the home win share is clamped to 0, then the total is brought back to 1.
    const p = winProbability(input({ eloHome: 0.05, poisson: { home: 0.1, draw: 0.3, away: 0.6 }, matchesHome: 1, matchesAway: 1 }))
    expect(total(p)).toBeCloseTo(1, 9)
    expect(p.home).toBeGreaterThanOrEqual(0)
  })

  it('clamps and rescales Elo exactly, on the home side', () => {
    // All Elo (0 match): win 0, draw 0.3, loss 0.95 - 0.15 = 0.8, over a total of 1.1.
    const p = winProbability(input({ eloHome: 0.05, poisson: { home: 0.1, draw: 0.3, away: 0.6 }, matchesHome: 0, matchesAway: 0 }))
    expect(p.home).toBe(0)
    expect(p.draw).toBeCloseTo(0.3 / 1.1)
    expect(p.away).toBeCloseTo(0.8 / 1.1)
  })

  it('clamps and rescales Elo exactly, on the away side', () => {
    const p = winProbability(input({ eloHome: 0.95, poisson: { home: 0.6, draw: 0.3, away: 0.1 }, matchesHome: 0, matchesAway: 0 }))
    expect(p.away).toBe(0)
    expect(p.home).toBeCloseTo(0.8 / 1.1)
    expect(p.draw).toBeCloseTo(0.3 / 1.1)
  })
})

describe('advanceProbability', () => {
  it('adds half the draw to each side: a level match goes to penalties', () => {
    const p = advanceProbability({ home: 0.4, draw: 0.3, away: 0.3 })
    expect(p.home).toBeCloseTo(0.55)
    expect(p.away).toBeCloseTo(0.45)
  })
})
