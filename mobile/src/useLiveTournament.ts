import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { fetchTournament } from './api'
import { LoadError, type LoadErrorKind } from './logic/parse'
import type { TournamentRef } from './logic/ref'
import type { Tournament } from './logic/types'

/** How often the standings refresh while the app is in front (the site caches for 30 s). */
export const REFRESH_MS = 20_000

export interface LiveState {
  data: Tournament | null
  /** The last refresh failed; `data`, if any, is the previous one. */
  error: LoadErrorKind | null
  loading: boolean
  refreshing: boolean
  updatedAt: Date | null
  refresh: () => void
}

export function useLiveTournament(ref: TournamentRef): LiveState {
  const [data, setData] = useState<Tournament | null>(null)
  const [error, setError] = useState<LoadErrorKind | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const inFlight = useRef(false)
  const alive = useRef(true)

  const load = useCallback(
    async () => {
      if (inFlight.current) return false
      inFlight.current = true
      try {
        const t = await fetchTournament(ref)
        if (!alive.current) return
        setData(t)
        setError(null)
        setUpdatedAt(new Date())
      } catch (e) {
        if (!alive.current) return
        setError(e instanceof LoadError ? e.kind : 'network')
      } finally {
        inFlight.current = false
        if (alive.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
      return true
    },
    [ref],
  )

  useEffect(() => {
    // One screen per tournament (App keys it by tournament), so the state starts fresh.
    alive.current = true
    // The fetches are the subscription: each answer arrives in a timer or AppState callback.
    const first = setTimeout(() => void load(), 0)
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void load(), REFRESH_MS)
    // No polling in the background: refresh once on return, then resume.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void load()
        if (!timer) timer = setInterval(() => void load(), REFRESH_MS)
      } else if (timer) {
        clearInterval(timer)
        timer = null
      }
    })
    return () => {
      alive.current = false
      clearTimeout(first)
      if (timer) clearInterval(timer)
      sub.remove()
    }
  }, [load])

  const refresh = useCallback(() => {
    setRefreshing(true)
    void load()
  }, [load])
  return { data, error, loading, refreshing, updatedAt, refresh }
}
