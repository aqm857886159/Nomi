// 「改一块」开着哪几张卡、每一版上框到哪、写到哪。只在这次打开项目期间有效，不进存盘：
// 真正发出去的那一份由 `freezeRegionEdit` 冻住、记在运行记录上，这里丢了也不会让已经付过钱的结果对不上。
import React from 'react'
import { create } from 'zustand'
import { declareStoreLifetime } from '../../project/storeLifetime'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resultIdentity } from '../model/nodeResultLifecycle'
import type { BoxedArea } from '../../../../electron/shared/agentCapabilities/areaEdit'
import type { PixelSize, RegionRect } from './regionEdit'
import { boxFromRegion, regionEditSourceOf } from './regionEdit'
import { regionEditRunOf } from './regionEditRuns'
import { regionEditView, type RegionEditView } from './regionEditView'

/** 一版图上的草稿：换到另一版就是另一份，退回去还在。`meta` 为空 = 还没动过模型和参数，用现算的默认。 */
export type RegionEditDraft = Readonly<{ rect: RegionRect | null; text: string; meta: Record<string, unknown> | null }>

type RegionEditSession = {
  /** 开着的卡 → 从哪一刻起的运行结局算「这回的」（他又动了框或字，上一回的失败提示就收起）。 */
  open: Record<string, number>
  drafts: Record<string, RegionEditDraft>
  /** 正看着改之前那一版的卡。 */
  peekNodeId: string | null
  /** 原图真实像素（画布上挂的是小图，不能拿来画圈）：按图的地址记。 */
  sizes: Record<string, PixelSize>
}

const CLOSED: RegionEditSession = { open: {}, drafts: {}, peekNodeId: null, sizes: {} }
export const EMPTY_REGION_DRAFT: RegionEditDraft = { rect: null, text: '', meta: null }

export const useRegionEditSession = create<RegionEditSession>(() => CLOSED)
export const regionEditSessionLifetime = declareStoreLifetime({
  store: 'useRegionEditSession',
  fields: { open: 'project', drafts: 'project', peekNodeId: 'project', sizes: 'project' },
  releaseProject: () => useRegionEditSession.setState(CLOSED),
})

/** 草稿跟着「这张卡的这一版」走。 */
export function regionDraftKey(node: Pick<GenerationCanvasNode, 'id' | 'result'>): string {
  return `${node.id}\u0000${node.result ? resultIdentity(node.result) : ''}`
}

export const regionDraftOf = (node: Pick<GenerationCanvasNode, 'id' | 'result'>): RegionEditDraft =>
  useRegionEditSession.getState().drafts[regionDraftKey(node)] ?? EMPTY_REGION_DRAFT

export const isRegionEditOpen = (nodeId: string): boolean => nodeId in useRegionEditSession.getState().open
export const useRegionEditOpen = (nodeId: string): boolean => useRegionEditSession((state) => nodeId in state.open)

export function openRegionEdit(nodeId: string): void {
  useRegionEditSession.setState((state) => ({ open: { ...state.open, [nodeId]: Date.now() } }))
}

/** 只是离开：框和那句话都留着，再点开还在。 */
export function closeRegionEdit(nodeId: string): void {
  useRegionEditSession.setState((state) => {
    if (!(nodeId in state.open)) return state
    const { [nodeId]: _closed, ...open } = state.open
    return { open, peekNodeId: state.peekNodeId === nodeId ? null : state.peekNodeId }
  })
}

export function updateRegionDraft(node: Pick<GenerationCanvasNode, 'id' | 'result'>, patch: Partial<RegionEditDraft>): void {
  const key = regionDraftKey(node)
  useRegionEditSession.setState((state) => ({
    drafts: { ...state.drafts, [key]: { ...(state.drafts[key] ?? EMPTY_REGION_DRAFT), ...patch } },
    ...(node.id in state.open ? { open: { ...state.open, [node.id]: Date.now() } } : {}),
  }))
}

export function peekRegionBefore(nodeId: string | null): void {
  if (useRegionEditSession.getState().peekNodeId !== nodeId) useRegionEditSession.setState({ peekNodeId: nodeId })
}

export function noteRegionSourceSize(url: string, size: PixelSize): void {
  const known = useRegionEditSession.getState().sizes[url]
  if (known?.width === size.width && known.height === size.height) return
  useRegionEditSession.setState((state) => ({ sizes: { ...state.sizes, [url]: size } }))
}

export type RegionEditSessionView = Readonly<{ draft: RegionEditDraft; view: RegionEditView; size: PixelSize | null }>

/** 这张卡的「改一块」开着就给出此刻该画什么；小条、图上的框、写字框都读这一份。没开、或这张卡此刻不是图 → null。 */
export function useRegionEditOf(node: GenerationCanvasNode, enabled = true): RegionEditSessionView | null {
  const since = useRegionEditSession((state) => (enabled ? state.open[node.id] : undefined))
  const draft = useRegionEditSession((state) => state.drafts[regionDraftKey(node)]) ?? EMPTY_REGION_DRAFT
  const source = since === undefined ? null : regionEditSourceOf(node)
  const size = useRegionEditSession((state) => (source ? state.sizes[source.url] : undefined)) ?? null
  if (since === undefined || !source) return null
  return { draft, view: regionEditView(node, since, draft), size }
}

/** 开着「改一块」、已经框好的那几张：读画布的人（助手）照这个知道圈在哪、写的什么。 */
export function boxedAreas(nodes: readonly GenerationCanvasNode[]): ReadonlyMap<string, BoxedArea> {
  const { open, drafts } = useRegionEditSession.getState()
  return new Map(nodes.flatMap((node) => {
    const draft = node.id in open && regionEditSourceOf(node) ? drafts[regionDraftKey(node)] : undefined
    return draft?.rect ? [[node.id, { box: boxFromRegion(draft.rect), change: draft.text }] as const] : []
  }))
}

/** 量到的原图大小；圈图只按这个画，没量到就还不能发。 */
export function useMeasuredRegionSource(node: Pick<GenerationCanvasNode, 'result'> | null): PixelSize | null {
  return useRegionEditSession((state) => (node?.result?.url ? state.sizes[node.result.url] : undefined)) ?? null
}

/** 这张图多大：挂过原图就用量到的，没挂过先用卡上记的（只够判「太大 / 太小」，发出去之前一定量过）。 */
export function useRegionSourceSize(node: Pick<GenerationCanvasNode, 'kind' | 'result' | 'meta'> | null): PixelSize | null {
  const measured = useMeasuredRegionSource(node)
  const { imageWidth, imageHeight } = (node?.meta ?? {}) as { imageWidth?: unknown; imageHeight?: unknown }
  return React.useMemo(() => measured
    ?? (typeof imageWidth === 'number' && typeof imageHeight === 'number' && imageWidth > 0 && imageHeight > 0 ? { width: imageWidth, height: imageHeight } : null),
  [imageHeight, imageWidth, measured])
}

/** 改一块在路上、而且他正开着它：等待由图上那个框和小条自己说，不再盖整张图的等待层。 */
export function useRegionEditOwnsProgress(node: GenerationCanvasNode): boolean {
  return useRegionEditOpen(node.id) && regionEditRunOf(node)?.phase === 'active'
}
