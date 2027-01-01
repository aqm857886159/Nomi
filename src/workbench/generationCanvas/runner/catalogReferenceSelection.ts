import { asUrl, type ReferenceAssetId, type ReferenceAssetIndex } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { hasIndexedStoryboardFrames } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import { mergeReferenceDurations, type ReferenceDurationEvidence } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import i18n from '../../../i18n'
import { readParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { PARKED_KEY } from '../nodes/controls/referenceList'
import { readStringArray, uniqueStrings } from './catalogTaskResolve'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'

const REFERENCE_SELECTION: unique symbol = Symbol()
export type CatalogReferenceSelection = {
  readonly [REFERENCE_SELECTION]: true
  meta: Record<string, unknown>
  references: Partial<ResolvedGenerationReferences>
  bindMention: (address: string, sent: ReadonlySet<string>, position: number) => string
  resolve: (bound: string) => string
  identityOf: (bound: string) => ReferenceAssetId | null | undefined
}

type BoundReference =
  | { kind: 'asset'; id: ReferenceAssetId; extractedOriginal?: string }
  | { kind: 'legacy'; original: string }
  | { kind: 'preview' }
  | { kind: 'ambiguous' }

// Placement and prompt numbering use request-local keys. Only after the slots
// are fixed do the typed bindings resolve to originals for the wire request.
export function catalogReferenceSelection(
  assets: ReferenceAssetIndex,
  meta: Record<string, unknown>,
  raw: Partial<ResolvedGenerationReferences>,
): CatalogReferenceSelection {
  const assetKeys = new Map<ReferenceAssetId, string>()
  const storedKeys = new Map<string, string>()
  const byKey = new Map<string, BoundReference>()
  const projectedPositions = new Map<string, number>()
  const bind = (address: string, sourceId?: ReferenceAssetId, extractedOriginal?: string): string => {
    const id = sourceId ?? assets.identify(address)
    const original = address.trim()
    if (!original || (!id && !asUrl(original) && !original.startsWith('/'))) return address
    const prior = id ? assetKeys.get(id) : storedKeys.get(original)
    if (prior) return prior
    const key = 'nomi-reference-slot:' + byKey.size
    if (id) {
      assetKeys.set(id, key)
      byKey.set(key, { kind: 'asset', id, extractedOriginal })
    } else {
      storedKeys.set(original, key)
      byKey.set(key, assets.isAmbiguous(original) ? { kind: 'ambiguous' }
        : assets.isPreview(original) ? { kind: 'preview' } : { kind: 'legacy', original })
    }
    return key
  }
  const resolve = (value: string): string => {
    const bound = byKey.get(value)
    if (!bound) return value
    if (!projectedPositions.has(value)) projectedPositions.set(value, projectedPositions.size + 1)
    const position = projectedPositions.get(value)!
    if (bound.kind === 'ambiguous') throw referenceIssue(position, true)
    const original = bound.kind === 'asset' ? bound.extractedOriginal ?? assets.original(bound.id)
      : bound.kind === 'legacy' ? bound.original : undefined
    if (original === undefined) {
      throw referenceIssue(position)
    }
    return original
  }
  const referenceIssue = (position: number, ambiguous = false) => {
    const params = { position: String(position) }
    return new Error(tagNomiError('asset-invalid', i18n.t(ambiguous
      ? 'generationCommon.runner.referenceAmbiguous' : 'generationCommon.runner.referenceOriginalMissing', params),
    { ...params, ...(ambiguous ? { ambiguous: 'true' } : {}) }))
  }
  const list = (urls: readonly string[] | undefined, kind: 'image' | 'video' | 'audio', role?: string) => urls && uniqueStrings(
    urls.flatMap(url => {
      const sources = raw.connections?.filter(connection => connection.url === url && connection.asset === kind
        && (!role || connection.edgeMode === role))
      return sources?.length ? sources.map(source => bind(url, source.assetId)) : [bind(url)]
    }),
  )
  const one = (url: string | undefined, id?: ReferenceAssetId, extracted = false) =>
    url ? bind(url, id, extracted ? url : undefined) : url
  const keyed = raw.parameterReferenceUrls
  const fields = readParameterReferenceSlots(meta).map(slot => slot.key)
  const boundMeta = projectReferenceFields(meta, fields, bind, true)
  if (hasIndexedStoryboardFrames(meta) && Array.isArray(meta.referenceImageUrls)) {
    boundMeta.referenceImageUrls = meta.referenceImageUrls.map(url => typeof url === 'string' ? bind(url) : url)
  }
  const parked = new Set(readStringArray(meta[PARKED_KEY]))
  if (parked.size) {
    const used = new Set(readStringArray(meta.referenceImageUrls).filter(url => !parked.has(url)).map(url => bind(url)))
    boundMeta[PARKED_KEY] = uniqueStrings([...parked].map(url => bind(url)).filter(key => !used.has(key)))
  }

  const durations = new Map<string, ReferenceDurationEvidence>()
  const measure = (key: string, item: ReferenceDurationEvidence | null) => {
    const merged = mergeReferenceDurations(durations.get(key), item)
    if (merged) durations.set(key, merged)
  }
  for (const [address, duration] of raw.referenceDurations ?? []) {
    if (!assets.identify(address) && raw.connections?.some(connection => connection.assetId && connection.url === address)) continue
    measure(bind(address), duration)
  }
  for (const [id, measurement] of raw.referenceAssetDurations ?? []) measure(bind(measurement.address, id), measurement.duration)

  return {
    [REFERENCE_SELECTION]: true,
    meta: boundMeta,
    bindMention: (address, sent, position) => {
      if (assets.isAmbiguous(address)) throw referenceIssue(position, true)
      const key = bind(address)
      if (!sent.has(key)) throw referenceIssue(position)
      return key
    },
    resolve,
    identityOf: key => {
      const bound = byKey.get(key)
      if (bound?.kind !== 'asset') return bound && null
      const original = bound.extractedOriginal ?? assets.original(bound.id)
      return original?.startsWith('nomi-local://asset/awaiting/') ? null : bound.id
    },
    references: {
      ...raw,
      referenceImages: list(raw.referenceImages, 'image'),
      referenceVideos: list(raw.referenceVideos, 'video'),
      referenceAudios: list(raw.referenceAudios, 'audio'),
      styleReferenceImages: list(raw.styleReferenceImages, 'image', 'style_ref'),
      characterReferenceImages: list(raw.characterReferenceImages, 'image', 'character_ref'),
      compositionReferenceImages: list(raw.compositionReferenceImages, 'image', 'composition_ref'),
      firstFrameUrl: one(raw.firstFrameUrl, raw.firstFrameAssetId, raw.firstFrameExtracted),
      lastFrameUrl: one(raw.lastFrameUrl, raw.lastFrameAssetId),
      relayFromVideoUrl: one(raw.relayFromVideoUrl, raw.relayFromVideoAssetId),
      connections: raw.connections?.map(({ assetId, ...connection }) => ({ ...connection, url: bind(connection.url, assetId) })),
      parameterReferenceUrls: keyed && Object.fromEntries(Object.entries(keyed)
        .map(([key, url]) => [key, url === null ? null : bind(url, raw.parameterReferenceAssetIds?.[key], raw.firstFrameExtracted && url === raw.firstFrameUrl ? url : undefined)])),
      referenceDurations: durations.size ? durations : undefined,
    },
  }
}

export function projectReferenceFields(
  meta: Record<string, unknown>,
  parameterKeys: readonly string[],
  address: (value: string) => string,
  unique = false,
): Record<string, unknown> {
  const keys = new Set([...GENERIC_REFERENCE_KEYS, ...parameterKeys, 'archetypeInput'])
  const project = (value: unknown): unknown => {
    if (typeof value === 'string') return address(value)
    if (Array.isArray(value)) {
      const mapped = value.map(project)
      return unique && mapped.every(item => typeof item === 'string') ? [...new Set(mapped)] : mapped
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, project(item)]))
    }
    return value
  }
  return Object.fromEntries(Object.entries(meta).map(([key, value]) => [key, keys.has(key) ? project(value) : value]))
}
