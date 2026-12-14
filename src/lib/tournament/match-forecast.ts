import { getSportProfile, type SportId } from '../sport'
import { computeEloRatings, ELO_START, expectedScore } from './elo'
import { computePoissonModel, expectedGoals, outcomeProbabilities, START_GOALS_PER_TEAM } from './poisson'
import { advanceProbability, winProbability, type Confidence } from './win-probability'
import type { Id, MatchResult } from './types'

/** The fields of a match the forecast reads (a subset of PublicMatch). */
export interface ForecastMatch {
  id: Id
  phase: 'group' | 'knockout' | 'classification'
  round: number | null
  scheduledTime: string | null
  homeTeamId: Id | null
  awayTeamId: Id | null
  /** Regulation score only: penalty shootouts live in separate fields and are never read here. */
  scoreHome: number | null
  scoreAway: number | null
  status: 'scheduled' | 'finished'
}

export interface MatchForecast {
  home: number
  /** 0 when no draw is possible (sport without a goal model, or a knockout match). */
  draw: number
  away: number
  confidence: Confidence
}

export interface ForecastOptions {
  sport: SportId | string | null | undefined
  /** Pool of each team. Teams with no pool (no group stage) all count as one field. */
  groupOf: ReadonlyMap<Id, string>
}

const NO_GROUP = ''
const PHASE_ORDER: Record<ForecastMatch['phase'], number> = { group: 0, knockout: 1, classification: 1 }

function isPlayed(m: ForecastMatch): boolean {
  return (
    m.status === 'finished' &&
    m.homeTeamId != null &&
    m.awayTeamId != null &&
    m.scoreHome != null &&
    m.scoreAway != null
  )
}

/**
 * Elo replays results in play order: the group stage first (bracket rounds restart at 1), then
 * round and time. In the finals, time comes first: a double-elimination draw numbers its
 * winners and losers rounds separately, so only the schedule says which was played first.
 */
export function playOrder(a: ForecastMatch, b: ForecastMatch): number {
  const byRound = (a.round ?? 0) - (b.round ?? 0)
  const byTime = (a.scheduledTime ?? '').localeCompare(b.scheduledTime ?? '')
  const byPhase = PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]
  if (byPhase) return byPhase
  return a.phase === 'group' ? byRound || byTime : byTime || byRound
}

type Shares = { home: number; draw: number; away: number }

/**
 * Whole percentages that add up to 100: round each share down, then hand the missing points
 * to the largest remainders (rounding each share on its own can give 99 or 101).
 */
export function toPercents(f: Shares): Shares {
  const keys = ['home', 'draw', 'away'] as const
  const raw = keys.map((k) => f[k] * 100)
  const out = raw.map(Math.floor)
  const missing = 100 - out.reduce((a, b) => a + b, 0)
  const byRemainder = [0, 1, 2].sort((a, b) => raw[b] - out[b] - (raw[a] - out[a]))
  for (let i = 0; i < missing; i++) out[byRemainder[i % 3]]++
  return { home: out[0], draw: out[1], away: out[2] }
}

/** Pools linked by at least one played match between them (union-find on pool labels). */
function linkedPools(played: readonly ForecastMatch[], poolOf: (id: Id) => string): (a: string, b: string) => boolean {
  const parent = new Map<string, string>()
  const find = (g: string): string => {
    const p = parent.get(g) ?? g
    if (p === g) return g
    const root = find(p)
    parent.set(g, root)
    return root
  }
  for (const m of played) parent.set(find(poolOf(m.homeTeamId!)), find(poolOf(m.awayTeamId!)))
  return (a, b) => find(a) === find(b)
}

/**
 * Win probability of every upcoming match whose two teams are known, keyed by match id.
 * Computed on read from the finished matches; nothing is stored.
 */
export function forecastMatches(
  matches: readonly ForecastMatch[],
  options: ForecastOptions,
): Map<Id, MatchForecast> {
  const profile = getSportProfile(options.sport)
  const poolOf = (id: Id) => options.groupOf.get(id) ?? NO_GROUP
  const poolSize = new Map<string, number>()
  for (const g of options.groupOf.values()) poolSize.set(g, (poolSize.get(g) ?? 0) + 1)

  const played = matches.filter(isPlayed).sort(playOrder)
  const results: MatchResult[] = played.map((m) => ({
    homeTeamId: m.homeTeamId!,
    awayTeamId: m.awayTeamId,
    scoreHome: m.scoreHome,
    scoreAway: m.scoreAway,
    fairplayWinner: 'none',
  }))
  const teamIds = [...options.groupOf.keys()]
  const elo = computeEloRatings(teamIds, results, profile.scoreLabel)
  const startGoals = START_GOALS_PER_TEAM[profile.id]
  const poisson = startGoals != null ? computePoissonModel(teamIds, results, startGoals) : null

  const playedCount = new Map<Id, number>()
  for (const m of played) {
    playedCount.set(m.homeTeamId!, (playedCount.get(m.homeTeamId!) ?? 0) + 1)
    playedCount.set(m.awayTeamId!, (playedCount.get(m.awayTeamId!) ?? 0) + 1)
  }
  const linked = linkedPools(played, poolOf)

  const forecasts = new Map<Id, MatchForecast>()
  for (const m of matches) {
    if (m.status === 'finished' || m.homeTeamId == null || m.awayTeamId == null) continue
    const home = m.homeTeamId
    const away = m.awayTeamId
    const poolHome = poolOf(home)
    const poolAway = poolOf(away)
    const goals = poisson ? expectedGoals(poisson, home, away) : null
    const p = winProbability({
      eloHome: expectedScore(elo.get(home) ?? ELO_START, elo.get(away) ?? ELO_START),
      poisson: goals ? outcomeProbabilities(goals.home, goals.away) : null,
      matchesHome: playedCount.get(home) ?? 0,
      matchesAway: playedCount.get(away) ?? 0,
      // The larger pool, so neither team still has a group match to play.
      groupStageMatches: Math.max(0, Math.max(poolSize.get(poolHome) ?? 0, poolSize.get(poolAway) ?? 0) - 1),
      comparable: poolHome === poolAway || linked(poolHome, poolAway),
    })
    if (m.phase === 'group') {
      forecasts.set(m.id, p)
    } else {
      const adv = advanceProbability(p)
      forecasts.set(m.id, { home: adv.home, draw: 0, away: adv.away, confidence: p.confidence })
    }
  }
  return forecasts
}
