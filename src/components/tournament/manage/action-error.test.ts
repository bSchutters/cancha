import { describe, it, expect } from 'vitest'
import { actionErrorText } from './action-error'
import { makeT } from '@/i18n'

describe('actionErrorText', () => {
  const details = { teams: 7, groups: 3, maxGroups: 2, minSize: 3 }

  it('words a too-small draw in the organiser language, with the proposal', () => {
    expect(actionErrorText({ code: 'POOLS_TOO_SMALL', message: 'fr', details }, makeT('en'))).toBe(
      '7 teams cannot fill 3 groups of at least 3. Use 2 group(s) at most, or confirm more teams.',
    )
    for (const lang of ['fr', 'nl'] as const) {
      const text = actionErrorText({ code: 'POOLS_TOO_SMALL', message: 'fr', details }, makeT(lang)) ?? ''
      expect(text.startsWith('7 ')).toBe(true)
      expect(text).toContain(' 2 poule(s)')
      expect(text).not.toMatch(/[{}]|product\./)
    }
  })

  it('says there are too few teams when no pool can be filled', () => {
    const text = actionErrorText({ code: 'POOLS_TOO_SMALL', details: { ...details, teams: 2, maxGroups: 0 } }, makeT('en'))
    expect(text).toBe('The draw needs at least 3 confirmed teams (2 so far).')
  })

  it('falls back to the server message for other codes', () => {
    expect(actionErrorText({ code: 'BUSY', message: 'Occupé' }, makeT('en'))).toBe('Occupé')
    expect(actionErrorText(undefined, makeT('en'))).toBeUndefined()
  })
})
