import React from 'react'
import { create } from 'zustand'
import { declareStoreLifetime } from '../project/storeLifetime'
import { useWorkbenchStore } from '../workbenchStore'
import type { WorkbenchDocument } from '../workbenchTypes'

type CreationEditorFocusRequest = Readonly<{
  documentId: string
  seq: number
}>

type CreationEditorFocusState = {
  request: CreationEditorFocusRequest | null
}

/**
 * 创作者从左栏「文稿」抽屉（空白稿纸 / 文稿卡 / 标题栏「+」）或编辑器标题下拉主动打开一篇文稿时，
 * 请求创作页编辑器在可见且就绪后立刻把光标落进正文；普通项目加载与后台写入不发此请求，绝不抢焦点。
 */
export const useCreationEditorFocusStore = create<CreationEditorFocusState>(() => ({ request: null }))

declareStoreLifetime({
  store: 'useCreationEditorFocusStore',
  fields: { request: 'project' },
  releaseProject: () => useCreationEditorFocusStore.setState({ request: null }),
})

let focusSeq = 0

export function requestCreationEditorFocus(documentId: string): void {
  if (!documentId.trim()) return
  focusSeq += 1
  useCreationEditorFocusStore.setState({ request: { documentId, seq: focusSeq } })
}

export function createAndOpenCreationDocument(): WorkbenchDocument {
  const store = useWorkbenchStore.getState()
  const doc = store.addWorkbenchDocument()
  store.setActiveStoryboardId(null)
  store.setWorkspaceMode('creation')
  requestCreationEditorFocus(doc.id)
  return doc
}

export function useCreationEditorFocusRequest(
  documentId: string,
  eligible: boolean,
  focus: () => boolean,
): void {
  const pendingSeq = useCreationEditorFocusStore((state) => (
    state.request?.documentId === documentId ? state.request.seq : null
  ))
  React.useEffect(() => {
    if (pendingSeq === null || !eligible) return
    const current = useCreationEditorFocusStore.getState().request
    if (!current || current.seq !== pendingSeq) return
    const focusedNow = focus()
    const clearIfUnchanged = () => {
      if (useCreationEditorFocusStore.getState().request?.seq === pendingSeq) {
        useCreationEditorFocusStore.setState({ request: null })
      }
    }
    if (typeof requestAnimationFrame !== 'function') {
      if (focusedNow) clearIfUnchanged()
      return
    }
    // 抽屉收起动画那一帧可能伴随触发按钮卸载；下一帧再保底聚焦一次，确保光标稳稳落在正文里。
    const frameId = requestAnimationFrame(() => {
      if (useCreationEditorFocusStore.getState().request?.seq !== pendingSeq) return
      focus()
      clearIfUnchanged()
    })
    return () => cancelAnimationFrame(frameId)
  }, [eligible, focus, pendingSeq])
}

/** @internal 仅单测复位内存态。 */
export function resetCreationEditorFocusForTests(): void {
  useCreationEditorFocusStore.setState({ request: null })
}
