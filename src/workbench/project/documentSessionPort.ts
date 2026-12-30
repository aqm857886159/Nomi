// 文稿读写端口的 **owner**（2026-09-17，批次 2 · J 块）。
//
// 它在解决哪个真实摩擦：用户冷启动落在画布、创作页从未挂载，Agent「读一下文稿」却被告知
// `surface_port_stale`（目标陈旧）——目标不是陈旧，是这份能力此前只由创作页那个 TipTap 组件
// 的 useEffect 发布，组件没挂载就等于「能力不存在」。文稿正文本来就住在项目会话 store
// （`workbenchDocuments`），TipTap 只是它的一个视图。所以 owner 住在项目会话层（本目录）：
//
//   · **基线端口**：随项目会话永远在。从 store 派生正文（`documentPlainText` 和编辑器的取法逐字相同，
//     所以同一份文档两边算出的正文与 contentHash 相同）；支持 `full` 读、whole-document 的
//     `append` / `replace` 写。需要光标/选区的动作（`selection` 读、`insert`、定位锚）在基线态回
//     **语义正确**的 `document_position_unavailable`——「没有」不再说成「过期」，也不再说成泛泛的「做不了」
//     （NF-1001-0001：用户站在画布上说「这个」，模型去读文稿选区，用户只看到一句「这件事在当前页面做不了」就停了）。
//   · **增强覆盖**：创作页编辑器挂载时用带选区/锚点的版本 **覆盖**（`overrideDocumentSessionPort`），
//     卸载时退回基线。读方永远拿到一个端口，类型上写不出 `!tools`。
//
// revision 不再是组件私有计数器：它就是文档的 `updatedAt`（store 每次改正文都盖新戳），基线与
// 增强两边读到的是同一个数，一次发送在两种端口之间切换也对得上。
import type { JSONContent } from '@tiptap/core'
import type { DocumentAnchorRef, PreconditionSet, TargetRef } from '../../../electron/shared/capabilityTargeting'
import type { DocumentWriteMutation } from '../../../electron/shared/agentCapabilities/documentWrite'
import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import { documentContentHash, documentPlainText, writeDocumentContent } from '../../../electron/shared/document/documentContent'
import { editorDocumentContent, parseRichText } from '../common/richTextContent'
import { assertDocumentWritePreconditions } from '../creation/documentWriteTarget'
import type { WorkbenchDocument } from '../workbenchTypes'
import { useWorkbenchStore, type WorkspaceMode } from '../workbenchStore'

export type DocumentSessionState = Readonly<{ revision: number; contentHash: string; anchor: DocumentAnchorRef }>

export type DocumentSessionWriteInput = Readonly<DocumentWriteMutation & {
  target: TargetRef
  preconditions: PreconditionSet
}>

export type DocumentSessionWriteResult = Readonly<{ applied: true; revision: number; contentHash: string }>

/** 当前生效的文稿端口——基线（随项目会话）或增强（创作页编辑器挂载时覆盖）。永远非空。 */
export type DocumentSessionPort = Readonly<{
  readFullText: () => string
  /** 基线态没有选区：抛 `document_position_unavailable`，不是返回空串装作「没选」。 */
  readSelectionText: () => string
  readState: () => DocumentSessionState
  applyDocumentWrite: (input: DocumentSessionWriteInput) => DocumentSessionWriteResult
}>

const WHOLE_DOCUMENT_ANCHOR: DocumentAnchorRef = Object.freeze({ kind: 'whole-document' as const })

export function documentSessionState(document: WorkbenchDocument, anchor: DocumentAnchorRef = WHOLE_DOCUMENT_ANCHOR): DocumentSessionState {
  return Object.freeze({ revision: document.updatedAt, contentHash: documentContentHash(documentPlainText(document.contentJson)), anchor })
}

/** 选区 / 光标 / 定位锚只有创作页编辑器验得了；基线态（编辑器没挂）说不出「位置」。 */
function positionUnavailable(): never {
  throw new SurfacePortWireError('document_position_unavailable')
}

function activeDocument(): WorkbenchDocument {
  const state = useWorkbenchStore.getState()
  const document = state.workbenchDocuments.find((item) => item.id === state.activeDocumentId) ?? state.workbenchDocuments[0]
  if (!document) throw new SurfacePortWireError('surface_port_unavailable')
  return document
}

function assertDocumentTarget(target: TargetRef, documentId: string): Extract<TargetRef, { kind: 'document' }> {
  if (target.kind !== 'document' || target.documentId !== documentId) throw new SurfacePortWireError('surface_port_stale')
  return target
}

