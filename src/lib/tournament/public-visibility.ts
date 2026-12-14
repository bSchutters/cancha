import type { PublicTournament } from './public-view'

type Visible = Pick<PublicTournament, 'status' | 'drawRevealed' | 'groups' | 'groupMatches'>

/**
 * Right after the draw, the pools stay hidden from the public until the TV reveal, so the
 * ceremony isn't spoiled. The group calendar gives the pools away too (who plays whom, and the
 * pool label), so it waits for the same reveal. Always shown once live or finished.
 */
export function publicVisibility(data: Visible) {
  const poolsRevealed = data.status !== 'draw_done' || data.drawRevealed
  return {
    poolsRevealed,
    hasGroups: poolsRevealed && data.groups.length > 0,
    hasGroupCalendar: poolsRevealed && data.groupMatches.length > 0,
  }
}
