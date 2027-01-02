// 「认不回原件的那一张」在一张卡上是谁：参考栏上叫什么（号和名字只有这一处算），「去掉这张」拿掉哪些。
import { canvasReferenceAssets, type ReferenceAssetId } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { referencePictureRef } from '../../../../electron/shared/referenceFailure'
import i18n from '../../../i18n'
import { mentionUrlsInOrder, removeMention, withoutImageSuffix } from '../../assets/promptMentions'
import { resolveReferenceInfos } from '../../assets/referenceNames'
import { peekAllProjectAssets } from '../../assets/useAllProjectAssets'
import { setFailureReferenceNamer } from '../../observability/failureReferenceName'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { readParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { removeByHand, withDismissedReferences } from '../store/canvasAutoReference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { PARKED_KEY } from './controls/referenceList'
import { currentReferenceMedia } from './mentionCandidates'

const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []

const carrierKeys = (meta: Record<string, unknown>): string[] => [...new Set([
  ...GENERIC_REFERENCE_KEYS, ...readParameterReferenceSlots(meta).map((slot) => slot.key), 'archetypeInput', PARKED_KEY,
])].filter((key) => key in meta)

const sourceAddresses = (source: GenerationCanvasNode | undefined): string[] =>
  [source?.result?.url, source?.result?.providerUrl, source?.result?.thumbnailUrl].filter((url): url is string => Boolean(url))

/** 这张卡上指纹说的那一张：它出现过的全部地址（同一张图的几种写法算一张），和把它接进来的线。 */
export function referencePictureOn(
  node: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  ref: string,
): { addresses: ReadonlySet<string>; edgeIds: readonly string[] } {
  const meta = (node.meta || {}) as Record<string, unknown>
  const inbound = edges.filter((edge) => edge.target === node.id).map((edge) => ({
    edge, addresses: sourceAddresses(nodes.find((candidate) => candidate.id === edge.source)),
  }))
  const candidates = [
    ...carrierKeys(meta).flatMap((key) => strings(meta[key])),
    ...(node.references ?? []),
    ...mentionUrlsInOrder(node.prompt ?? ''),
    ...inbound.flatMap((item) => item.addresses),
    ...currentReferenceMedia(node, nodes, edges).map((item) => item.url),
  ]
  const assets = canvasReferenceAssets(nodes)
  const named = candidates.filter((url) => referencePictureRef(url) === ref)
  const ids = new Set(named.map(assets.identify).filter((id): id is ReferenceAssetId => Boolean(id)))
  const addresses = new Set([...named, ...candidates.filter((url) => { const id = assets.identify(url); return Boolean(id && ids.has(id)) })])
  return { addresses, edgeIds: inbound.filter((item) => item.addresses.some((url) => addresses.has(url))).map((item) => item.edge.id) }
}

/** 「去掉这张」给不给得出：这张卡上找得到这张图。 */
export function referenceOnCard(node: GenerationCanvasNode, ref: string): boolean {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  return referencePictureOn(node, nodes, edges, ref).addresses.size > 0
}

/** 参考栏上他看见的号和名字（「图片2 · 林晚」）；首尾帧那类不编号的格只有名字。这张卡上没有这张图 → null。 */
export function referenceBarName(
  node: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  ref: string,
): string | null {
  const { addresses } = referencePictureOn(node, nodes, edges, ref)
  const numbered = currentReferenceMedia(node, nodes, edges).find((item) => addresses.has(item.url))
  const url = numbered?.url ?? [...addresses][0]
  if (!url) return null
  const kind = numbered?.kind ?? 'image'
  const info = resolveReferenceInfos({
    nodeId: node.id, references: [{ url, kind }], nodes, edges, library: peekAllProjectAssets(),
    fallbackName: () => i18n.t(kind === 'video' ? 'assetLibrary.referenceVideo' : kind === 'audio' ? 'assetLibrary.referenceAudio' : 'assetLibrary.referenceImage'),
  }).get(url)!
  const name = withoutImageSuffix(info.name)
  if (!numbered) return name
  const key = kind === 'video' ? 'assetLibrary.referenceVideoIndexed' : kind === 'audio' ? 'assetLibrary.referenceAudioIndexed' : 'assetLibrary.referenceImageIndexed'
  return `${i18n.t(key, { index: numbered.index })} · ${name}`
}

/**
 * 「去掉这张」：这张图在参考栏、连线和字里的 @ 一起拿掉，失败态收起；⌘Z 一次退回。
 * 不发任何请求——生成键上这时就是新价，他点了才发。
 */
export function removeReferencePicture(nodeId: string, ref: string): void {
  const read = useGenerationCanvasStore.getState
  const { nodes, edges } = read()
  const node = nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return
  const { addresses, edgeIds } = referencePictureOn(node, nodes, edges, ref)
  if (!addresses.size) return
  removeByHand(() => {
    edgeIds.forEach((id) => read().disconnectEdge(id))
    const current = read().nodes.find((candidate) => candidate.id === nodeId)!
    const without = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.filter((item) => !(typeof item === 'string' && addresses.has(item))).map(without)
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).filter(([, item]) => !(typeof item === 'string' && addresses.has(item))).map(([key, item]) => [key, without(item)]))
      }
      return value
    }
    const meta = (current.meta || {}) as Record<string, unknown>
    const keys = new Set(carrierKeys(meta))
    const next = without(Object.fromEntries(Object.entries(meta).filter(([key]) => keys.has(key)))) as Record<string, unknown>
    const cleared = { ...Object.fromEntries(Object.entries(meta).filter(([key]) => !keys.has(key))), ...next }
    read().updateNode(nodeId, {
      meta: withDismissedReferences({ ...current, meta: cleared }, read().nodes, [...addresses]),
      references: (current.references ?? []).filter((url) => !addresses.has(url)),
      prompt: [...addresses].reduce(removeMention, current.prompt ?? ''),
    })
    read().dismissNodeError(nodeId)
  })
}

setFailureReferenceNamer((ref, nodeId) => {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const node = nodes.find((candidate) => candidate.id === nodeId)
  return node ? referenceBarName(node, nodes, edges, ref) : null
})
