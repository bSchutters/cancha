import type { DrawnGroup, TeamRef } from './types'
import { makeRng, shuffle, type Rng } from './rng'

const GROUP_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export function groupLabel(index: number): string {
  if (index < GROUP_LABELS.length) return GROUP_LABELS[index]
  // AA, AB… for very large tournaments
  const first = Math.floor(index / GROUP_LABELS.length) - 1
  return GROUP_LABELS[first] + GROUP_LABELS[index % GROUP_LABELS.length]
}

/** A pool of 2 is one match a team: no pool may be smaller than this. */
export const MIN_GROUP_SIZE = 3

/**
 * The smallest "teams per group" a format accepts. Formats with pools (groups then finals, a
 * league) need MIN_GROUP_SIZE; elimination and swiss formats only use groups × size as their
 * capacity, so 2 stays valid there.
 */
export function minGroupSizeFor(format: string | null | undefined): number {
  return format === 'single_elim' || format === 'double_elim' || format === 'swiss' ? 2 : MIN_GROUP_SIZE
}

/** The most pools `teamCount` teams can fill without a pool under MIN_GROUP_SIZE (0 if none). */
export function maxGroupsFor(teamCount: number): number {
  return Math.floor(teamCount / MIN_GROUP_SIZE)
}

/**
 * Randomly distribute teams into `numGroups` groups of (near-)equal size.
 * Sizes differ by at most 1. Deterministic when given a seed.
 *
 * @throws if there are fewer than 1 group, or too few teams for every pool to reach MIN_GROUP_SIZE.
 */
export function drawGroups(
  teams: readonly TeamRef[],
  numGroups: number,
  seedOrRng: number | Rng = Math.random,
): DrawnGroup[] {
  if (numGroups < 1) throw new Error('numGroups doit être ≥ 1')
  if (teams.length < numGroups * MIN_GROUP_SIZE) {
    throw new Error(`Pas assez d’équipes (${teams.length}) pour ${numGroups} poules d’au moins ${MIN_GROUP_SIZE}`)
  }

  const rng: Rng = typeof seedOrRng === 'function' ? seedOrRng : makeRng(seedOrRng)
  const shuffled = shuffle(teams, rng)

  const groups: DrawnGroup[] = Array.from({ length: numGroups }, (_, i) => ({
    label: groupLabel(i),
    teams: [],
  }))

  // Snake/round-robin distribution keeps sizes balanced (diff ≤ 1).
  shuffled.forEach((team, i) => {
    groups[i % numGroups].teams.push(team)
  })

  return groups
}
