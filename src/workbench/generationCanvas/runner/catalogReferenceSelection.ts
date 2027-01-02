import { asUrl, originalBesidePreview, type ReferenceAssetId, type ReferenceAssetIndex, withoutCanvasView } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { hasIndexedStoryboardFrames } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { referenceFailure } from '../../../../electron/shared/referenceFailure'
import { mergeReferenceDurations, type ReferenceDurationEvidence } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { measuredDuration, type DisputedDuration } from '../../../media/measuredReferenceDurations'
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
  /** 提示词里的 @ 换成和参考格同一套内部键；这次没带的那张由投影抹掉。 */
  bindMention: (address: string) => string
  resolve: (bound: string) => string
  /** 时长记录对不上、还没量过的那几段。 */
  disputed: readonly DisputedDuration[]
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
  /** 认不回原件时点名用：哪张卡要发、这张图在它参考栏上叫什么。 */
  naming: { nodeId?: string; name?: (address: string) => string | undefined } = {},
): CatalogReferenceSelection {
  const assetKeys = new Map<ReferenceAssetId, string>()
  const storedKeys = new Map<string, string>()
  const byKey = new Map<string, BoundReference>()
  const addressByKey = new Map<string, string>()
  const listed = readStringArray(meta.referenceImageUrls)
  const bind = (address: string, sourceId?: ReferenceAssetId, extractedOriginal?: string): string => {
    const id = sourceId ? assets.canonical(sourceId) : assets.identify(address)
    const original = withoutCanvasView(address.trim())
    if (!original || (!id && !asUrl(original) && !original.startsWith('/'))) return address
    // 列表里已经有它旁边那张原图：这个地址指的就是那一张。
    const beside = id ? undefined : originalBesidePreview(original, listed)
    if (beside) return bind(beside)
    const prior = id ? assetKeys.get(id) : storedKeys.get(original)
    if (prior) return prior
    const key = 'nomi-reference-slot:' + byKey.size
    addressByKey.set(key, original)
    if (id) {
      assetKeys.set(id, key)
      byKey.set(key, { kind: 'asset', id, extractedOriginal })
    } else {
      storedKeys.set(original, key)
      // 两张卡记着同一个原图地址不算认不出：地址本身就是要发的那张。只有小图要靠画布认回原图。
      byKey.set(key, !assets.isPreview(original) ? { kind: 'legacy', original }
        : assets.isAmbiguous(original) ? { kind: 'ambiguous' } : { kind: 'preview' })
    }
    return key
  }
  const resolve = (value: string): string => {
    const bound = byKey.get(value)
    if (!bound) return value
    if (bound.kind === 'ambiguous') throw referenceIssue(value, true)
    const original = bound.kind === 'asset' ? bound.extractedOriginal ?? assets.original(bound.id)
      : bound.kind === 'legacy' ? bound.original : undefined
    if (original === undefined) {
      throw referenceIssue(value)
    }
    return original
  }
  const referenceIssue = (key: string, ambiguous = false) => {
    const address = addressByKey.get(key)!
    return referenceFailure({
      address, ambiguous, nodeId: naming.nodeId, name: naming.name?.(address),
      message: name => i18n.t(ambiguous
        ? 'generationCommon.observability.error.assetInvalid.ambiguousNamed'
        : 'generationCommon.observability.error.assetInvalid.reasonNamed', { name }),
    })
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
  const disputed: DisputedDuration[] = []
  for (const [key, item] of durations) {
    if (item.kind !== 'conflict') continue
    const address = resolve(key)
    const kind = (raw.referenceAudios ?? []).some(url => bind(url) === key) ? 'audio_ref' : 'video_ref'
    const seconds = measuredDuration(address)
    if (seconds) durations.set(key, { kind, seconds })
    else disputed.push({ address, kind })
  }

  return {
    [REFERENCE_SELECTION]: true,
    meta: boundMeta,
    bindMention: address => bind(address),
    resolve,
    disputed,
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

/** 占位换回原件：请求里的参考字段和按地址记的视频时长一起换。 */
export function resolveReferenceFields(meta: Record<string, unknown>, parameterKeys: readonly string[], resolve: (bound: string) => string): Record<string, unknown> {
  const next = projectReferenceFields(meta, parameterKeys, resolve)
  const seconds = next.referenceVideoSeconds
  if (seconds && typeof seconds === 'object') {
    next.referenceVideoSeconds = Object.fromEntries(Object.entries(seconds).map(([key, value]) => [resolve(key), value]))
  }
  return next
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
