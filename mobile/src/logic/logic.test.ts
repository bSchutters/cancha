import { describe, it, expect } from 'vitest'
import { parseTournament, errorKindForStatus, LoadError } from './parse'
import { sortStandings } from './standings'
import { tournamentView, upcomingMatches, poolsRevealed, percent } from './view'
import { parseTournamentRef, apiUrl } from './ref'
import { messages, pickLang, makeT } from './i18n'
import type { Match, Standing } from './types'

const row = (teamName: string, over: Partial<Standing> = {}): Standing => ({
  rank: 0, teamId: teamName, teamName, played: 0, wins: 0, draws: 0, losses: 0,
  goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0, ...over,
})
const m = (id: number, over: Partial<Match> = {}): Match => ({
  id, phase: 'group', groupLabel: 'A', bracketLabel: null, court: 1, scheduledTime: '10:00',
  homeName: 'A1', awayName: 'A2', scoreHome: null, scoreAway: null, status: 'scheduled', forecast: null, ...over,
})

describe('parseTournament', () => {
  const body = {
    data: {
      name: 'Cup', slug: 'cup', status: 'group_stage', drawRevealed: true,
      groups: [{ label: 'A', standings: [{ rank: 1, teamId: 3, teamName: 'Lions', points: 6, played: 2 }, { junk: true }] }, 'bad'],
      programme: [
        { id: 9, phase: 'group', homeName: 'Lions', awayName: 'Bears', status: 'scheduled', scheduledTime: '10:20',
          forecast: { home: 0.5, draw: 0.2, away: 0.3, confidence: 'good' } },
        { id: 10, phase: 'weird' },
      ],
      email: 'never@read.test',
    },
  }

  it('keeps what the app reads and drops malformed rows', () => {
    const t = parseTournament(body)
    expect(t).toMatchObject({ name: 'Cup', slug: 'cup', status: 'group_stage', drawRevealed: true })
    expect(t.groups).toHaveLength(1)
    expect(t.groups[0]?.standings).toEqual([row('Lions', { rank: 1, teamId: 3, points: 6, played: 2 })])
    expect(t.programme.map((x) => x.id)).toEqual([9])
    expect(t.programme[0]?.forecast).toEqual({ home: 0.5, draw: 0.2, away: 0.3, confidence: 'good' })
  })

  it('refuses a body that is not a tournament', () => {
    for (const bad of [null, {}, { data: [] }, { data: { name: 'x' } }, { error: { code: 'NOT_FOUND' } }]) {
      expect(() => parseTournament(bad)).toThrow(LoadError)
    }
  })

  it('reads a missing forecast or unknown confidence safely', () => {
    const t = parseTournament({ data: { name: 'C', slug: 'c', programme: [{ id: 1, phase: 'knockout', forecast: { home: 0.6, away: 0.4, confidence: '?' } }] } })
    expect(t.programme[0]?.forecast).toEqual({ home: 0.6, draw: 0, away: 0.4, confidence: 'low' })
    expect(t.groups).toEqual([])
  })

  it('maps HTTP statuses to what the screen says', () => {
    expect([404, 500, 503, 400].map(errorKindForStatus)).toEqual(['notFound', 'server', 'server', 'invalid'])
  })
})

describe('sortStandings', () => {
  it('keeps the server rank', () => {
    const sorted = sortStandings([row('C', { rank: 3, points: 9 }), row('A', { rank: 1 }), row('B', { rank: 2 })])
    expect(sorted.map((r) => r.teamName)).toEqual(['A', 'B', 'C'])
  })

  it('orders unranked or tied rows by points, goal difference, goals for, then name', () => {
    const sorted = sortStandings([
      row('Zed', { points: 3, goalDifference: 1, goalsFor: 2 }),
      row('Ace', { points: 3, goalDifference: 1, goalsFor: 2 }),
      row('Top', { points: 6 }),
      row('Gf', { points: 3, goalDifference: 1, goalsFor: 5 }),
      row('Gd', { points: 3, goalDifference: 4 }),
    ])
    expect(sorted.map((r) => r.teamName)).toEqual(['Top', 'Gd', 'Gf', 'Ace', 'Zed'])
  })

  it('does not change the input', () => {
    const input = [row('B', { rank: 2 }), row('A', { rank: 1 })]
    sortStandings(input)
    expect(input.map((r) => r.teamName)).toEqual(['B', 'A'])
  })
})

