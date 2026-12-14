/** Where a tournament lives: the site it belongs to, and its slug. */
export interface TournamentRef {
  baseUrl: string
  slug: string
}

const LOCALES = new Set(['fr', 'nl', 'en'])
const SLUG = /^[a-z0-9][a-z0-9-]*$/

/**
 * Accepts a bare slug ("tournoi-2027") or a link to the tournament page
 * ("https://club.cancha.be/fr/tournoi-2027"). A link keeps its own site, since the API answers
 * for the club of the host it is called on. Returns null for anything else.
 */
export function parseTournamentRef(input: string, defaultBaseUrl: string): TournamentRef | null {
  const text = input.trim()
  if (!text) return null
  if (/^https?:\/\//i.test(text)) {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    const parts = url.pathname.split('/').filter(Boolean)
    const slug = parts[0] && LOCALES.has(parts[0]) ? parts[1] : parts[0]
    if (!slug || !SLUG.test(slug.toLowerCase())) return null
    return { baseUrl: url.origin, slug: slug.toLowerCase() }
  }
  const slug = text.toLowerCase()
  return SLUG.test(slug) ? { baseUrl: defaultBaseUrl.replace(/\/+$/, ''), slug } : null
}

export function apiUrl(ref: TournamentRef): string {
  return `${ref.baseUrl}/api/tournament/${encodeURIComponent(ref.slug)}`
}
