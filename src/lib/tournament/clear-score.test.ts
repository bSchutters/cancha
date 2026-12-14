import { describe, it, expect } from 'vitest'
import type { Payload } from 'payload'
import { clearScore, enterScore, TournamentError } from './orchestrator'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>

/** Just enough of Payload for clearScore: matches by id, findByID and update. */
function fakePayload(docs: Doc[]) {
  const byId = new Map(docs.map((d) => [d.id, { ...d }]))
  const updates: { id: number; data: Doc }[] = []
  const payload = {
    // Like Payload: an unknown id throws, unless disableErrors asks for null instead.
    findByID: async ({ id, disableErrors }: { id: number; disableErrors?: boolean }) => {
      const d = byId.get(id)
      if (!d && disableErrors) return null
      if (!d) throw new Error('not found')
      return { ...d }
    },
    update: async ({ id, data }: { id: number; data: Doc }) => {
      updates.push({ id, data })
      byId.set(id, { ...byId.get(id), ...data })
      return byId.get(id)
    },
  } as unknown as Payload
  return { payload, updates, get: (id: number) => byId.get(id)! }
}

const finished = { status: 'finished', score_home: 2, score_away: 1 }
const empty = { status: 'scheduled', score_home: null, score_away: null }

describe('clearScore', () => {
  it('takes the winner back out of the next match', async () => {
    const { payload, get } = fakePayload([
      { id: 1, phase: 'knockout', home_team: 10, away_team: 11, next_match: 3, next_slot: 'away', ...finished },
      { id: 3, phase: 'knockout', home_team: 20, away_team: 10, ...empty },
    ])
    await clearScore(payload, 1)
    expect(get(3).away_team).toBeNull()
    expect(get(3).home_team).toBe(20)
    expect(get(1).score_home).toBeNull()
    expect(get(1).status).toBe('scheduled')
  })

  it('also takes the loser back out of the match it was sent to (3rd place, losers bracket)', async () => {
    const { payload, get } = fakePayload([
      {
        id: 1, phase: 'knockout', home_team: 10, away_team: 11,
        next_match: 3, next_slot: 'home', loser_next_match: 4, loser_next_slot: 'away', ...finished,
      },
      { id: 3, phase: 'knockout', home_team: 10, away_team: null, ...empty },
      { id: 4, phase: 'classification', home_team: 30, away_team: 11, ...empty },
    ])
    await clearScore(payload, 1)
    expect(get(3).home_team).toBeNull()
    expect(get(4).away_team).toBeNull()
    expect(get(4).home_team).toBe(30)
  })

  it('refuses, and changes nothing, when a later match already has a score', async () => {
    const { payload, updates } = fakePayload([
      { id: 1, phase: 'knockout', home_team: 10, away_team: 11, next_match: 3, next_slot: 'home', ...finished },
      { id: 3, phase: 'knockout', home_team: 10, away_team: 20, ...finished },
    ])
    const err = await clearScore(payload, 1).catch((e) => e)
    expect(err).toBeInstanceOf(TournamentError)
    expect(err.code).toBe('NEXT_MATCH_PLAYED')
    expect(updates).toEqual([])
  })

  it('refuses too when only the loser match has a score', async () => {
    const { payload } = fakePayload([
      { id: 1, phase: 'knockout', home_team: 10, away_team: 11, loser_next_match: 4, loser_next_slot: 'home', ...finished },
      { id: 4, phase: 'classification', home_team: 11, away_team: 30, ...finished },
    ])
    await expect(clearScore(payload, 1)).rejects.toMatchObject({ code: 'NEXT_MATCH_PLAYED' })
  })

  it('leaves a slot alone when it no longer holds one of this match’s teams', async () => {
    const { payload, get } = fakePayload([
      { id: 1, phase: 'knockout', home_team: 10, away_team: 11, next_match: 3, next_slot: 'home', ...finished },
      { id: 3, phase: 'knockout', home_team: 99, away_team: 20, ...empty },
    ])
    await clearScore(payload, 1)
    expect(get(3).home_team).toBe(99)
  })

  it('touches no other match for a group match', async () => {
    const { payload, updates } = fakePayload([
      { id: 1, phase: 'group', home_team: 10, away_team: 11, next_match: 3, next_slot: 'home', ...finished },
      { id: 3, phase: 'knockout', home_team: 10, away_team: null, ...empty },
    ])
    await clearScore(payload, 1)
    expect(updates.map((u) => u.id)).toEqual([1])
  })

  it('reports an unknown match as not found', async () => {
    const { payload } = fakePayload([])
    await expect(clearScore(payload, 404)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('still clears when a linked match no longer exists', async () => {
    const { payload, get } = fakePayload([
      { id: 1, phase: 'knockout', home_team: 10, away_team: 11, next_match: 77, next_slot: 'home', ...finished },
    ])
    await clearScore(payload, 1)
    expect(get(1).status).toBe('scheduled')
  })

  it('handles a winner and a loser sent to the same next match', async () => {
    const { payload, get } = fakePayload([
      {
        id: 1, phase: 'knockout', home_team: 10, away_team: 11,
        next_match: 3, next_slot: 'home', loser_next_match: 3, loser_next_slot: 'away', ...finished,
      },
      { id: 3, phase: 'knockout', home_team: 10, away_team: 11, ...empty },
    ])
    await clearScore(payload, 1)
    expect(get(3).home_team).toBeNull()
    expect(get(3).away_team).toBeNull()
  })
})

describe('enterScore on a finished finals match', () => {
  const played = () => [
    { id: 1, phase: 'knockout', home_team: 10, away_team: 11, next_match: 3, next_slot: 'home', ...finished },
    { id: 3, phase: 'knockout', home_team: 10, away_team: 20, ...finished },
  ]

  it('refuses a correction that changes the winner once the next match has a score', async () => {
    const { payload, updates } = fakePayload(played())
    await expect(enterScore(payload, 1, { scoreHome: 0, scoreAway: 3 })).rejects.toMatchObject({ code: 'NEXT_MATCH_PLAYED' })
    expect(updates).toEqual([])
  })

  it('refuses it too when the winner changes on penalties', async () => {
    const docs = played()
    Object.assign(docs[0], { score_home: 1, score_away: 1, penalty_home: 5, penalty_away: 4, penalty_winner: 'home' })
    const { payload } = fakePayload(docs)
    await expect(
      enterScore(payload, 1, { scoreHome: 1, scoreAway: 1, penaltyHome: 3, penaltyAway: 4 }),
    ).rejects.toMatchObject({ code: 'NEXT_MATCH_PLAYED' })
  })

  it('accepts a correction that keeps the same winner', async () => {
    const { payload, get } = fakePayload(played())
    await enterScore(payload, 1, { scoreHome: 4, scoreAway: 0 })
    expect(get(1).score_home).toBe(4)
  })

  it('accepts a winner change while the next match is unplayed', async () => {
    const docs = played()
    Object.assign(docs[1], empty)
    const { payload, get } = fakePayload(docs)
    await enterScore(payload, 1, { scoreHome: 0, scoreAway: 3 })
    expect(get(1).score_away).toBe(3)
  })
})
