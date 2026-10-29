import { describe, expect, it } from 'vitest'
import { signupSchema } from './signup'

const valid = { name: 'Maya Tan', email: 'maya@acme.io', password: 'correct-horse1', confirm: 'correct-horse1', terms: true }
const problems = (patch: object) => Object.fromEntries(signupSchema.safeParse({ ...valid, ...patch }).error?.issues.map((i) => [i.path.join('.'), i.message]) ?? [])

describe('the sign-up form rules', () => {
  it('accepts a complete form', () => {
    expect(signupSchema.safeParse(valid).success).toBe(true)
  })

  it('needs a name, a valid email, a password that meets the rules, a matching confirmation and the terms', () => {
    expect(problems({ name: '   ' })).toEqual({ name: 'Enter your name' })
    expect(problems({ email: 'maya@' })).toEqual({ email: 'Enter a valid email address' })
    expect(problems({ password: 'short1', confirm: 'short1' })).toEqual({ password: 'Use at least 8 characters' })
    expect(problems({ confirm: 'other-horse1' })).toEqual({ confirm: 'The passwords do not match' })
    expect(problems({ terms: false })).toEqual({ terms: 'Agree to the terms and privacy policy to continue' })
  })
})
