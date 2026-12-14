import type { Match, Tournament } from './types'

export type TournamentView =
  | { kind: 'notRevealed' }
  | { kind: 'empty' }
  | { kind: 'ready'; groups: Tournament['groups']; upcoming: Match[] }

/** Same rule as the web site: right after the draw, the pools wait for the TV reveal. */
export function poolsRevealed(t: Pick<Tournament, 'status' | 'drawRevealed'>): boolean {
  return t.status !== 'draw_done' || t.drawRevealed
}

const minutes = (hhmm: string | null) => {
  if (!hhmm) return Number.MAX_SAFE_INTEGER
  const [h, m] = hhmm.split(':').map(Number)
  return Number.isFinite(h) && Number.isFinite(m) ? (h as number) * 60 + (m as number) : Number.MAX_SAFE_INTEGER
}

/** The next matches still to play, both teams known, in running order. */
export function upcomingMatches(programme: readonly Match[], limit = 6): Match[] {
  return programme
    .filter((m) => m.status === 'scheduled' && m.homeName && m.awayName)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => minutes(a.m.scheduledTime) - minutes(b.m.scheduledTime) || a.i - b.i)
    .slice(0, limit)
    .map(({ m }) => m)
}

export function tournamentView(t: Tournament): TournamentView {
  if (!poolsRevealed(t)) return { kind: 'notRevealed' }
  const upcoming = upcomingMatches(t.programme)
  const groups = t.groups.filter((g) => g.standings.length > 0)
  if (groups.length === 0 && upcoming.length === 0) return { kind: 'empty' }
  return { kind: 'ready', groups, upcoming }
}

/** A probability as a whole percentage: "46\u00A0%" in French (never split), "46%" in Dutch and English. */
export function percent(p: number, locale: string): string {
  const n = Math.round(Math.min(1, Math.max(0, p)) * 100)
  return locale === 'fr' ? `${n}\u00A0%` : `${n}%`
}