describe('tournamentView', () => {
  const base = { name: 'Cup', slug: 'cup', status: 'group_stage', drawRevealed: false, groups: [], programme: [] }

  it('says the draw is not revealed between the draw and the reveal', () => {
    expect(tournamentView({ ...base, status: 'draw_done' })).toEqual({ kind: 'notRevealed' })
    expect(poolsRevealed({ status: 'draw_done', drawRevealed: true })).toBe(true)
    expect(poolsRevealed({ status: 'group_stage', drawRevealed: false })).toBe(true)
  })

  it('is empty before any pool or match exists', () => {
    expect(tournamentView({ ...base, status: 'registration' })).toEqual({ kind: 'empty' })
    expect(tournamentView({ ...base, groups: [{ label: 'A', standings: [] }] })).toEqual({ kind: 'empty' })
  })

  it('shows pools and the next matches once there are some', () => {
    const v = tournamentView({ ...base, groups: [{ label: 'A', standings: [row('X')] }], programme: [m(1)] })
    expect(v.kind).toBe('ready')
    if (v.kind === 'ready') {
      expect(v.groups.map((g) => g.label)).toEqual(['A'])
      expect(v.upcoming.map((x) => x.id)).toEqual([1])
    }
  })
})

describe('upcomingMatches', () => {
  it('keeps scheduled matches with both teams, in time order, up to the limit', () => {
    const list = upcomingMatches(
      [
        m(1, { scheduledTime: '11:00' }),
        m(2, { status: 'finished', scheduledTime: '09:00' }),
        m(3, { scheduledTime: '09:30' }),
        m(4, { homeName: null, scheduledTime: '08:00' }),
        m(5, { scheduledTime: null }),
        m(6, { scheduledTime: '09:30' }),
      ],
      3,
    )
    expect(list.map((x) => x.id)).toEqual([3, 6, 1])
  })
})

describe('percent', () => {
  it('rounds and clamps, with the unbreakable space French uses', () => {
    expect(percent(0.456, 'fr')).toBe('46\u00A0%')
    expect(percent(0.456, 'en')).toBe('46%')
    expect(percent(1.2, 'nl')).toBe('100%')
    expect(percent(-1, 'en')).toBe('0%')
  })
})

describe('parseTournamentRef', () => {
  const base = 'https://cancha.be/'
  it('takes a bare slug on the default site', () => {
    expect(parseTournamentRef('  Cup-2027 ', base)).toEqual({ baseUrl: 'https://cancha.be', slug: 'cup-2027' })
  })
  it('takes a link, keeping its club site and skipping the language', () => {
    expect(parseTournamentRef('https://club.cancha.be/nl/cup-2027?x=1', base)).toEqual({ baseUrl: 'https://club.cancha.be', slug: 'cup-2027' })
    expect(parseTournamentRef('http://localhost:3000/cup', base)).toEqual({ baseUrl: 'http://localhost:3000', slug: 'cup' })
    expect(parseTournamentRef('club.cancha.be/FR/Cup', base)).toEqual({ baseUrl: 'https://club.cancha.be', slug: 'cup' })
  })
  it('refuses anything else', () => {
    for (const bad of ['', '   ', 'two words', 'https://club.cancha.be/', 'https://club.cancha.be/fr', 'ftp://x/y', 'a/b']) {
      expect(parseTournamentRef(bad, base)).toBeNull()
    }
  })
  it('builds the public API address', () => {
    expect(apiUrl({ baseUrl: 'https://club.cancha.be', slug: 'cup' })).toBe('https://club.cancha.be/api/tournament/cup')
  })
})

describe('i18n', () => {
  it('has the same keys in every language, none empty', () => {
    const keys = Object.keys(messages.fr).sort()
    for (const lang of ['nl', 'en'] as const) expect(Object.keys(messages[lang]).sort()).toEqual(keys)
    for (const lang of ['fr', 'nl', 'en'] as const) for (const v of Object.values(messages[lang])) expect(v.trim()).not.toBe('')
  })
  it('keeps the same placeholders in every language', () => {
    const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const key of Object.keys(messages.fr) as (keyof typeof messages.fr)[]) {
      expect(holes(messages.nl[key]), key).toEqual(holes(messages.fr[key]))
      expect(holes(messages.en[key]), key).toEqual(holes(messages.fr[key]))
    }
  })
  it('follows the phone language, French by default', () => {
    expect(pickLang(['nl-BE', 'fr-BE'])).toBe('nl')
    expect(pickLang(['de-DE', 'en_GB'])).toBe('en')
    expect(pickLang(['de-DE', null])).toBe('fr')
    expect(pickLang([])).toBe('fr')
  })
  it('fills placeholders', () => {
    expect(makeT('nl')('pool', { label: 'B' })).toBe('Poule B')
  })
})
