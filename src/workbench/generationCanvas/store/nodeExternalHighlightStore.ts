import React from 'react'
import { create } from 'zustand'
import { declareStoreLifetime } from '../../project/storeLifetime'

// 画布外面正指着哪个节点（2026-10-23 D2 指向元素「悬停两边同时亮」）。
//
// 写的人：聊天里的指向元素（`src/workbench/ai/pointer/`），悬停 / 聚焦时认领、离开 / 失焦 / 卸载时只放掉自己认领的那一条。
// 画布卡片也能反向点亮对话中的附件。附件读最后一条认领，画布只投影来自外部的认领。
// 定位那一下的「闪一下」不住这里：它是对焦的结果，仍由画布对焦那条路（FOCUS_GENERATION_NODE_EVENT）自己管时长。
// 住这里的只有「完成时各亮一下」（SpendCardQ1 板 card.done）：付费卡交出去的那几镜在卡关掉那一刻一起闪一下，
// 不挪视口、不选中——它说的是「这几张开始生成了」，不是「去这里」。时长和对焦那一下同一个数（EXTERNAL_FLASH_MS）。
//
// 为什么是一摞认领、不是一个槽：同一个节点可能被几个指向元素指着（卡上一个、收据里一个），谁先到谁后到、谁先走谁后走都有可能。
// 只有一个槽的时候，后到者一走就把先到者还亮着的清掉（2026-10-24 独立验收 V-d2-pointer 探针 E3）。
// 现在每个指向元素最多一条认领，亮谁看最后到的那一条，它走了就退回前一条——任何一个走，都只拿掉它自己的。
// 刻意独立于画布主 store：这是高频瞬态（鼠标划过一排指向元素），绝不进节点数据、不进撤销、不落盘。

type HoverClaim = Readonly<{
  /** 谁认领的（指向元素实例的 id）。 */
  owner: string
  nodeId: string
  source: 'canvas' | 'external'
}>

/** 闪一下多久（对焦那一下与「完成时各亮一下」同一个数）。 */
export const EXTERNAL_FLASH_MS = 1_400

type NodeExternalHighlightState = {
  /** 此刻被悬停 / 聚焦的指向元素指着的节点：认领里最后到的那一条；没有 = null。 */
  hoverNodeId: string | null
  /** 认领（先到的在前）。每个指向元素最多一条；亮谁看最后一条。 */
  claims: readonly HoverClaim[]
  /** 认领（同一个指向元素再认领就换成新的一条，排到最后）。 */
  claimHover: (nodeId: string, owner: string, source?: HoverClaim['source']) => void
  /** 只拿掉 `owner` 自己的那一条；没有就什么都不做。别人的认领原样留着，正亮着的节点不变。 */
  releaseHover: (owner: string) => void
  /** 此刻一起闪着的那几个节点（「完成时各亮一下」）；没有 = 空。 */
  flashNodeIds: readonly string[]
  /** 让这几个节点一起闪一下（EXTERNAL_FLASH_MS 后自己灭；再来一批就换成新的一批、重新计时）。 */
  flashNodes: (nodeIds: readonly string[]) => void
}

let flashTimer: ReturnType<typeof setTimeout> | null = null
function stopFlashTimer(): void {
  if (flashTimer !== null) clearTimeout(flashTimer)
  flashTimer = null
}
const NO_FLASH: readonly string[] = Object.freeze([])

function settled(claims: readonly HoverClaim[]): Pick<NodeExternalHighlightState, 'claims' | 'hoverNodeId'> {
  return { claims, hoverNodeId: claims.length ? claims[claims.length - 1]!.nodeId : null }
}

// 画布指向附件时，只点亮附件。把悬停再投回源卡会换掉受控节点，React Flow 在重新测量前拿不到起线把手。
export function selectExternalHoverNodeId(state: NodeExternalHighlightState): string | null {
  for (let i = state.claims.length - 1; i >= 0; i--) {
    const claim = state.claims[i]!
    if (claim.source === 'external') return claim.nodeId
  }
  return null
}

export const useNodeExternalHighlightStore = create<NodeExternalHighlightState>((set) => ({
  hoverNodeId: null,
  claims: [],
  claimHover: (nodeId, owner, source = 'external') => set((state) => {
    const last = state.claims[state.claims.length - 1]
    if (last?.owner === owner && last.nodeId === nodeId && last.source === source) return state
    return settled([...state.claims.filter((claim) => claim.owner !== owner), { owner, nodeId, source }])
  }),
  releaseHover: (owner) => set((state) => (
    state.claims.some((claim) => claim.owner === owner) ? settled(state.claims.filter((claim) => claim.owner !== owner)) : state
  )),
  flashNodeIds: NO_FLASH,
  flashNodes: (nodeIds) => {
    stopFlashTimer()
    const ids = nodeIds.length ? Object.freeze([...new Set(nodeIds)]) : NO_FLASH
    set({ flashNodeIds: ids })
    if (ids.length === 0) return
    flashTimer = setTimeout(() => {
      flashTimer = null
      set((state) => (state.flashNodeIds === ids ? { flashNodeIds: NO_FLASH } : state))
    }, EXTERNAL_FLASH_MS)
  },
}))

/** 寿命：节点 id 是项目内标识，换项目即清。 @internal 只给测试用 */
export const nodeExternalHighlightStoreLifetime = declareStoreLifetime({
  store: 'useNodeExternalHighlightStore',
  fields: { hoverNodeId: 'project', claims: 'project', flashNodeIds: 'project' },
  releaseProject: () => {
    stopFlashTimer()
    useNodeExternalHighlightStore.setState({ hoverNodeId: null, claims: [], flashNodeIds: NO_FLASH })
  },
})

/** 悬停 / 聚焦时把画布上那个节点点亮；离开、失焦、卸载只清自己点亮的那一下（同一节点被两个指向元素指着时不互相清）。 */
export function useHoverLink(nodeId: string, enabled: boolean): { hot: boolean; on: () => void; off: () => void } {
  const owner = React.useId()
  const [hot, setHot] = React.useState(false)
  const on = React.useCallback(() => {
    setHot(true)
    if (enabled) useNodeExternalHighlightStore.getState().claimHover(nodeId, owner)
  }, [enabled, nodeId, owner])
  const off = React.useCallback(() => {
    setHot(false)
    useNodeExternalHighlightStore.getState().releaseHover(owner)
  }, [owner])
  React.useEffect(() => () => useNodeExternalHighlightStore.getState().releaseHover(owner), [owner])
  return { hot, on, off }
}
