/**
 * 参考行的派生数据：哪些图「不会发」（淡显）、每张图叫什么、参考数组里放了几张。
 * 全是读：输入是节点、图与槽的当前取值，输出只给参考行渲染（名字是投影，不落盘）。
 */
import type { ArchetypeMode, ArchetypeReferenceSlotKind } from '../../../../../electron/shared/modelArchetypes'
import { SLOT_ACCEPTS } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { GenerationCanvasNode, GenerationCanvasEdge } from '../../model/generationCanvasTypes'
import { referenceAssetKindForNode } from '../../agent/referenceEdgeCapability'
import { peekAllProjectAssets } from '../../../assets/useAllProjectAssets'
import type { ReferenceArrangement, ReferenceConnection } from '../../runner/referencePlacementCore'
import { resolveReferenceInfos } from '../../../assets/referenceNames'
import type { AssetKind } from '../../../assets/assetTypes'
import type { AssetSlot } from '../../../assets/AssetReference'
import { referenceConnections } from '../../runner/referenceSlots'
import { readArchetypeArray, type ArchetypeArraySlot } from './archetypeMeta'
import { readReferenceList } from './referenceList'
import type { ReferenceKindCounts } from './referenceRowTail'
import { resultPreviewUrl } from './parameterControlModel'

/** 这一格发出去的是哪一类（首帧格也收视频来源，发的是抽出来的那张图）。 */
const slotAsset = (kind: ArchetypeReferenceSlotKind): 'image' | 'video' | 'audio' =>
  kind === 'video_ref' || kind === 'source_video' ? 'video' : kind === 'audio_ref' ? 'audio' : 'image'

export type ReferenceSendTally = {
  sent: ReferenceKindCounts
  notSent: ReferenceKindCounts
  heldCards?: string[]
  unsentImages?: string[]
  lastFrameAsReference?: boolean
}

/** 这几个生成方式里，每一样最多的那个收几件（问档案的槽声明；槽没写上限 = 不限）。 */
export function referenceCapacity(modes: readonly Pick<ArchetypeMode, 'slots'>[]): ReferenceKindCounts {
  const most = { image: 0, video: 0, audio: 0 }
  for (const mode of modes) {
    for (const kind of ['image', 'video', 'audio'] as const) {
      const room = mode.slots.filter((slot) => SLOT_ACCEPTS[slot.kind].includes(kind)).reduce((sum, slot) => sum + (slot.max ?? Infinity), 0)
      most[kind] = Math.max(most[kind], room)
    }
  }
  return most
}

/**
 * 这次每样发几件、几件发不出：放进来的（连线 + 卡自己的上传）逐件问落槽结果（和发送同一份摆法）在不在里面。
 * 不另问「选方式」那套件数——那套认连线角色，首尾帧边落进图片列表格时它数成 1 张，实际两张都发。
 * 连着还没出图的也算一件；「先放一边」的旧残留不算。
 */
export function referenceSendTally(
  node: Pick<GenerationCanvasNode, 'meta'>,
  placement: Pick<ReferenceArrangement, 'slots' | 'parked'> & Partial<Pick<ReferenceArrangement, 'heldCards'>>,
  connections: readonly ReferenceConnection[],
  /** 画布上的连线用源节点的名字。 */
  nameOf: (sourceNodeId: string) => string = (id) => id,
  uploadNameOf?: (url: string) => string | undefined,
): ReferenceSendTally {
  const meta = (node.meta || {}) as Record<string, unknown>
  const sent = { image: 0, video: 0, audio: 0 }
  const notSent = { image: 0, video: 0, audio: 0 }
  const fills = placement.slots.flatMap((slot) => slot.fills.map((fill) => ({ fill, kind: slotAsset(slot.slotKind) })))
  for (const { kind } of fills) sent[kind] += 1
  const sources = new Set(fills.flatMap(({ fill }) => (fill.origin.type === 'edge' ? [fill.origin.sourceNodeId] : [])))
  const seen = new Set(fills.flatMap(({ fill }) => (fill.url ? [fill.url] : [])))
  const held = new Set(placement.heldCards ?? [])
  const heldSources = new Set<string>()
  const unsentImages: string[] = []
  for (const item of connections) {
    if (sources.has(item.sourceNodeId) || (item.url && seen.has(item.url))) continue
    if (item.url) seen.add(item.url)
    if (held.has(item.sourceNodeId)) {
      heldSources.add(item.sourceNodeId)
      continue
    }
    notSent[item.asset] += 1
    if (item.asset === 'image' && item.url) {
      const name = nameOf(item.sourceNodeId)
      if (name) unsentImages.push(name)
    }
  }
  const sourceVideo = typeof meta.sourceVideoUrl === 'string' ? meta.sourceVideoUrl.trim() : ''
  const uploads = [
    ...readReferenceList(meta).filter((url) => !placement.parked.includes(url)).map((url) => ['image', url] as const),
    ...[...readArchetypeArray(meta, 'referenceVideoUrls'), sourceVideo].map((url) => ['video', url] as const),
    ...readArchetypeArray(meta, 'referenceAudioUrls').map((url) => ['audio', url] as const),
  ]
  for (const [kind, url] of uploads) {
    if (!url || seen.has(url)) continue
    seen.add(url)
    notSent[kind] += 1
    const name = kind === 'image' ? uploadNameOf?.(url) : undefined
    if (name) unsentImages.push(name)
  }
  const lastFrameAsReference = fills.some(({ fill }) => fill.origin.type === 'edge' && fill.origin.asReference)
  return { sent, notSent, heldCards: [...heldSources].map(nameOf), unsentImages, lastFrameAsReference }
}

