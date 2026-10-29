import { z } from 'zod'

export const MIN_PASSWORD = 8

export type PasswordRule = { id: 'length' | 'letter' | 'number'; label: string; met: boolean }

/** The rules a new password has to meet, each with whether it is met yet (shown as a checklist while typing). */
export function passwordRules(password: string): PasswordRule[] {
  return [
    { id: 'length', label: `At least ${MIN_PASSWORD} characters`, met: password.length >= MIN_PASSWORD },
    { id: 'letter', label: 'A letter', met: /\p{L}/u.test(password) },
    { id: 'number', label: 'A number', met: /\d/.test(password) },
  ]
}

export type Strength = { level: 0 | 1 | 2 | 3 | 4; label: string }

/**
 * How strong a password looks: 0 when empty, 1 until every rule is met, then 2, rising for 12 or more characters
 * and for mixing upper and lower case or adding a symbol. A guide for the person typing, not a promise.
 */
export function passwordStrength(password: string): Strength {
  if (!password) return { level: 0, label: '' }
  if (!passwordRules(password).every((r) => r.met)) return { level: 1, label: 'Too weak' }
  let level = 2
  if (password.length >= 12) level += 1
  if ((/\p{Ll}/u.test(password) && /\p{Lu}/u.test(password)) || /[^\p{L}\d\s]/u.test(password)) level += 1
  const clamped = Math.min(4, level) as 2 | 3 | 4
  return { level: clamped, label: clamped === 2 ? 'Fair' : clamped === 3 ? 'Good' : 'Strong' }
}

/** A new password: every rule met, with a message naming the first one that is not. */
export const newPassword = z.string().superRefine((value, ctx) => {
  const missing = passwordRules(value).find((r) => !r.met)
  if (missing) ctx.addIssue({ code: 'custom', message: missing.id === 'length' ? `Use at least ${MIN_PASSWORD} characters` : `Add ${missing.label.toLowerCase()}` })
})
