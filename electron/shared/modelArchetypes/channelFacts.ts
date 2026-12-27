// Output and input facts for one model on one channel. Presentation and pricing share this projection.
import { aspectRatioControlKey, aspectRatioControlsOf } from '../aspectRatioValue'
import { builtinVendorKeyOfKey } from '../builtinVendorIdentity'
import { sampleFinalResolution } from '../videoCapabilities/sampleMode'
import { specializeArchetypeForVendor } from './entry'
import type { FixedVideoOutput, ModelArchetype } from './types'

export type ChannelDuration = { min?: number; max?: number; options?: string[] }
export type ChannelFacts = {
  specialized: ModelArchetype
  fixedOutput: FixedVideoOutput | undefined
  intents: string[]
  modeTerms: string[]
  maxReferencesBySlotKind: Record<string, number | null>
  resolutions: string[]
  maxResolution: string
  sampleDraftResolution?: string
  sampleFinalResolution?: string
  aspectRatios: string[]
  durationSeconds: ChannelDuration | null
  maxDurationSeconds: number
  hasAudio: boolean
  variants: string[]
}

const RESOLUTION_KEYS = new Set(['resolution', 'resolution_type', 'size', 'quality'])
/** 「出不出声音」那颗开关在各家的键名。 */
export const AUDIO_SWITCH_KEYS: ReadonlySet<string> = new Set(['audio', 'sound', 'generate_audio', 'generateAudio'])
const RESOLUTION_TIER = /^(\d+(?:\.\d+)?)\s*([pk])$/i

export function resolutionTier(value: unknown) {
  const match = typeof value === 'string' && RESOLUTION_TIER.exec(value.trim())
  if (!match) return undefined
  const kilo = match[2].toLowerCase() === 'k'
  return { weight: Number(match[1]) * (kilo ? 1000 : 1), label: match[1] + (kilo ? 'K' : 'p') }
}

export function highestResolution(values: Iterable<string>): string {
  let best = ''
  let rank = 0
  for (const value of values) {
    const tier = resolutionTier(value)
    if (tier && tier.weight > rank) {
      rank = tier.weight
      best = tier.label
    }
  }
  return best
}

export function mergeChannelDuration(a: ChannelDuration | null, b: ChannelDuration | null): ChannelDuration | null {
  if (!a || !b) return a ?? b
  const min = Math.min(a.min ?? Infinity, b.min ?? Infinity)
  const max = Math.max(a.max ?? -Infinity, b.max ?? -Infinity)
  const options = [...new Set([...(a.options ?? []), ...(b.options ?? [])])]
  return { ...(Number.isFinite(min) && { min }), ...(Number.isFinite(max) && { max }), ...(options.length && { options }) }
}

export function projectChannelFacts(archetype: ModelArchetype, vendorKey?: string | null): ChannelFacts {
  // A channel-qualified name (vendor:channel) and a catalog connection (vendor--name) identify the same vendor facts.
  const vendor = builtinVendorKeyOfKey(vendorKey?.split(':', 1)[0]) || vendorKey
  const specialized = specializeArchetypeForVendor(archetype, vendor)
  const fixedOutput = vendor ? specialized.fixedOutputByVendor?.[vendor] : undefined
  const fixedSeconds = fixedOutput?.durationSeconds
  let durationSeconds: ChannelDuration | null = fixedSeconds === undefined ? null : { options: [String(fixedSeconds)] }
  let hasAudio = Boolean(fixedOutput?.audioTrack)
  const resolutions = new Set<string>()
  const aspectRatios = new Set<string>()
  const maxReferencesBySlotKind: Record<string, number | null> = {}
  for (const mode of specialized.modes) {
    for (const slot of mode.slots) {
      const previous = maxReferencesBySlotKind[slot.kind]
      maxReferencesBySlotKind[slot.kind] = slot.max === undefined ? previous ?? null : Math.max(previous ?? 0, slot.max)
    }
    const ratioKey = aspectRatioControlKey(aspectRatioControlsOf(mode.params))
    for (const param of mode.params) {
      const options = param.options.map(option => String(option.value))
      if (param.key === ratioKey) options.forEach(value => aspectRatios.add(value))
      if (RESOLUTION_KEYS.has(param.key) && param.key !== ratioKey) {
        // Size and quality are overloaded: only resolution tiers belong here, never "high" or "16:9".
        for (const value of options) {
          if (param.key.startsWith('resolution') || RESOLUTION_TIER.test(value)) resolutions.add(value)
        }
      }
      for (const option of param.options) if (option.outputResolution) resolutions.add(option.outputResolution)
      if (param.key === 'duration' || param.key === 'duration_seconds') {
        durationSeconds = mergeChannelDuration(durationSeconds, {
          ...(param.min !== undefined && { min: param.min }), ...(param.max !== undefined && { max: param.max }),
          ...(options.length && { options }),
        })
      }
      if (specialized.kind === 'video' && param.type === 'boolean' && AUDIO_SWITCH_KEYS.has(param.key)) hasAudio = true
    }
  }
  const sample = specialized.sampleOf?.spec
  return {
    specialized, fixedOutput, hasAudio, durationSeconds, maxReferencesBySlotKind,
    maxDurationSeconds: Math.max(0, durationSeconds?.max ?? 0, ...(durationSeconds?.options ?? []).map(Number).filter(Number.isFinite)),
    resolutions: [...resolutions], maxResolution: highestResolution(resolutions), aspectRatios: [...aspectRatios],
    intents: [...new Set(specialized.modes.map(mode => mode.intent))],
    modeTerms: [...new Set(specialized.modes.map(mode => mode.vendorTerm).filter(Boolean))],
    variants: [...new Set(specialized.variants?.map(variant => variant.label))],
    ...(sample && { sampleDraftResolution: sample.draftResolution, sampleFinalResolution: sampleFinalResolution(sample) }),
  }
}
