import React, { type JSX } from 'react'
import { workspacePanelFrame, workspacePanelHeader } from '../WorkspacePanelFrame'
import { CreationDocumentSwitcher } from './CreationDocumentSwitcher'
import { useTranslation } from 'react-i18next'
import { EditorContent, type Editor, type JSONContent } from '@tiptap/react'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import SelectionGeneratePopover from './SelectionGeneratePopover'
import { AiRewriteBar } from './aiRewrite/AiRewriteBar'
import { toast } from '../../ui/toast'
import { useAiRewrite } from './aiRewrite/aiRewriteBinding'
import { WorkbenchButton } from '../../design/actions'
import { NOMI_DURATION_MS, readBrowserMotion } from '../../design/motion'
import { TIPTAP_PLACEHOLDER_CLASSES } from '../assets/tiptapPlaceholderClasses'
import { WritingExamples } from './WritingExamples'
import type { WritingExample } from './writingExamplesModel'
import { NomiOverflowRow, TooltipProvider, type NomiOverflowRowGroup, type NomiOverflowRowItem } from '../../design'
import { toMenuItem } from './editorToolbarMenuItem'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { docToPlainText, type TiptapDocShape } from '../../../electron/shared/canvas/textNodeBody'
import { normalizeWorkbenchContentJson } from '../../../electron/shared/document/documentContent'
import type { WorkbenchDocument } from '../workbenchTypes'
import { useTransientScrollingClass } from './useTransientScrollingClass'
import { useNomiRichTextEditor, useEditorValue, isEditorReady, type NomiEditorOwner } from '../common/useNomiRichTextEditor'
import { useRichTextActions, type RichTextAction } from '../common/richTextActions'
import { RichTextActionButton } from '../common/RichTextActionButton'
import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import {
  assertDocumentWritePreconditions,
  captureDocumentAnchor,
  resolveDocumentWriteRange,
  type DocumentTextReader,
} from './documentWriteTarget'
import { documentSessionState, overrideDocumentSessionPort, type DocumentSessionPort } from '../project/documentSessionPort'
import { useCreationEditorFocusRequest } from './creationEditorFocus'
import { sameDocumentContent } from './sameDocumentContent'

// 工具栏分组：格式按语义分 4 簇（文字 / 标题段落 / 列表 / 插入）靠左，历史（撤销/重做）推到右端。
// 之前用一个 flex-1 spacer 把 9 个按钮全挤到左侧、右边 ~570px 浪费 —— 这里按语义两端锚定。
// 5 簇封顶（§1.5 硬规则），每个簇都是往已有语义里补成员，不新增平铺簇。
// 窄时（2026-11-07 窄窗拍板 WindowNarrow / creation.toolbar-overflow）：格式簇放不下的按钮从右往左收进「⋯」，
// 只按「量出来放不下」收，不按窗口宽写断点；撤销 / 重做不在可收的那一排里，永远钉在右端。
/** 离开一篇时留下的撤销记录，回来接着用（怎么认、什么时候放掉见 NomiEditorOwner.leftUndo）。 */
const leftUndo = new WeakMap<object, EditorState>()

const TOOLBAR_LEFT_GROUPS: readonly (readonly string[])[] = [
  ['bold', 'italic', 'strike', 'highlight'],
  ['h1', 'h2', 'h3', 'blockquote'],
  ['bullet-list', 'ordered-list', 'task-list'],
  ['link'],
]
const TOOLBAR_MENU_ONLY = ['code', 'horizontal-rule', 'table'] as const
const TOOLBAR_RIGHT_GROUP: readonly string[] = ['undo', 'redo']
const TOOLBAR_BUTTON_CLASS = 'workbench-editor-toolbar__button h-[30px] w-[30px] text-workbench-muted hover:bg-workbench-hover hover:text-workbench-ink [&>svg]:size-4 [&>svg]:stroke-2'

function ToolbarDivider(): JSX.Element {
  return <div className="w-px h-[18px] bg-workbench-border mx-1 shrink-0" aria-hidden="true" />
}

