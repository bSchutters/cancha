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

/**
 * The same rule for screens that render whole panels (the TV): before the reveal, drop the pools,
 * the group matches and their place in the programme, so no panel can show them.
 */
export function hidePoolsUntilReveal<T extends Visible & Pick<PublicTournament, 'programme'>>(data: T): T {
  if (publicVisibility(data).poolsRevealed) return data
  return {
    ...data,
    groups: [],
    groupMatches: [],
    programme: data.programme.filter((m) => m.phase !== 'group'),
  }
}