const baselineDocumentPort: DocumentSessionPort = Object.freeze({
  readFullText: () => documentPlainText(activeDocument().contentJson),
  readSelectionText: () => positionUnavailable(),
  readState: () => documentSessionState(activeDocument()),
  applyDocumentWrite: ({ operation, content, target, preconditions }) => {
    const document = activeDocument()
    const { anchor } = assertDocumentTarget(target, document.id)
    // 带位置的写入（光标/选区/文末哈希；插入必带位置，见 bindDocumentWrite）只有编辑器能验；这里只认整篇，直接改 store。
    if (operation === 'insert' || anchor.kind !== 'whole-document') positionUnavailable()
    assertDocumentWritePreconditions(preconditions.document, documentSessionState(document))
    // 只读稿没有增强端口。按目标稿的原文和编辑器同判，不能拿归一后的纯文字判断格式。
    if (!parseRichText(editorDocumentContent(document.contentJson as JSONContent))) throw new SurfacePortWireError('document_read_only')
    useWorkbenchStore.getState().setWorkbenchDocument({
      ...document, contentJson: writeDocumentContent(document.contentJson, { operation, content }), updatedAt: Date.now(),
    })
    const settled = documentSessionState(activeDocument())
    return Object.freeze({ applied: true as const, revision: settled.revision, contentHash: settled.contentHash })
  },
})

let overridePort: DocumentSessionPort | null = null

/** 读方唯一入口：增强覆盖在就是它，否则基线。从不返回空。 */
export function getDocumentSessionPort(): DocumentSessionPort {
  return overridePort ?? baselineDocumentPort
}

/**
 * 创作者站在 `page` 这一页时的文稿状态。只有人在创作页，光标和选区才算数：切走以后编辑器只是藏起来，
 * 还报得出上次的位置，往那里写等于改一段他看不见的字。应用内 Agent 和外部 Agent 都从这里取位置。
 */
export function documentStateOnPage(page: WorkspaceMode): DocumentSessionState {
  const state = getDocumentSessionPort().readState()
  return page === 'creation' ? state : Object.freeze({ ...state, anchor: WHOLE_DOCUMENT_ANCHOR })
}

/** 创作页编辑器挂载时覆盖；返回的函数在卸载时调用，只有仍是自己那份时才退回基线。 */
export function overrideDocumentSessionPort(port: DocumentSessionPort): () => void {
  overridePort = port
  return () => {
    if (overridePort === port) overridePort = null
  }
}

/** 外部请求只认创作者当前页面、当前文稿里的真实非空选区。 */
export function readCurrentDocumentSelection(documentId?: string): { text: string } {
  const { activeDocumentId, workspaceMode } = useWorkbenchStore.getState()
  if (!activeDocumentId || (documentId !== undefined && documentId !== activeDocumentId)) {
    positionUnavailable()
  }

  const { anchor } = documentStateOnPage(workspaceMode)
  if (anchor.kind !== 'range' || anchor.from >= anchor.to) positionUnavailable()

  const text = getDocumentSessionPort().readSelectionText()
  if (!text.length) positionUnavailable()
  return { text }
}

/**
 * 渲染层 surface port 的两个文稿 handler（`registerProjectCanvasReadSurface` 用）。
 * 只剩一个判据：lane/MCP 带来的 documentId 不是当前活动文档 = 真·陈旧（切过项目/切过文档）。
 */
export function readDocumentThroughSessionPort(input: { documentId: string; scope: 'full' | 'selection' }): { text: string } {
  if (useWorkbenchStore.getState().activeDocumentId !== input.documentId) throw new SurfacePortWireError('surface_port_stale')
  const port = getDocumentSessionPort()
  return { text: input.scope === 'full' ? port.readFullText() : port.readSelectionText() }
}

export function writeDocumentThroughSessionPort(input: DocumentSessionWriteInput & {
  documentId: string
  signal: AbortSignal
  assertCurrent: () => void
}): DocumentSessionWriteResult {
  if (useWorkbenchStore.getState().activeDocumentId !== input.documentId) throw new SurfacePortWireError('surface_port_stale')
  if (input.signal.aborted) throw new SurfacePortWireError('capability_cancelled')
  input.assertCurrent()
  return getDocumentSessionPort().applyDocumentWrite({
    operation: input.operation, content: input.content, target: input.target, preconditions: input.preconditions,
  })
}
