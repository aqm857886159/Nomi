// 画布剪贴板(harness S5-b-0:从 canvasHistory.ts 迁出)。
// 评审 P1 在案:canvasHistory 将随翻正删除,但它混装着剪贴板——P1 纪律"旧的有价值
// → 先把价值迁走再删"。本模块只管 copy/cut/paste 的数据面,语义逐字等价。
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createEdgeId } from '../model/graphOps'
import { CLIPBOARD_OFFSET, createNodeId } from './canvasIds'
import i18n from '../../../i18n'

export type GenerationCanvasClipboard = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  keepInputSources?: boolean
}

export type ClipboardPastePayload = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  selectedNodeIds: string[]
}

let clipboard: GenerationCanvasClipboard | null = null

const NATIVE_COPY_TYPE = 'application/x-nomi-canvas-nodes'
let latestCopyId = ''

// Only an opaque reference crosses the OS boundary. Node data, prompts and local asset paths stay in this renderer.
// 画布和时间轴共用这一种记号：谁后复制，系统剪贴板里就是谁的，另一边对不上号、不会贴出旧东西。
export function markNativeCopy(data: Pick<DataTransfer, 'setData'>): string {
  const id = crypto.randomUUID()
  data.setData(NATIVE_COPY_TYPE, id)
  return id
}

export function ownsNativePaste(data: Pick<DataTransfer, 'getData'> | null, copyId: string): boolean {
  return Boolean(copyId && data?.getData(NATIVE_COPY_TYPE) === copyId)
}

export function markNativeCanvasCopy(data: Pick<DataTransfer, 'setData'>): void {
  latestCopyId = markNativeCopy(data)
}

export function ownsNativeCanvasPaste(data: Pick<DataTransfer, 'getData'> | null): boolean {
  return Boolean(clipboard) && ownsNativePaste(data, latestCopyId)
}

export function hasClipboardContent(): boolean {
  return clipboard !== null
}

export function setClipboard(payload: GenerationCanvasClipboard | null): void {
  clipboard = payload
}

export function getClipboard(): GenerationCanvasClipboard | null {
  return clipboard
}

export function clearClipboard(): void {
  clipboard = null
}

export function buildSelectedClipboard(
  state: { selectedNodeIds: string[]; nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] },
  action: 'copy' | 'drag' = 'copy',
): GenerationCanvasClipboard | null {
  const selected = new Set(state.selectedNodeIds)
  if (!selected.size) return null
  const nodes = state.nodes.filter((node) => selected.has(node.id))
  if (!nodes.length) return null
  // 单卡拖出副本时保留原上游。多选、组和跨项目的剪贴板只带选区内部的线。
  const keepInputSources = action === 'drag' && nodes.length === 1
  return {
    nodes,
    keepInputSources,
    edges: state.edges.filter((edge) => selected.has(edge.target) && (keepInputSources || selected.has(edge.source))),
  }
}

export function cloneClipboardPayload(payload: GenerationCanvasClipboard): ClipboardPastePayload {
  const idMap = new Map<string, string>()
  const nodes = payload.nodes.map((node) => {
    const nextId = createNodeId()
    idMap.set(node.id, nextId)
    return {
      ...node,
      id: nextId,
      title: node.title ? i18n.t('generationCommon.whiteboard.copyName', { name: node.title }) : node.title,
      position: {
        x: node.position.x + CLIPBOARD_OFFSET,
        y: node.position.y + CLIPBOARD_OFFSET,
      },
    }
  })
  // 用复制批次中的序号分配身份。原 order 只管参考槽次序，老数据可能缺失或重复。
  const edges = payload.edges.flatMap((edge, order) => {
    const source = idMap.get(edge.source) ?? (payload.keepInputSources ? edge.source : undefined)
    const target = idMap.get(edge.target)
    if (!source || !target) return []
    const copy = { ...edge, id: createEdgeId(source, target, order), source, target }
    if (source === edge.source) delete copy.viaGroupId
    return [copy]
  })
  return {
    nodes,
    edges,
    selectedNodeIds: nodes.map((node) => node.id),
  }
}

