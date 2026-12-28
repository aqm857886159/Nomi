import React from 'react'
import { create } from 'zustand'
import { declareStoreLifetime } from '../../project/storeLifetime'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { shouldMountGenerationComposer } from './generationComposerVisibility'

/**
 * 「把光标放进这张卡的提示词框」的一次请求（空节点「试试」配方的最后一步）。
 *
 * 用一份小状态而不是 DOM 事件：配方跑完时生成框往往还没挂上（选中后生成框是延后挂载的，见 BaseGenerationNode
 * 的 composerMounted），事件会落空；状态留着，等那张卡的编辑器挂好时自己来取、取完清掉。
 * 消费者：NodeGenerationComposer（生成类卡的提示词）、TextDocumentNode（文本卡正文）。
 */
type ToolbarFocus = 'refine' | 'shot-cuts'
type NodePromptFocusState = { request: { nodeId: string; seq: number; at: NodePromptFocusAt; writing?: TextWriteFocus; toolbar?: ToolbarFocus } | null }
/** 只在主动发起写入时随请求交给正文。按下以后接手了，编辑器就不再跟随这次写入。 */
export type TextWriteFocus = {
  signal: AbortSignal
  fromInstruction: boolean
  previousRun: string | undefined
}
/** 光标放哪：全文末尾，还是编辑器里现在的位置（改写选中以后，就是新字后面）。 */
export type NodePromptFocusAt = 'end' | 'caret'

export const useNodePromptFocusStore = create<NodePromptFocusState>(() => ({ request: null }))

/**
 * 寿命（切项目要不要清它）：`request` 是 project——它里面是**某张卡的节点 id**，切到别的项目后那个 id 指向的是上一个项目的卡，
 * 留着只会在新项目里落空（或误聚焦同 id 的卡）；一次请求本来就该在编辑器挂好时被取走，没取走的不该跨项目留。
 * 切项目 / 关项目时清回 null。（`seq` 是模块内计数器，不是 store 字段。）
 */
declareStoreLifetime({
  store: 'useNodePromptFocusStore',
  fields: { request: 'project' },
  releaseProject: () => useNodePromptFocusStore.setState({ request: null }),
})

let seq = 0

export function requestNodePromptFocus(nodeId: string, at: NodePromptFocusAt = 'end', writing?: TextWriteFocus): void {
  seq += 1
  useNodePromptFocusStore.setState({ request: { nodeId, seq, at, writing } })
}

// 与提示词一样，选中后浮条才会挂载。只发一次请求，既不写入节点也不写进撤销记录。
export function requestNodeToolbarFocus(nodeId: string, toolbar: ToolbarFocus): void {
  seq += 1
  useNodePromptFocusStore.setState({ request: { nodeId, seq, at: 'end', toolbar } })
}

export function clearNodePromptFocus(nodeId: string): void {
  if (useNodePromptFocusStore.getState().request?.nodeId === nodeId) {
    useNodePromptFocusStore.setState({ request: null })
  }
}

export function useClearHiddenNodePromptFocus(nodeId: string, composerWanted: boolean, readOnly: boolean): void {
  const pending = useNodePromptFocusStore(state => state.request?.nodeId === nodeId ? state.request : null)
  React.useEffect(() => {
    if (!pending) return undefined
    // React Flow 的选中投影可能晚一拍。挂载意愿变化只触发复查，取消以画布当前状态为准。
    const checkEligibility = () => {
      const { selectedNodeIds, nodes } = useGenerationCanvasStore.getState()
      const node = !readOnly && selectedNodeIds.length === 1 && selectedNodeIds[0] === nodeId
        ? nodes.find(candidate => candidate.id === nodeId)
        : undefined
      if (!node || (!pending.toolbar && !shouldMountGenerationComposer(node))) clearNodePromptFocus(nodeId)
    }
    checkEligibility()
    return useGenerationCanvasStore.subscribe(checkEligibility)
  }, [composerWanted, nodeId, pending, readOnly])
}

/**
 * 这张卡的编辑器就绪（`focus` 非空）且有指向它的请求 → 调一次 `focus` 并清掉请求。
 * `focus` 返回 false = 暂时还没法聚焦，请求留着下次再试。返回值表示这张卡还有没接完的请求。
 */
export function useNodePromptFocusRequest(nodeId: string, focus: ((at: NodePromptFocusAt, writing?: TextWriteFocus) => boolean) | null, toolbar?: ToolbarFocus): boolean {
  const pending = useNodePromptFocusStore((state) => (state.request?.nodeId === nodeId && state.request.toolbar === toolbar ? state.request.seq : null))
  React.useLayoutEffect(() => {
    if (pending === null || !focus) return
    const { request } = useNodePromptFocusStore.getState()
    if (request?.seq === pending && focus(request.at, request.writing)) {
      if (useNodePromptFocusStore.getState().request === request) useNodePromptFocusStore.setState({ request: null })
    }
  }, [focus, pending])
  return pending !== null
}
