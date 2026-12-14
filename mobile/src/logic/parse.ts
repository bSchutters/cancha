import type { Forecast, Group, Match, Standing, Tournament } from './types'

/** Why a tournament could not be shown. */
export type LoadErrorKind = 'notFound' | 'network' | 'server' | 'invalid'

export class LoadError extends Error {
  constructor(public kind: LoadErrorKind) {
    super(kind)
    this.name = 'LoadError'
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const id = (v: unknown) => (typeof v === 'number' || typeof v === 'string' ? v : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function standing(v: unknown): Standing | null {
  if (!isObj(v)) return null
  const teamId = id(v.teamId)
  const teamName = str(v.teamName)
  if (teamId == null || teamName == null) return null
  const n = (k: string) => num(v[k]) ?? 0
  return {
    rank: n('rank'),
    teamId,
    teamName,
    played: n('played'),
    wins: n('wins'),
    draws: n('draws'),
    losses: n('losses'),
    goalsFor: n('goalsFor'),
    goalsAgainst: n('goalsAgainst'),
    goalDifference: n('goalDifference'),
    points: n('points'),
  }
}

function group(v: unknown): Group | null {
  if (!isObj(v)) return null
  const label = str(v.label)
  if (label == null) return null
  return { label, standings: list(v.standings).map(standing).filter((s): s is Standing => s !== null) }
}

function forecast(v: unknown): Forecast | null {
  if (!isObj(v)) return null
  const home = num(v.home)
  const away = num(v.away)
  if (home == null || away == null) return null
  const confidence = v.confidence === 'good' || v.confidence === 'medium' ? v.confidence : 'low'
  return { home, draw: num(v.draw) ?? 0, away, confidence }
}

function match(v: unknown): Match | null {
  if (!isObj(v)) return null
  const matchId = id(v.id)
  const phase = v.phase === 'knockout' || v.phase === 'classification' ? v.phase : v.phase === 'group' ? 'group' : null
  if (matchId == null || phase == null) return null
  return {
    id: matchId,
    phase,
    groupLabel: str(v.groupLabel),
    bracketLabel: str(v.bracketLabel),
    court: num(v.court),
    scheduledTime: str(v.scheduledTime),
    homeName: str(v.homeName),
    awayName: str(v.awayName),
    scoreHome: num(v.scoreHome),
    scoreAway: num(v.scoreAway),
    status: v.status === 'finished' ? 'finished' : 'scheduled',
    forecast: forecast(v.forecast),
  }
}

/** Read the `{ data }` envelope of the public API. Throws LoadError('invalid') on anything else. */
export function parseTournament(body: unknown): Tournament {
  const data = isObj(body) ? body.data : null
  if (!isObj(data)) throw new LoadError('invalid')
  const name = str(data.name)
  const slug = str(data.slug)
  if (name == null || slug == null) throw new LoadError('invalid')
  return {
    name,
    slug,
    status: str(data.status) ?? 'registration',
    drawRevealed: data.drawRevealed === true,
    groups: list(data.groups).map(group).filter((g): g is Group => g !== null),
    programme: list(data.programme).map(match).filter((m): m is Match => m !== null),
  }
}

/** Map an HTTP status to the error kind the screen shows. */
export function errorKindForStatus(status: number): LoadErrorKind {
  if (status === 404) return 'notFound'
  return status >= 500 ? 'server' : 'invalid'
}
