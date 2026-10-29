import { z } from 'zod'
import { newPassword } from './passwords'

/** The sign-up form: details, a password that meets the rules (typed twice) and agreement to the terms. */
export const signupSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter your name'),
    email: z.email('Enter a valid email address'),
    password: newPassword,
    confirm: z.string(),
    terms: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.confirm !== v.password) ctx.addIssue({ code: 'custom', path: ['confirm'], message: 'The passwords do not match' })
    if (!v.terms) ctx.addIssue({ code: 'custom', path: ['terms'], message: 'Agree to the terms and privacy policy to continue' })
  })

export type SignupValues = z.infer<typeof signupSchema>
