import type { Standing } from './types'

/**
 * The server ranks each pool with the sport's own tie-breakers and sends `rank`. Keep that order;
 * the fallback (points, goal difference, goals for, name) only orders rows that share a rank or
 * come without one, so the list never jumps between two refreshes.
 */
export function sortStandings(rows: readonly Standing[]): Standing[] {
  return [...rows].sort((a, b) => {
    const ra = a.rank > 0 ? a.rank : Number.MAX_SAFE_INTEGER
    const rb = b.rank > 0 ? b.rank : Number.MAX_SAFE_INTEGER
    return (
      ra - rb ||
      b.points - a.points ||
      b.goalDifference - a.goalDifference ||
      b.goalsFor - a.goalsFor ||
      a.teamName.localeCompare(b.teamName)
    )
  })
}
