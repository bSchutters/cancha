// The part of GET /api/tournament/<slug> this app reads (see src/lib/tournament/public-view.ts
// in the web app). Anything else in the response is ignored.

export type Id = number | string

export interface Standing {
  rank: number
  teamId: Id
  teamName: string
  played: number
  wins: number
  draws: number
  losses: number
  goalsFor: number
  goalsAgainst: number
  goalDifference: number
  points: number
}

export interface Group {
  label: string
  standings: Standing[]
}

export interface Forecast {
  home: number
  /** 0 when no draw is possible. */
  draw: number
  away: number
  confidence: 'low' | 'medium' | 'good'
}

export interface Match {
  id: Id
  phase: 'group' | 'knockout' | 'classification'
  groupLabel: string | null
  bracketLabel: string | null
  court: number | null
  scheduledTime: string | null
  homeName: string | null
  awayName: string | null
  scoreHome: number | null
  scoreAway: number | null
  status: 'scheduled' | 'finished'
  forecast: Forecast | null
}

export interface Tournament {
  name: string
  slug: string
  status: string
  drawRevealed: boolean
  groups: Group[]
  programme: Match[]
}
