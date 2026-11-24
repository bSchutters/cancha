import type { ScoreLabel } from '../sport'
import type { Id, MatchResult } from './types'

export const ELO_START = 1500
// High for Elo: a team plays 3 to 7 matches, so ratings must move fast enough to say something.
const ELO_K = 40

// Typical margin per score type, so a 15-point basketball win weighs like a 1.5-goal futsal win.
// A fixed guess rather than tournament data: it works from the very first match.
const MARGIN_SCALE: Record<ScoreLabel, number> = { goals: 1, sets: 1, points: 10 }

/** Expected score of A against B: 1 = sure win, 0.5 = even. */
export function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400))
}

/** 1 for a draw, then grows slowly (log) with the margin, so a rout cannot swamp the ratings. */
export function marginMultiplier(margin: number, label: ScoreLabel): number {
  return 1 + Math.log(Math.abs(margin) / MARGIN_SCALE[label] + 1)
}

/**
 * Replays finished matches and returns each team's rating.
 *
 * Elo is sequential: `matches` must be in the order they were played (round, then time).
 * Unplayed matches and byes are skipped; a team that has not played keeps ELO_START.
 * A team found in a match but missing from `teamIds` starts at ELO_START and appears in the
 * result: dropping the match instead would also hide it from its opponent's rating.
 * A knockout draw settled on penalties counts as a draw: the shootout says little about strength.
 */
export function computeEloRatings(
  teamIds: readonly Id[],
  matches: readonly MatchResult[],
  label: ScoreLabel,
): Map<Id, number> {
  const ratings = new Map<Id, number>(teamIds.map((id) => [id, ELO_START]))
  for (const m of matches) {
    if (m.awayTeamId == null || m.scoreHome == null || m.scoreAway == null) continue
    const home = ratings.get(m.homeTeamId) ?? ELO_START
    const away = ratings.get(m.awayTeamId) ?? ELO_START
    const actual = m.scoreHome > m.scoreAway ? 1 : m.scoreHome < m.scoreAway ? 0 : 0.5
    const delta =
      ELO_K * marginMultiplier(m.scoreHome - m.scoreAway, label) * (actual - expectedScore(home, away))
    // Zero-sum: what one team gains, the other loses.
    ratings.set(m.homeTeamId, home + delta)
    ratings.set(m.awayTeamId, away - delta)
  }
  return ratings
}
