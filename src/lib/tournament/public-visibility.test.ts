import { describe, it, expect } from 'vitest'
import { publicVisibility } from './public-visibility'
import type { PublicMatch, PublicGroup } from './public-view'

const groups = [{ label: 'A', standings: [] }] as PublicGroup[]
const groupMatches = [{ id: 1, groupLabel: 'A' }] as unknown as PublicMatch[]

describe('publicVisibility', () => {
  it('hides the pools and the group calendar after the draw, before the TV reveal', () => {
    expect(publicVisibility({ status: 'draw_done', drawRevealed: false, groups, groupMatches })).toEqual({
      poolsRevealed: false,
      hasGroups: false,
      hasGroupCalendar: false,
    })
  })

  it('shows them once the TV reveal is done', () => {
    expect(publicVisibility({ status: 'draw_done', drawRevealed: true, groups, groupMatches })).toEqual({
      poolsRevealed: true,
      hasGroups: true,
      hasGroupCalendar: true,
    })
  })

  it('always shows them once the tournament is live, even if the reveal was skipped', () => {
    const v = publicVisibility({ status: 'live', drawRevealed: false, groups, groupMatches })
    expect(v.hasGroups).toBe(true)
    expect(v.hasGroupCalendar).toBe(true)
  })

  it('shows them once finished or archived, even without a reveal', () => {
    for (const status of ['finished', 'archived']) {
      expect(publicVisibility({ status, drawRevealed: false, groups, groupMatches }).poolsRevealed).toBe(true)
    }
  })

  it('has nothing to show before the draw', () => {
    expect(publicVisibility({ status: 'registration', drawRevealed: false, groups: [], groupMatches: [] })).toEqual({
      poolsRevealed: true,
      hasGroups: false,
      hasGroupCalendar: false,
    })
  })

  it('has no group calendar without group matches', () => {
    expect(publicVisibility({ status: 'live', drawRevealed: true, groups, groupMatches: [] }).hasGroupCalendar).toBe(false)
  })
})
