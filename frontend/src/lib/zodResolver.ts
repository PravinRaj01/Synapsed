import { set, type FieldErrors, type FieldValues, type Resolver } from 'react-hook-form'
import type { ZodType } from 'zod'

/**
 * Connect a zod schema to react-hook-form. This is the whole of what @hookform/resolvers does for zod, written
 * here because that package's optional peer dependencies conflict with this project's dependency tree.
 *
 * Errors come back nested the way the form reads them (`errors.campaign.segments[0].name`), not under flat keys such
 * as "campaign.name": a full submit stores them as they are, so a flat key would never reach its field.
 */
export function zodResolver<T extends FieldValues>(schema: ZodType<T>): Resolver<T> {
  return async (values) => {
    const result = schema.safeParse(values)
    if (result.success) return { values: result.data, errors: {} }
    const errors: Record<string, unknown> = {}
    const seen = new Set<string>()
    for (const issue of result.error.issues) {
      const key = issue.path.join('.')
      if (!key || seen.has(key)) continue // the first problem with a field is the one shown
      seen.add(key)
      set(errors, key, { type: issue.code, message: issue.message })
    }
    return { values: {}, errors: errors as FieldErrors<T> }
  }
}
