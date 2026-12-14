import type { OutcomeProbabilities } from './poisson'

export type Confidence = 'low' | 'medium' | 'good'

export interface WinProbability extends OutcomeProbabilities {
  confidence: Confidence
}

export interface WinProbabilityInput {
  /** Elo expected score of the home team (win + half a draw), from `expectedScore`. */
  eloHome: number
  /** Poisson outcome for goal sports; null for sports without a goal model (Elo only). */
  poisson: OutcomeProbabilities | null
  matchesHome: number
  matchesAway: number
  /**
   * Matches a team plays in the group stage (group size - 1). For teams from groups of different
   * sizes, pass the larger, so neither team still has a group match to play.
   */
  groupStageMatches: number
  /** False when the two teams come from groups whose results never met. */
  comparable: boolean
}

/** Poisson's share of the blend: 0 at the start, half after 2 matches, never all of it. */
export function poissonWeight(matches: number): number {
  return matches / (matches + 2)
}

const LEVELS: Confidence[] = ['low', 'medium', 'good']

/** How much we know about these two teams: their own matches, not the tournament's total. */
export function confidenceLevel(
  matchesHome: number,
  matchesAway: number,
  groupStageMatches: number,
  comparable: boolean,
): Confidence {
  const n = Math.min(matchesHome, matchesAway)
  // A full group stage counts as good (pool of 3), but never on a single match: be honest.
  const fullGroupStage = groupStageMatches > 0 && n >= groupStageMatches && n >= 2
  // Index in LEVELS, so a non-comparable pair can drop one step.
  const level = n >= 3 || fullGroupStage ? 2 : n >= 2 ? 1 : 0
  return LEVELS[comparable ? level : Math.max(0, level - 1)]
}

/**
 * Home win / draw / away win for one match.
 * Goal sports blend Elo and Poisson; Elo is split into three outcomes using Poisson's draw share.
 * Other sports use Elo alone, with no draw shown (rare in rugby, impossible elsewhere).
 */
export function winProbability(input: WinProbabilityInput): WinProbability {
  const { eloHome, poisson, matchesHome, matchesAway, groupStageMatches, comparable } = input
  const confidence = confidenceLevel(matchesHome, matchesAway, groupStageMatches, comparable)
  if (!poisson) return { home: eloHome, draw: 0, away: 1 - eloHome, confidence }

  // Elo's expected score counts a draw as half a win: take half the draw share off each side.
  const draw = poisson.draw
  const eloWin = Math.max(0, eloHome - draw / 2)
  const eloLoss = Math.max(0, 1 - eloHome - draw / 2)
  // Clamping a lopsided Elo can push the total above 1; bring it back.
  const eloTotal = eloWin + draw + eloLoss
  const w = poissonWeight(Math.min(matchesHome, matchesAway))
  return {
    home: (1 - w) * (eloWin / eloTotal) + w * poisson.home,
    draw: (1 - w) * (draw / eloTotal) + w * draw,
    away: (1 - w) * (eloLoss / eloTotal) + w * poisson.away,
    confidence,
  }
}

/** Knockout: no draw survives, a level match goes to penalties, taken as a coin toss. */
export function advanceProbability(p: OutcomeProbabilities): { home: number; away: number } {
  return { home: p.home + p.draw / 2, away: p.away + p.draw / 2 }
}
