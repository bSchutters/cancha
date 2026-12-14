import { LoadError, errorKindForStatus, parseTournament } from './logic/parse'
import { apiUrl, type TournamentRef } from './logic/ref'
import type { Tournament } from './logic/types'

const TIMEOUT_MS = 10_000

/** GET the public tournament, read-only. Throws LoadError with the kind the screen shows. */
export async function fetchTournament(ref: TournamentRef): Promise<Tournament> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  // One timeout for the headers and the body: a body that stalls must not hold the poll forever.
  try {
    let res: Response
    try {
      res = await fetch(apiUrl(ref), { headers: { Accept: 'application/json' }, signal: controller.signal })
    } catch {
      throw new LoadError('network')
    }
    if (!res.ok) throw new LoadError(errorKindForStatus(res.status))
    let body: unknown
    try {
      body = await res.json()
    } catch {
      throw new LoadError(controller.signal.aborted ? 'network' : 'invalid')
    }
    return parseTournament(body)
  } finally {
    clearTimeout(timer)
  }
}
