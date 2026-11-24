import type { SportId } from '../sport'
import type { Id, MatchResult } from './types'

// Goals per team per match in an amateur match, before the tournament has data.
// Orders of magnitude, not measured: the tournament's real average takes over as it plays.
export const START_GOALS_PER_TEAM: Partial<Record<SportId, number>> = {
  futsal: 3,
  hockey: 2,
  waterpolo: 8,
  handball: 25,
}

// The sport constant weighs like this many matches in the tournament average.
const START_LEAGUE_MATCHES = 4
// Each team starts with one average match, so a single 0 cannot become "will never score".
const START_TEAM_MATCHES = 1

export interface PoissonModel {
  /** Goals per team per match in this tournament. */
  average: number
  /** Relative to the average: attack 1.5 scores 50% more, defence 1.5 concedes 50% more. */
  strengths: Map<Id, { attack: number; defence: number }>
}

export interface OutcomeProbabilities {
  home: number
  draw: number
  away: number
}

function isPlayed(m: MatchResult): m is MatchResult & { awayTeamId: Id; scoreHome: number; scoreAway: number } {
  return m.awayTeamId != null && m.scoreHome != null && m.scoreAway != null
}

/**
 * Attack and defence strength of each team from its regulation-time goals.
 * Order does not matter. Unplayed matches and byes are skipped.
 * A team found in a match but missing from `teamIds` is still rated from its goals, as in Elo.
 */
export function computePoissonModel(
  teamIds: readonly Id[],
  matches: readonly MatchResult[],
  startGoalsPerTeam: number,
): PoissonModel {
  const played = matches.filter(isPlayed)
  const goals = played.reduce((sum, m) => sum + m.scoreHome + m.scoreAway, 0)
  // Each match gives two team-scores, hence the halving.
  const average =
    (startGoalsPerTeam * START_LEAGUE_MATCHES + goals / 2) / (START_LEAGUE_MATCHES + played.length)

  const totals = new Map<Id, { scored: number; conceded: number; played: number }>(
    teamIds.map((id) => [id, { scored: 0, conceded: 0, played: 0 }]),
  )
  const add = (id: Id, scored: number, conceded: number) => {
    const t = totals.get(id) ?? { scored: 0, conceded: 0, played: 0 }
    totals.set(id, { scored: t.scored + scored, conceded: t.conceded + conceded, played: t.played + 1 })
  }
  for (const m of played) {
    add(m.homeTeamId, m.scoreHome, m.scoreAway)
    add(m.awayTeamId, m.scoreAway, m.scoreHome)
  }

  const start = average * START_TEAM_MATCHES
  const strengths = new Map<Id, { attack: number; defence: number }>()
  for (const [id, t] of totals) {
    const games = t.played + START_TEAM_MATCHES
    strengths.set(id, {
      attack: (t.scored + start) / games / average,
      defence: (t.conceded + start) / games / average,
    })
  }
  return { average, strengths }
}

/** Expected goals of each side: my attack x their defence x tournament average. */
export function expectedGoals(model: PoissonModel, homeId: Id, awayId: Id): { home: number; away: number } {
  const neutral = { attack: 1, defence: 1 }
  const h = model.strengths.get(homeId) ?? neutral
  const a = model.strengths.get(awayId) ?? neutral
  return { home: h.attack * a.defence * model.average, away: a.attack * h.defence * model.average }
}

/** P(k goals) for k = 0..max, built iteratively (P(k) = P(k-1) x lambda / k) to avoid factorials. */
function goalDistribution(lambda: number, max: number): number[] {
  const p = [Math.exp(-lambda)]
  for (let k = 1; k <= max; k++) p.push((p[k - 1] * lambda) / k)
  return p
}

/** Home win, draw and away win probabilities, assuming both sides score independently. */
// ponytail: assumes 0 < lambda < 700 (exp(-lambda) underflows beyond ~745, NaN skips the loop and
// returns 0/0/0); fine for goal sports (handball ~100 at most), revisit before feeding points sports.
export function outcomeProbabilities(lambdaHome: number, lambdaAway: number): OutcomeProbabilities {
  // Far enough into the tail that the cut-off mass is negligible, even for handball (~25 goals).
  const top = Math.max(lambdaHome, lambdaAway)
  const max = Math.ceil(top + 10 * Math.sqrt(top) + 10)
  const ph = goalDistribution(lambdaHome, max)
  const pa = goalDistribution(lambdaAway, max)
  let home = 0
  let draw = 0
  let away = 0
  for (let i = 0; i <= max; i++) {
    for (let j = 0; j <= max; j++) {
      const p = ph[i] * pa[j]
      if (i > j) home += p
      else if (i === j) draw += p
      else away += p
    }
  }
  return { home, draw, away }
}
