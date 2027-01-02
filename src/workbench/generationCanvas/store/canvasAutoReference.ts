import { isUnsettledQueueEntry, useGenerationQueueStore } from '../runner/generationQueueStore'
import { calledName, namesInText, parsePromptSegments, removeMention } from '../../assets/promptMentions'
import type { CalledImage, PromptCallSheet } from '../../assets/promptReferenceOffer'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { referenceAssetKindForNode, validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { resolveMentionReference } from '../model/canvasReferenceConnection'
import { currentReferenceMedia, type MentionCandidate } from '../nodes/mentionCandidates'
import { isVisualAnchorNode } from '../../../../electron/shared/canvas/anchorBible'
import { connectNodes } from '../model/graphOps'
import { notifyCanvasEdgeDisconnected } from '../components/canvasFeedback'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { referenceChangeBetween, type ReferenceChange } from './referenceChange'
import { resultUrl } from '../runner/referenceUrl'
import { generationNodeDefaultTitles } from '../model/generationNodeKinds'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isNodeGenerating } from './runRecordHelpers'

/** 他亲手拿掉的那几张（来源卡 id）：名字还在字里就不再提。老项目里这份账还记着「自动连过的」，那几张字里还有头像，读法一样。 */
export const CANVAS_AUTO_REFERENCED_META_KEY = 'autoReferenced'

type Node = GenerationCanvasNode
type Edge = GenerationCanvasEdge
type Queue = Pick<ReturnType<typeof useGenerationQueueStore.getState>, 'entries'>

export function isReferenceTargetBusy(queue: Queue, id: string) {
  return queue.entries.some(entry => entry.nodeId === id && isUnsettledQueueEntry(entry))
}

/** 字里只留他写的字：头像占的位置不算字，也不把前后两截接成一个新名字。 */
const writtenText = (prompt: string) => parsePromptSegments(prompt).map(segment => segment.type === 'text' ? segment.value : '\uFFFC').join('')

/** 这张图在字里叫什么；没起名、名字只有一个字的叫不到。 */
function nameOf(node: Node): string | null {
  const title = node.title?.trim() ?? ''
  const name = calledName(title)
  const defaults = generationNodeDefaultTitles()
  return name.length >= 2 && !defaults.has(title) && !defaults.has(name) ? name : null
}

/** 小头像用的小图。 */
function thumbnailOf(node: Node | undefined): { thumbnailUrl?: string } {
  const thumbnailUrl = String(node?.result?.thumbnailUrl || '').trim()
  return thumbnailUrl ? { thumbnailUrl } : {}
}

/** 全片叫得出名字的图，没出图的也算；不看分区。 */
function calledNodes(nodes: readonly Node[], target: Node): Map<string, Node[]> {
  const byName = new Map<string, Node[]>()
  for (const node of nodes) {
    if (node.id === target.id || referenceAssetKindForNode(node) !== 'image') continue
    const name = nameOf(node)
    if (name) byName.set(name, [...byName.get(name) ?? [], node])
  }
  return byName
}

function dismissedIds(node: Node): string[] {
  const ledger = node.meta?.[CANVAS_AUTO_REFERENCED_META_KEY]
  return Array.isArray(ledger) ? ledger.filter((id): id is string => typeof id === 'string') : []
}

/** Manual choices and the Tab hint see the same unlinked, addressable sources. */
function referenceSources(target: Node, nodes: readonly Node[], edges: readonly Edge[], items: MentionCandidate[]) {
  const linked = new Set(edges.filter(edge => edge.target === target.id).map(edge => edge.source))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const routes = new Map<string, ReturnType<typeof resolveMentionReference>>()
  return items.flatMap(item => {
    const source = item.group === 'canvas' && item.sourceNodeId ? byId.get(item.sourceNodeId) : undefined
    if (!source || linked.has(source.id)) return []
    const kind = item.kind ?? 'image'
    const route = routes.get(kind) ?? resolveMentionReference(target, nodes, edges, kind)
    routes.set(kind, route)
    if (!route.ok || !validateReferenceEdge(source, target, route.edgeMode).ok) return []
    return [{ source, item }]
  })
}

export function canvasMentionOptions(target: Node, nodes: readonly Node[], edges: readonly Edge[], items: MentionCandidate[]) {
  const sources = referenceSources(target, nodes, edges, items)
  const names = calledNodes(nodes, target)
  const mentioned = new Set(namesInText(writtenText(target.prompt ?? ''), [...names.keys()]).flatMap(hit => names.get(hit.name)!.map(node => node.id)))
  const ranked = sources.map(({ source, item }) => {
    const dx = target.position.x - source.position.x
    const distance = Math.hypot(dx, target.position.y - source.position.y)
    const rank = mentioned.has(source.id) ? 0 : source.kind === 'character' || isVisualAnchorNode(source) ? 1 : dx > 0 ? 2 : 3
    return { item, distance, rank }
  }).filter(entry => entry.rank < 3).sort((a, b) => a.rank - b.rank || a.distance - b.distance)
  const top = ranked.slice(0, 3).map(({ item }) => ({ ...item, groupLabelKey: 'assetLibrary.mentionRecommended' }))
  const promoted = new Set(top.map(item => item.key))
  return { options: [...top, ...items.filter(item => !promoted.has(item.key))], sources }
}

