import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { zodResolver } from './zodResolver'

const schema = z.object({
  name: z.string().min(1, 'Enter a name'),
  campaign: z.object({
    goal: z.string().max(5, 'Too long'),
    segments: z.array(z.object({ name: z.string().min(1, 'Enter a segment name'), weight: z.number().min(1, 'At least 1') })).max(2, 'At most 2 segments'),
  }),
})

const run = (values: unknown) => zodResolver(schema)(values as never, undefined, { fields: {}, shouldUseNativeValidation: false })

describe('the zod resolver', () => {
  it('passes the parsed values and no errors when the form is valid', async () => {
    const out = await run({ name: 'A', campaign: { goal: 'ok', segments: [{ name: 'x', weight: 1 }] } })
    expect(out).toEqual({ values: { name: 'A', campaign: { goal: 'ok', segments: [{ name: 'x', weight: 1 }] } }, errors: {} })
  })

  it('returns errors nested the way a form reads them, so a full submit shows them at their fields', async () => {
    const out = await run({ name: '', campaign: { goal: 'far too long', segments: [{ name: 'ok', weight: 2 }, { name: '', weight: 0 }] } })
    expect(out.values).toEqual({})
    expect(out.errors).toMatchObject({
      name: { message: 'Enter a name' },
      campaign: { goal: { message: 'Too long' }, segments: [undefined, { name: { message: 'Enter a segment name' }, weight: { message: 'At least 1' } }] },
    })
  })

  it('puts a list-level error on the list itself', async () => {
    const out = await run({ name: 'A', campaign: { goal: '', segments: [{ name: 'a', weight: 1 }, { name: 'b', weight: 1 }, { name: 'c', weight: 1 }] } })
    expect((out.errors as { campaign: { segments: { message: string } } }).campaign.segments.message).toBe('At most 2 segments')
  })

  it('keeps only the first problem with a field', async () => {
    const two = zodResolver(z.object({ code: z.string().min(3, 'Too short').regex(/^\d+$/, 'Digits only') }))
    const out = await two({ code: 'a' } as never, undefined, { fields: {}, shouldUseNativeValidation: false })
    expect((out.errors as { code: { message: string } }).code.message).toBe('Too short')
  })
})