function toOverflowItem(action: RichTextAction): NomiOverflowRowItem {
  return {
    id: action.id,
    node: <RichTextActionButton action={action} className={TOOLBAR_BUTTON_CLASS} />,
    menuItem: toMenuItem(action),
  }
}

function WorkbenchEditorToolbar({ editor, storyboardPlannerLauncher, storyboardButton }: {
  storyboardButton: React.Ref<HTMLButtonElement>
  editor: Editor | null
  storyboardPlannerLauncher: ((text: string) => void) | null
}): JSX.Element {
  const { t } = useTranslation()
  const hasText = useEditorValue(editor, (current) => Boolean(current?.getText().trim()))
  const actions = useRichTextActions(editor)
  const byId = new Map(actions.map((action) => [action.id, action]))
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((a): a is RichTextAction => Boolean(a))
  const leftGroups: NomiOverflowRowGroup[] = TOOLBAR_LEFT_GROUPS
    .map((ids) => ({ id: ids[0] ?? '', items: pick(ids).map(toOverflowItem) }))
    .filter((group) => group.items.length > 0)
  const rightGroup = pick(TOOLBAR_RIGHT_GROUP)
  return (
    <div
      className={cn(
        'workbench-editor-toolbar',
        'flex min-w-0 items-center gap-1',
        workspacePanelHeader,
      )}
      aria-label={t('creationAi.editor.toolbarAria')}
    >
      {/* 创作内容树住左栏「文稿」抽屉；这一行最左是「当前文稿名 ▾」，换文稿不必开抽屉（10-08 外壳重设计）。 */}
      <CreationDocumentSwitcher />
      {editor ? <ToolbarDivider /> : null}
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <NomiOverflowRow
          groups={leftGroups}
          overflowItems={pick(TOOLBAR_MENU_ONLY).map(toMenuItem)}
          overflowLabel={t('creationAi.editor.moreTools')}
          overflowButtonClassName={TOOLBAR_BUTTON_CLASS}
        />
        {rightGroup.map((action) => (
          <RichTextActionButton key={action.id} action={action} className={TOOLBAR_BUTTON_CLASS} />
        ))}
        <WorkbenchButton
          size="sm"
          variant="accent"
          className="shrink-0"
          ref={storyboardButton}
          data-document-storyboard
          disabled={!storyboardPlannerLauncher || !hasText}
          onClick={() => { if (editor) storyboardPlannerLauncher?.(editor.getText().trim()) }}
        >
          {t('creationAi.editor.splitDocument')}
        </WorkbenchButton>
      </TooltipProvider>
    </div>
  )
}

type DocumentsState = Pick<ReturnType<typeof useWorkbenchStore.getState>, 'workbenchDocuments' | 'activeDocumentId'>

/** 当前激活文档（多文档：编辑器跟随 activeDocumentId，换篇就换一个实例）。 */
function activeDocumentOf(state: DocumentsState): WorkbenchDocument {
  return state.workbenchDocuments.find((d) => d.id === state.activeDocumentId) ?? state.workbenchDocuments[0]
}

const documentOf = (id: string): WorkbenchDocument | undefined =>
  useWorkbenchStore.getState().workbenchDocuments.find((item) => item.id === id)

/** 一篇文稿正文的 owner：按文稿号读、按文稿号写，不管此刻激活的是哪篇。这篇已经删掉就不写，删了的不会被写回来。 */
function documentBodyOwner(id: string): NomiEditorOwner<JSONContent> {
  // store 里的正文写进去时已经规整过，直接用那个对象；这篇删掉以后停在最后那一版。
  let last: JSONContent = { type: 'doc', content: [] }
  return {
    id,
    leftUndo,
    subscribe: useWorkbenchStore.subscribe,
    getSnapshot: () => (last = (documentOf(id)?.contentJson as JSONContent | undefined) ?? last),
    write: (contentJson) => {
      const current = documentOf(id)
      // Tiptap can emit an initialization update even when its JSON is
      // unchanged. Opening a draft must not mutate its source revision or mark
      // every attached storyboard as needing synchronization.
      if (!current || sameDocumentContent(normalizeWorkbenchContentJson(current.contentJson), contentJson)) return
      useWorkbenchStore.getState().setWorkbenchDocument({ ...current, contentJson, updatedAt: Date.now() })
    },
  }
}