/** 这张图已经是 @ 得到的参考：连线来的、上传来的都算。 */
function landed(media: ReturnType<typeof currentReferenceMedia>, url: string) {
  return media.find(reference => reference.kind === 'image' && reference.url === url)
}

function isAutoReferenceTargetEligible(target: Node | undefined, busy: boolean): target is Node {
  return Boolean(target && !isNodeGenerating(target.status, busy) && (target.kind === 'image' || target.kind === 'video')
    && target.status !== 'recoverable')
}

/** 同名的几张先用哪张：往前数最近一镜用的那张；前面的镜都没用过，就是画布上先有的那张。 */
function usedByPreviousShot(images: readonly CalledImage[], target: Node, nodes: readonly Node[], edges: readonly Edge[]): CalledImage | undefined {
  if (images.length < 2) return images[0]
  const shots = new Map(nodes.map(node => [node.id, node.shotIndex ?? 0]))
  const own = target.shotIndex ?? Infinity
  let best: { image: CalledImage; shot: number } | undefined
  for (const edge of edges) {
    const image = images.find(candidate => candidate.key === edge.source)
    const shot = shots.get(edge.target) ?? 0
    if (image && shot > 0 && shot < own && shot > (best?.shot ?? 0)) best = { image, shot }
  }
  return best?.image ?? images[0]
}

/** 这张卡的字里现在叫得到谁。他停手了才问一次，不跟着画布重算。 */
export function canvasCallSheet(nodes: readonly Node[], edges: readonly Edge[], targetId: string, busy: boolean): Omit<PromptCallSheet, 'shot'> | null {
  const target = nodes.find(node => node.id === targetId)
  if (!isAutoReferenceTargetEligible(target, busy)) return null
  const byName = calledNodes(nodes, target)
  const media = currentReferenceMedia(target, nodes, edges).filter(reference => reference.kind === 'image')
  const linkedUrls = new Map(media.flatMap(reference => reference.sourceNodeId ? [[reference.sourceNodeId, reference.url]] : []))
  const route = resolveMentionReference(target, nodes, edges, 'image')
  const incomingEdges = edges.filter(edge => edge.target === targetId)
  const incoming = new Set(incomingEdges.map(edge => edge.source))
  const imageOf = (node: Node, name: string): CalledImage | null => {
    const url = linkedUrls.get(node.id) ?? resultUrl(node.result)
    const linked = Boolean(url && landed(media, url))
    // 占着首帧那几格的，@ 不到；没连的要真连得上。收满了也列出来，好告诉他满了。
    if (!url || (!linked && (incoming.has(node.id) || (route.ok ? !validateReferenceEdge(node, target, route.edgeMode).ok : route.reason !== 'full')))) return null
    return { key: node.id, name, title: node.title!.trim(), url, linked, ...thumbnailOf(node) }
  }
  const dismissed = new Set(dismissedIds(target))
  return {
    names: [...byName.keys()],
    images(name) {
      const called = byName.get(name) ?? []
      // 他删过的不再提；后来又自己连回来的，线在，头像照样能补。
      if (called.some(node => dismissed.has(node.id) && !linkedUrls.has(node.id))) return []
      const usable = called.flatMap(node => imageOf(node, name) ?? [])
      const first = usable.find(image => image.linked) ?? usedByPreviousShot(usable, target, nodes, edges)
      return first ? [first, ...usable.filter(image => image !== first)] : []
    },
    references: media.map(({ url, label = '', sourceNodeId }) => ({ url, name: calledName(label), ...thumbnailOf(nodes.find(node => node.id === sourceNodeId)) })),
    ...(!route.ok && route.reason === 'full' ? { full: route.max } : {}),
    /** Preview the same successive placements as the real thing, including the last available slot. */
    fits(picked) {
      // 只看这张卡连着的和要连的几张：整张画布几百张卡，每试一张都扫一遍会卡住停手那一下。
      const keys = new Set([targetId, ...incoming, ...picked.map(image => image.key)])
      const near = nodes.filter(node => keys.has(node.id))
      let projected = incomingEdges
      return picked.filter(image => {
        if (image.linked) return true
        const next = resolveMentionReference(target, near, projected, 'image')
        if (!next.ok) return false
        const connected = connectNodes(projected, image.key, targetId, next.edgeMode)
        if (!landed(currentReferenceMedia(target, near, connected), image.url)) return false
        projected = connected
        return true
      })
    },
  }
}

/**
 * 把这几张连到这张卡上，交回真落进参考格的那几张排第几（已经连着的原样交回）。
 * 只管线：字和头像由提示词框写；少落一张，提示词框把整笔放回去（nodePromptReferences）。
 */