export function computeReferenceRowModel(args: {
  node: GenerationCanvasNode
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  meta: Record<string, unknown>
  assetSlots: AssetSlot[]
  assetValuesByKey: Record<string, string | string[] | undefined>
  arraySlots: ArchetypeArraySlot[]
  /** 每个数组格占了几个位置（连着、还没出图的也占）。 */
  occupiedByKey?: ReadonlyMap<string, number>
  /** 参考总数到顶了：上限是几。没到顶不给。 */
  totalLimit?: number | undefined
  /** 这次的落槽结果（和请求组装同一个推导）：unused = 发不出去的图，parked = 其中「先放一边」的旧工程残留（点一下放回在用）。 */
  placement: Pick<ReferenceArrangement, 'slots' | 'unused' | 'parked' | 'heldCards'>
  showReferences: boolean
  fallbackName: (kind: AssetKind) => string
}) {
  const { node, nodes, edges, assetSlots, assetValuesByKey, arraySlots } = args
  const inboundImageUrls = edges
    .filter((edge) => edge.target === node.id)
    .flatMap((edge) => {
      const source = nodes.find((candidate) => candidate.id === edge.source)
      const url = source && referenceAssetKindForNode(source) === 'image' ? resultPreviewUrl(source) : ''
      return url ? [url] : []
    })
  const shownUrls = new Set(Object.values(assetValuesByKey).flat().filter((value): value is string => Boolean(value)))
  // 这次发不出去的图（模型自己放不下、或模型不收图）：只变淡，行尾一句话报数。方式已经按输入挑了收得最多的那种，
  // 落不进格子的就是真发不出去的——上传的由 resolveReferencePlacement 推导（和请求组装同一个函数），连线的是没落进格子的那几条。
  const unusedUrls = Array.from(new Set([...inboundImageUrls, ...args.placement.unused])).filter((url) => !shownUrls.has(url))
  const parked = new Set(args.placement.parked)
  const parkedUrls = new Set(unusedUrls.filter((url) => parked.has(url)))
  const referenceInfos = args.showReferences
    ? resolveReferenceInfos({
      nodeId: node.id,
      references: [
        ...assetSlots.flatMap((slot) => {
          const raw = assetValuesByKey[slot.key]
          return (Array.isArray(raw) ? raw : [raw]).filter((url): url is string => Boolean(url)).map((url) => ({ url, kind: slot.accept }))
        }),
        ...unusedUrls.map((url) => ({ url, kind: 'image' as AssetKind })),
      ],
      nodes, edges, library: peekAllProjectAssets(), fallbackName: args.fallbackName,
    })
    : undefined
  // 行尾按类型报数（图 30 · 视频 10 · 音频 10）：视频、音频不再算进「参考图」。每种都到上限 = 都放满了。
  const filled = arraySlots.map((slot) => ({ slot, count: ((assetValuesByKey[slot.metaKey] as string[] | undefined) ?? []).filter(Boolean).length }))
  const arrayCounts = { image: 0, video: 0, audio: 0 }
  for (const { slot, count } of filled) arrayCounts[slot.accept] += count
  const arrayCount = arrayCounts.image + arrayCounts.video + arrayCounts.audio
  const arrayFull = filled.length > 0 && filled.every(({ slot, count }) => slot.max !== undefined && count >= slot.max)
  // 放满了写「3/3」：总数到顶写总数；只放了一种又放满了写这一种。几种各有各的上限时，由行尾按类型报数。
  const used = arraySlots.map((slot) => ({ max: slot.max, count: args.occupiedByKey?.get(slot.metaKey) ?? 0 })).filter(({ count }) => count > 0)
  const only = used.length === 1 ? used[0]! : null
  const fullMark = args.totalLimit !== undefined ? `${args.totalLimit}/${args.totalLimit}`
    : only?.max !== undefined && only.count >= only.max ? `${only.max}/${only.max}` : ''
  const sendTally = referenceSendTally(node, args.placement, referenceConnections(node, nodes, edges),
    (id) => nodes.find((candidate) => candidate.id === id)?.title?.trim() || args.fallbackName('image'),
    (url) => referenceInfos?.get(url)?.name)
  return { unusedUrls, parkedUrls, referenceInfos, arrayCount, arrayCounts, arrayFull, fullMark, sendTally }
}