/**
 * 仅当文档为空或只含唯一一个空段落时才视为「空白文稿」——任何非文本块级结构
 * （如 `<hr>` 分隔线、空 3×3 `<table>`、空 `<pre>` 代码块、列表、引用、多空段）都已占版面，
 * 不能依赖 Tiptap `editor.isEmpty`（其对无字表格/代码块仍返回 `true`）。
 */
function isBlankCreationDoc(editor: Editor | null): boolean {
  if (!editor) return false
  const { doc } = editor.state
  return (
    doc.childCount === 0 ||
    (doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' && doc.firstChild.content.size === 0)
  )
}

function isScrollbarHit(host: HTMLDivElement, clientX: number, clientY: number): boolean {
  const hostRect = host.getBoundingClientRect()
  const contentLeft = hostRect.left + host.clientLeft
  const contentTop = hostRect.top + host.clientTop
  return (
    (host.clientWidth > 0 && (clientX < contentLeft || clientX >= contentLeft + host.clientWidth)) ||
    (host.clientHeight > 0 && (clientY < contentTop || clientY >= contentTop + host.clientHeight))
  )
}

export default function WorkbenchEditor(): JSX.Element {
  const { t } = useTranslation()
  const storyboardPlannerLauncher = useWorkbenchStore((state) => state.storyboardPlannerLauncher)
  const [selectionState, setSelectionState] = React.useState({ text: '', version: 0 })
  const scrollRef = useTransientScrollingClass<HTMLDivElement>('workbench-scrollbar-visible')
  const documentId = useWorkbenchStore((state) => activeDocumentOf(state).id)

  const handleSelectionChange = React.useCallback(
    (selection: { text: string } | null) => {
      const text = selection?.text ?? ''
      setSelectionState((current) => {
        if (!current.text && !text) return current
        return { text, version: current.version + 1 }
      })
    },
    [],
  )

  const clearSelectionText = React.useCallback(() => {
    setSelectionState((current) => ({ text: '', version: current.version + 1 }))
  }, [])

  const editorOwner = React.useMemo(() => documentBodyOwner(documentId), [documentId])

  const { editor, tools } = useNomiRichTextEditor({
    owner: editorOwner,
    placeholder: t('creationAi.editor.placeholder'),
    onSelectionChange: handleSelectionChange,
    aiRewrite: true,
    sanitizePaste: true,
    persistentSelection: true,
  })
  const isDocumentEmpty = useEditorValue(editor, isBlankCreationDoc)
  const pointerGestureOriginRef = React.useRef<'inside' | 'scrollbar' | 'gutter' | null>(null)

  const focusEditorFromGutter = React.useCallback(
    (pos?: number) => {
      if (!editor || editor.isDestroyed) return
      if (typeof pos === 'number') {
        editor.commands.setTextSelection(pos)
      } else {
        editor.commands.focus('end')
      }
      editor.view.focus()
      if (document.activeElement !== editor.view.dom && editor.view.dom instanceof HTMLElement) {
        editor.view.dom.focus({ preventScroll: true })
      }
    },
    [editor],
  )

  const creationEditorVisible = useWorkbenchStore((state) => state.workspaceMode === 'creation' && state.activeStoryboardId === null)
  const focusEditorForDrawer = React.useCallback(() => {
    if (!isEditorReady(editor) || typeof document === 'undefined') return false
    // 同篇重选只交还键盘，保留当前光标和选区。点正文外的空白处才去文末。
    editor.view.focus()
    return document.activeElement === editor.view.dom
  }, [editor])
  useCreationEditorFocusRequest(documentId, Boolean(creationEditorVisible && isEditorReady(editor)), focusEditorForDrawer)

  const handleScrollAreaMouseDownCapture = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      if (event.target instanceof Element && event.target.closest('.ProseMirror, .tiptap')) {
        pointerGestureOriginRef.current = 'inside'
        return
      }
      if (isScrollbarHit(event.currentTarget, event.clientX, event.clientY)) {
        pointerGestureOriginRef.current = 'scrollbar'
        return
      }
      pointerGestureOriginRef.current = 'gutter'
    },
    [],
  )

  const handleScrollAreaMouseDown = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!editor || editor.isDestroyed || event.button !== 0) return
      if (event.target instanceof Element && event.target.closest('.ProseMirror, .tiptap')) return
      if (isScrollbarHit(event.currentTarget, event.clientX, event.clientY)) return
      event.preventDefault()
      const domRect = editor.view.dom.getBoundingClientRect()
      if (domRect.width > 0 && domRect.height > 0) {
        const clampedLeft = Math.min(Math.max(event.clientX, domRect.left + 1), domRect.right - 1)
        const hit = editor.view.posAtCoords({ left: clampedLeft, top: event.clientY })
        if (hit) {
          focusEditorFromGutter(hit.pos)
          return
        }
      }
      focusEditorFromGutter()
    },
    [editor, focusEditorFromGutter],
  )

  const handleScrollAreaClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const origin = pointerGestureOriginRef.current
      pointerGestureOriginRef.current = null
      if (!editor || editor.isDestroyed || event.button !== 0) return
      if (origin === 'inside' || origin === 'scrollbar') return
      if (event.target instanceof Element && event.target.closest('.ProseMirror, .tiptap')) return
      if (isScrollbarHit(event.currentTarget, event.clientX, event.clientY)) return
      if (!editor.state.selection.empty || window.getSelection()?.isCollapsed === false) return
      if (document.activeElement === editor.view.dom) return
      focusEditorFromGutter()
    },
    [editor, focusEditorFromGutter],
  )

  const rewrite = useAiRewrite(editor, documentId, { onDiscarded: () => toast(t('creationAi.rewrite.documentSwitched'), 'info') })

  const storyboardButton = React.useRef<HTMLButtonElement>(null)
  const [composing, setComposing] = React.useState(false)
  const showExamples = isDocumentEmpty && !composing
  function tryExample(kind: WritingExample) {
    if (!isEditorReady(editor) || editor.view.composing || !isBlankCreationDoc(editor)) return
    if (activeDocumentOf(useWorkbenchStore.getState()).id !== documentId) return
    const text = kind === 'edit' ? t('creationAi.editor.examples.longLine') : t('creationAi.editor.examples.sampleText')
    const end = tools.applyAtRange(text, { from: 0, to: editor.state.doc.content.size })
    if (end === null) return
    const last = editor.state.doc.resolve(end)
    const select = kind === 'make' || kind === 'edit'
    editor.commands.setTextSelection(select ? { from: last.start(), to: last.end() } : end)
    editor.view.focus()
    if (kind === 'edit') rewrite.controller?.open()
    if (kind === 'split' && !readBrowserMotion('media-query')?.matches) {
      storyboardButton.current?.animate?.(
        [{ boxShadow: '0 0 0 3px var(--nomi-ink-30)' }, { boxShadow: 'none' }],
        NOMI_DURATION_MS.morph,
      )
    }
  }

  // 编辑器挂载时用**增强版**覆盖项目会话层的文稿端口（多了光标/选区锚与选区读），卸载时退回基线。
  // 基线本身随项目在（documentSessionPort），这里不是「有没有文稿能力」的开关。
  React.useEffect(() => {
    if (!isEditorReady(editor)) return
    const documentReader = (): DocumentTextReader => ({
      contentSize: editor.state.doc.content.size,
      textBetween: (from, to, blockSeparator) => editor.state.doc.textBetween(from, to, blockSeparator),
    })
    // 写完立刻读 state 要拿到 store 里刚落的那一份（onUpdate 同步写 store）。
    const liveDocument = () => {
      const current = documentOf(documentId)
      if (!current) throw new SurfacePortWireError('surface_port_stale')
      return current
    }
    // 编辑器生来就带一个位置，那不是创作者的光标：得到过焦点才算。换一篇就是换一个编辑器，自然重新算。
    // 抽屉请求可能在此 effect 订阅之前就已把键盘交给新编辑器。
    let cursorPlaced = editor.isFocused
    const trackCursor = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.getMeta('focus') || transaction.getMeta('preventUpdate')) cursorPlaced = editor.isFocused
    }
    editor.on('transaction', trackCursor)
    // 写成没写成，只由写进稿子那一步说了算。滚到眼前等结果交出去以后、下一帧单独做，出什么错都改不了结果。
    let frame = 0
    const showNextFrame = (end: number) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        // 他正在这篇里写，画面不动。
        if (editor.view.hasFocus()) return
        const { node } = editor.view.domAtPos(end)
        ;(node instanceof Element ? node : node.parentElement)?.scrollIntoView?.({ block: 'nearest' })
      })
    }
    const enhanced: DocumentSessionPort = {
      readFullText: tools.readFullText,
      readSelectionText: tools.readSelectionText,
      // revision / contentHash 与基线同源（store 里的文档），只有锚是编辑器独有的。
      readState: () => documentSessionState(liveDocument(),
        cursorPlaced ? captureDocumentAnchor(documentReader(), editor.state.selection) : undefined),
      applyDocumentWrite: (input) => {
        if (input.target.kind !== 'document' || input.target.documentId !== documentId) {
          throw new SurfacePortWireError('surface_port_stale')
        }
        assertDocumentWritePreconditions(input.preconditions.document, enhanced.readState())
        // whole-document 锚（画布/分镜页发来的）：append 落文末、replace 换整篇；insert 没有位置。
        const size = documentReader().contentSize
        const range = input.target.anchor.kind === 'whole-document'
          ? input.operation === 'append' ? { from: size, to: size }
            : input.operation === 'replace' ? { from: 0, to: size }
              : (() => { throw new SurfacePortWireError('document_position_unavailable') })()
          : resolveDocumentWriteRange(documentReader(), input.target.anchor, input.operation)
        const end = tools.applyAtRange(input.content, range)
        const { revision, contentHash } = documentSessionState(liveDocument())
        if (end !== null) showNextFrame(end)
        return Object.freeze({ applied: true as const, revision, contentHash })
      },
    }
    const restore = overrideDocumentSessionPort(enhanced)
    return () => { editor.off('transaction', trackCursor); cancelAnimationFrame(frame); restore() }
  }, [documentId, editor, tools])

  return (
    <section
      className={cn(
        'workbench-editor',
        'relative w-full h-full min-w-0 min-h-0',
        // 列模板必须写：不写就是隐式 auto 列，宽度被工具条一整排按钮的 min-content 撑开，
        // 主区一窄正文和工具条一起被裁（2026-11-07 窄窗拍板 F1 / creation.editor-grid）。
        'grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]',
        workspacePanelFrame,
      )}
      aria-label={t('creationAi.editor.documentAria')}
      data-creation-editor="true"
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <WorkbenchEditorToolbar storyboardButton={storyboardButton} editor={editor} storyboardPlannerLauncher={storyboardPlannerLauncher} />
      <SelectionGeneratePopover
        editor={editor}
        selectedText={selectionState.text}
        selectionVersion={selectionState.version}
        launchStoryboard={storyboardPlannerLauncher}
        onCreated={clearSelectionText}
        onAiEdit={rewrite.controller ? () => { rewrite.controller?.open() } : undefined}
        hidden={rewrite.session !== null}
      />
      <AiRewriteBar editor={editor} rewrite={rewrite} />
      <div
        ref={scrollRef}
        className={cn(
          'workbench-editor__scroll',
          showExamples && TIPTAP_PLACEHOLDER_CLASSES,
          'relative min-w-0 min-h-0 overflow-auto cursor-text',
        )}
        onMouseDownCapture={handleScrollAreaMouseDownCapture}
        onMouseDown={handleScrollAreaMouseDown}
        onClick={handleScrollAreaClick}
      >
        {editor ? <EditorContent
          editor={editor}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
        /> : (
          <div data-document-unread>
            <div className="workbench-editor__content cursor-default select-text whitespace-pre-wrap break-words">
              <p className="select-none text-caption text-nomi-ink-60">{t('generationCommon.textDocument.unread')}</p>
              {docToPlainText(editorOwner.getSnapshot() as TiptapDocShape)}
            </div>
          </div>
        )}
        {showExamples ? <WritingExamples onChoose={tryExample} /> : null}
      </div>
    </section>
  )
}
