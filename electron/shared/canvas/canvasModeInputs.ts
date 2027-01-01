// 方式由整张画布上的连线与卡片自己的上传共同决定。窗口与外部写入共用同一个输入集。
import type { ModelArchetype } from '../modelArchetypes'
import { modeForInputs, readModePreference, type ModeInput } from '../modelArchetypes/modeForInputs'
import { mentionUrlsInOrder } from '../storyboard/promptMentions'
import { imageReferenceDemand, referenceDemandForEdge, referenceDemandForRole } from './edgeAdmission'
import { firstFrameLeftEmpty, readArchetypeArray, readParkedReferences, readReferenceList } from './canvasReferenceList'
import { findNodeResultUrl, type ResultSource } from './canvasReferenceUrl'

type ModeNode = { id: string; kind: string; prompt?: string; meta?: Record<string, unknown> } & ResultSource
type InputGraph = {
  nodes: readonly ModeNode[]
  edges: readonly { source: string; target: string; mode?: string; targetParamKey?: string }[]
}

// 素材库和已经连入的图没有新边。只读提示词已有的标记，取消 @ 后还原原用途。
export function imageMentions(node: { prompt?: string }): readonly string[] {
  return node.prompt ? mentionUrlsInOrder(node.prompt) : []
}

export function isMentionedImage(mentions: readonly string[], url: string, asset: ModeInput['asset'], mode?: string): boolean {
  return asset === 'image' && (!mode || mode === 'reference') && mentions.includes(url)
}

export type CollectedModeInputs = { inputs: ModeInput[]; firstFrameEmpty: boolean }

/**
 * 这个节点这次实际放进来的东西：画布边（边的角色 × 源素材种类；上游还没出图也算——先跑上游备齐参考）
 * + 节点自己的上传（参考图列表里没「先放一边」的、参考视频 / 音频、源视频）。
 * **不从已解析的参考值收**：解析参考（落哪一格）本身要先知道方式，从那儿收会绕圈。
 */
export function collectModeInputs(node: Pick<ModeNode, 'id' | 'meta' | 'kind' | 'prompt'>, graph: InputGraph): CollectedModeInputs {
  const meta = (node.meta || {}) as Record<string, unknown>
  const inputs: ModeInput[] = []
  const nodesById = nodesByIdOf(graph.nodes)
  const mentioned = imageMentions(node)
  const linked = new Map<string, ModeInput[]>()
  for (const edge of graph.edges) {
    if (edge.target !== node.id || edge.targetParamKey) continue
    // 文本提示没有参考素材，连线与准入使用相同的素材种类及用途。
    const demand = referenceDemandForEdge(nodesById.get(edge.source), edge.mode)
    if (!demand) continue
    const url = findNodeResultUrl(nodesById, edge.source)
    const input = isMentionedImage(mentioned, url, demand.asset, edge.mode) ? imageReferenceDemand() : demand
    const prior = url ? linked.get(url) : undefined
    // 同一素材的副本连到同一用途只占一次。首尾帧用途不同，待生成的边还没有 URL，各自保留位置。
    if (prior?.some(other => other.asset === input.asset && other.slots === input.slots)) continue
    inputs.push(input)
    if (url) linked.set(url, [...(prior ?? []), input])
  }
  // 和落格、发送一样，同一素材既有连线又从素材库选过时，保留边的用途，上传不重复占位。
  const addUpload = (url: string, asset: ModeInput['asset']) => {
    if (linked.get(url.trim())?.some(input => input.asset === asset)) return
    inputs.push(isMentionedImage(mentioned, url, asset) ? imageReferenceDemand() : referenceDemandForRole(undefined, asset))
  }
  const parked = new Set(readParkedReferences(meta))
  for (const url of readReferenceList(meta)) if (!parked.has(url)) addUpload(url, 'image')
  for (const url of readArchetypeArray(meta, 'referenceVideoUrls')) addUpload(url, 'video')
  for (const url of readArchetypeArray(meta, 'referenceAudioUrls')) addUpload(url, 'audio')
  if (typeof meta.sourceVideoUrl === 'string' && meta.sourceVideoUrl.trim()) inputs.push({ slots: ['source_video', 'video_ref'], asset: 'video' })
  return { inputs, firstFrameEmpty: firstFrameLeftEmpty(meta) }
}

const nodesByIdCache = new WeakMap<readonly ModeNode[], Map<string, ModeNode>>()
function nodesByIdOf(nodes: readonly ModeNode[]): Map<string, ModeNode> {
  const cached = nodesByIdCache.get(nodes)
  if (cached) return cached
  const next = new Map(nodes.map((candidate) => [candidate.id, candidate]))
  nodesByIdCache.set(nodes, next)
  return next
}

export function resolveCanvasMode(archetype: ModelArchetype, node: ModeNode, graph: InputGraph) {
  const { inputs, firstFrameEmpty } = collectModeInputs(node, graph)
  const options = { firstFrameEmpty }
  const resolution = modeForInputs(archetype, inputs, readModePreference(archetype, node.meta), options)
  return { resolution, inputs, options }
}
