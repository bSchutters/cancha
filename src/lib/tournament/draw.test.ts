import { describe, it, expect } from 'vitest'
import { drawGroups, groupLabel, maxGroupsFor, minGroupSizeFor, MIN_GROUP_SIZE } from './draw'
import { makeRng } from './rng'
import type { TeamRef } from './types'

const makeTeams = (n: number): TeamRef[] =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Team ${i + 1}` }))

describe('drawGroups', () => {
  it('distributes 16 teams into 4 balanced groups', () => {
    const groups = drawGroups(makeTeams(16), 4, makeRng(42))
    expect(groups).toHaveLength(4)
    expect(groups.map((g) => g.label)).toEqual(['A', 'B', 'C', 'D'])
    groups.forEach((g) => expect(g.teams).toHaveLength(4))
    const all = groups.flatMap((g) => g.teams.map((t) => t.id))
    expect(new Set(all).size).toBe(16)
  })

  it('keeps group sizes within 1 when not divisible', () => {
    const groups = drawGroups(makeTeams(14), 4, makeRng(7))
    const sizes = groups.map((g) => g.teams.length).sort()
    expect(sizes).toEqual([3, 3, 4, 4])
    expect(sizes[3] - sizes[0]).toBeLessThanOrEqual(1)
  })

  it('is deterministic for a given seed', () => {
    const a = drawGroups(makeTeams(12), 3, makeRng(99))
    const b = drawGroups(makeTeams(12), 3, makeRng(99))
    expect(a).toEqual(b)
  })

  it('never makes a pool under 3: refuses 11 teams in 4 pools, accepts 12', () => {
    expect(MIN_GROUP_SIZE).toBe(3)
    expect(() => drawGroups(makeTeams(11), 4, makeRng(1))).toThrow()
    expect(drawGroups(makeTeams(12), 4, makeRng(1)).map((g) => g.teams.length)).toEqual([3, 3, 3, 3])
  })

  it('pool formats need 3 teams a group, elimination and swiss formats 2', () => {
    expect(['groups_ko', 'league', undefined].map(minGroupSizeFor)).toEqual([3, 3, 3])
    expect(['single_elim', 'double_elim', 'swiss'].map(minGroupSizeFor)).toEqual([2, 2, 2])
  })

  it('maxGroupsFor gives the most pools of at least 3', () => {
    expect([0, 2, 3, 7, 8, 9, 16].map(maxGroupsFor)).toEqual([0, 0, 1, 2, 2, 3, 5])
  })

  it('throws when there are fewer teams than groups', () => {
    expect(() => drawGroups(makeTeams(3), 4, makeRng(1))).toThrow()
  })

  it('labels beyond Z', () => {
    expect(groupLabel(0)).toBe('A')
    expect(groupLabel(25)).toBe('Z')
    expect(groupLabel(26)).toBe('AA')
  })
})
