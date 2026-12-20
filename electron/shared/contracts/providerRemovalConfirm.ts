import { z } from 'zod'

export function hasUnsafeRemovalCharacters(value: string): boolean {
  return /[\p{Cc}\p{Bidi_Control}]/u.test(value)
}

const displayText = z.string().refine(value => value.trim().length > 0 && !hasUnsafeRemovalCharacters(value))
const id = z.string().max(160).refine(value => value.length > 0 && value === value.trim() && !hasUnsafeRemovalCharacters(value))
const provider = { vendorKey: id, vendorName: displayText }

// Only display data crosses IPC. No credential, fingerprint or caller-supplied decision.
export const providerRemovalConfirmSchema = z.discriminatedUnion('target', [
  z.strictObject({
    ...provider,
    target: z.literal('models'),
    modelKeys: z.array(id).nonempty().max(200).readonly(),
    modelLabels: z.array(displayText).max(200).readonly(),
  }),
  z.strictObject({
    ...provider,
    target: z.literal('connection'),
    modelCount: z.int().nonnegative(),
    hasSavedKey: z.boolean(),
    builtinBackWithKey: z.boolean(),
  }),
]).refine(data => data.target === 'connection' || (
  data.modelKeys.length === data.modelLabels.length && new Set(data.modelKeys).size === data.modelKeys.length
))

export type ProviderRemovalConfirmPayload = z.infer<typeof providerRemovalConfirmSchema>