export function applyCanvasAutoReference(targetId: string, images: readonly CalledImage[]): { url: string; index: number }[] {
  const read = useGenerationCanvasStore.getState
  const targetNow = () => read().nodes.find(node => node.id === targetId)
  for (const image of images) {
    const target = image.linked ? undefined : targetNow()
    const route = target && resolveMentionReference(target, read().nodes, read().edges, 'image')
    if (route?.ok) read().connectNodes(image.key, targetId, route.edgeMode)
  }
  const target = targetNow()
  const media = target ? currentReferenceMedia(target, read().nodes, read().edges) : []
  return images.flatMap(image => landed(media, image.url) ?? []).map(({ url, index }) => ({ url, index }))
}

const isNamedIn = (text: string, node: Node | undefined) => Boolean(node?.title && namesInText(text, [calledName(node.title)]).length)

/** 他亲手把这几张图拿掉了（删头像、删线、叉格子）：字里还写着名字的记下来，不再提。 */
export function withDismissedReferences(node: Node, nodes: readonly Node[], urls: readonly string[]): Node['meta'] {
  const text = writtenText(node.prompt ?? '')
  const gone = nodes.filter(candidate => candidate.id !== node.id && urls.includes(resultUrl(candidate.result) ?? '') && isNamedIn(text, candidate)).map(candidate => candidate.id)
  return gone.length ? { ...node.meta, [CANVAS_AUTO_REFERENCED_META_KEY]: [...new Set([...dismissedIds(node), ...gone])] } : node.meta
}

/** 画布上的一步：里面每一笔都算在一起，⌘Z 一次退完。 */
export function asOneCanvasStep(run: () => void): void {
  useGenerationCanvasStore.getState().captureHistory()
  withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, run)
}

/** 参考和字里的头像一起被拿掉以后的那一版卡 → 参考变了什么。开着的提示词框收到这一版字时记进自己的撤销：⌘Z 头像回来，线也回来。 */
const removals = new WeakMap<Node, ReferenceChange>()
export const removalWrittenWith = (node: Node): ReferenceChange | null => removals.get(node) ?? null

/** 他亲手拿掉参考（删线、叉格子）都走这里：画布算一步，开着的提示词框也算一步。 */
export function removeByHand(run: () => void): void {
  asOneCanvasStep(() => {
    const before = useGenerationCanvasStore.getState()
    run()
    const after = useGenerationCanvasStore.getState()
    const untouched = new Set(before.nodes)
    for (const node of after.nodes) {
      const change = untouched.has(node) ? null : referenceChangeBetween(node.id, before, after)
      if (change) removals.set(node, change)
    }
  })
}

/** 他在画布上亲手断开的线（选中按 Delete、线上的 ×、参考那一排的 ×）：断了就不再是参考的那几张，字里的头像一起没，字留着。 */
export function disconnectByHand(edgeIds: readonly string[]): void {
  const read = useGenerationCanvasStore.getState
  const before = read()
  if (!before.edges.some(edge => edgeIds.includes(edge.id))) return
  removeByHand(() => {
    edgeIds.forEach(id => read().disconnectEdge(id))
    const { nodes, edges, updateNode } = read()
    const left = new Set(edges.map(edge => edge.id))
    // 整组连进来的，断一条就断一组：每一张收图的卡都要看。
    for (const id of new Set(before.edges.filter(edge => !left.has(edge.id)).map(edge => edge.target))) {
      const node = nodes.find(candidate => candidate.id === id)
      if (!node) continue
      const kept = new Set(currentReferenceMedia(node, nodes, edges).map(reference => reference.url))
      const gone = currentReferenceMedia(node, before.nodes, before.edges).map(reference => reference.url).filter(url => !kept.has(url))
      const prompt = gone.reduce(removeMention, node.prompt ?? '')
      const meta = withDismissedReferences(node, nodes, gone)
      if (prompt !== (node.prompt ?? '') || meta !== node.meta) updateNode(id, { prompt, meta })
    }
  })
}

/** 手动断开连线（点线上 × 或选中按 Delete）唯一入口：断开并弹可撤销提示。 */
export function disconnectEdgesWithUndoToast(edgeIds: readonly string[]): void {
  if (!edgeIds.length) return
  disconnectByHand(edgeIds)
  notifyCanvasEdgeDisconnected(() => useGenerationCanvasStore.getState().undo())
}

/** 换上新的字以后，名字已经不在字里的，账就清了：再写到它还能提。`fresh` = 整段换掉的，全清。 */
export function promptPatch(node: Node, nodes: readonly Node[], prompt: string, fresh = false): Partial<Node> {
  const dismissed = dismissedIds(node)
  if (!dismissed.length) return { prompt }
  const text = writtenText(prompt)
  const kept = fresh ? [] : dismissed.filter(id => isNamedIn(text, nodes.find(candidate => candidate.id === id)))
  return kept.length === dismissed.length ? { prompt } : { prompt, meta: { ...node.meta, [CANVAS_AUTO_REFERENCED_META_KEY]: kept } }
}
