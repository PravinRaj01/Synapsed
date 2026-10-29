import { describe, expect, it } from 'vitest'
import { newPassword, passwordRules, passwordStrength } from './passwords'

describe('password rules', () => {
  it('ticks each rule as it is met', () => {
    expect(passwordRules('').map((r) => r.met)).toEqual([false, false, false])
    expect(passwordRules('abcdefgh').map((r) => [r.id, r.met])).toEqual([['length', true], ['letter', true], ['number', false]])
    expect(passwordRules('12345678').map((r) => [r.id, r.met])).toEqual([['length', true], ['letter', false], ['number', true]])
    expect(passwordRules('correct-horse1').every((r) => r.met)).toBe(true)
  })

  it('counts letters in any script', () => {
    expect(passwordRules('kata laluan 1').find((r) => r.id === 'letter')?.met).toBe(true)
    expect(passwordRules('தமிழ்தமிழ்1').find((r) => r.id === 'letter')?.met).toBe(true)
  })

  it('names the first rule that is missing', () => {
    const message = (p: string) => newPassword.safeParse(p).error?.issues[0].message
    expect(message('short1')).toBe('Use at least 8 characters')
    expect(message('abcdefgh')).toBe('Add a number')
    expect(message('12345678')).toBe('Add a letter')
    expect(message('correct-horse1')).toBeUndefined()
  })
})

describe('password strength', () => {
  it('is empty for nothing and weak until the rules are met', () => {
    expect(passwordStrength('')).toEqual({ level: 0, label: '' })
    expect(passwordStrength('abc')).toEqual({ level: 1, label: 'Too weak' })
    expect(passwordStrength('abcdefgh')).toEqual({ level: 1, label: 'Too weak' })
  })

  it('rises with length and variety', () => {
    expect(passwordStrength('abcdefg1')).toEqual({ level: 2, label: 'Fair' })
    expect(passwordStrength('abcdefghijk1')).toEqual({ level: 3, label: 'Good' }) // 12 characters
    expect(passwordStrength('Abcdefg1')).toEqual({ level: 3, label: 'Good' }) // mixed case
    expect(passwordStrength('Abcdefghijk1!')).toEqual({ level: 4, label: 'Strong' })
  })
})
