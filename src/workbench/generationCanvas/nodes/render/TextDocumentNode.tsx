/**
 * TextDocumentNode — `text`-kind 节点的可编辑 body（C5）。
 *
 * - **拖动 vs 编辑**：顶部「文本」栏才是拖拽手柄（非 contenteditable，pointerdown 冒泡触发拖动）；
 *   正文是 ProseMirror，已被 handlePointerDown 白名单放行 → 点正文 = 编辑、不误拖。
 * - **键盘**：正文 stopPropagation keydown/keyup，否则打字触发画布全局快捷键（Backspace 删节点）。
 * - **持久化**：实时写 store（persist:false），失焦 commit。
 * - **格式条（P2）**：编辑（聚焦）时浮在节点上方，不占节点高度、不依赖选区；按钮与创作区共用
 *   useRichTextActions + RichTextActionButton（一份定义三个壳）。外壳走节点浮条的共享外壳 FloatingToolbarShell
 *   （反向缩放恒定屏幕尺寸、夹在可见画布里），编辑期间顶替节点浮条（锁 / 复制），和白板编辑条同一个做法。
 *   2026-10-23 之前它是自己写的 absolute 条：跟着画布缩放（300% 时图标放大三倍），节点贴近顶边时整条被顶栏盖住。
 *
 * 复用唯一真相源 useNomiRichTextEditor。本组件只渲染 body，节点选中/拖动/缩放由 BaseGenerationNode 提供。
 */
import { useGenerationNodeActivity } from '../../components/canvasProductionScope'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconGripVertical } from '@tabler/icons-react'
import { getGenerationNodeIcon } from '../renderRegistry'
import { EditorContent, type JSONContent } from '@tiptap/react'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode, TiptapDocJson } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useCanvasNodeActions } from '../../reactFlow/generationFlowNodeContext'
import { useNomiRichTextEditor, useEditorValue, type NomiEditorOwner } from '../../../common/useNomiRichTextEditor'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../nodeScrollRegionClassName'
import { useRichTextActions } from '../../../common/richTextActions'
import { RichTextActionButton } from '../../../common/RichTextActionButton'
import { FloatingToolbarShell } from '../NodeFloatingToolbar'
import { useNodeStageHost } from '../nodeStageHostContext'
import { NodeEmptyState } from './NodeEmptyState'
import { isDocEmpty } from './emptyCardLabel'
import { toast } from '../../../../ui/toast'
import { requestTaskCancel } from '../../runner/localTaskControl'
import { taskCancelRoute } from '../../model/taskCancelRoute'
import { presetBlockHint, runTextPreset, useTextPresetBlocks } from '../textProcessRun'
import { TEXT_PROCESS_PRESET_LABEL_KEY, countSplitItems, type TextProcessPresetId } from '../../runner/textProcessPresets'
import { bodyBeforeReplaced, docToPlainText, pendingWriting, textDocumentDigest } from '../../runner/textGenerationDocument'
import { NomiLoadingMark, TooltipProvider } from '../../../../design'
import { useNodePromptFocusRequest, type NodePromptFocusAt, type TextWriteFocus } from '../nodePromptFocus'
import type { TextSpan } from '../../../common/richTextContent'
import { resolveNodeVisualSize } from '../nodeSizing'
import { ArrivingText, KeptWriting } from './TextWriting'
import { TEXT_BODY_CLASS_NAME } from './textBodyClassName'

const EMPTY_DOC: JSONContent = { type: 'doc', content: [] }

/** 节点格式条上的钮。高亮、待办、表格在节点里看得见、能接着写，但没有钮：窄节点放不下，多哪几颗另外定。 */
const NODE_FORMAT_ACTION_IDS = ['bold', 'italic', 'strike', 'code', 'h1', 'h2', 'h3', 'blockquote', 'horizontal-rule', 'bullet-list', 'ordered-list', 'link', 'undo', 'redo']

/** 空文本节点的「试试」：只放它真能做好的三件（写剧本去创作页，不放这里）。 */
const EMPTY_TRY_PRESETS = ['expand', 'describe', 'split'] as const satisfies readonly TextProcessPresetId[]
/** 正文长到这个字数，底部提示「在节点里滚动」。 */
const LONG_TEXT_CHARACTERS = 600
type Props = {
  node: GenerationCanvasNode
  /** 正文进出编辑（聚焦）时告诉外壳：编辑期间格式条顶替节点浮条。传稳定引用（setState）。 */
  onEditingChange?: (editing: boolean) => void
}

function TextDocumentNodeImpl({ node, onEditingChange }: Props): JSX.Element {
  const { t } = useTranslation()
  const host = useNodeStageHost()
  const isListDetail = host === 'list-detail'
  const { writeNodeBody, commitPersistedChange } = useCanvasNodeActions()

  const handleChange = React.useCallback<NomiEditorOwner<JSONContent>['write']>(
    (json, _previous, mapping) => {
      writeNodeBody(node.id, json as unknown as TiptapDocJson, { persist: false, mapping })
    },
    [node.id, writeNodeBody],
  )

  // 选中的那段（字和位置）放进 meta，「改写」起跑时按它定落处。选一下不是改内容：不存盘、不进日志、不占撤销。
  const handleSelectionChange = React.useCallback(
    (selection: TextSpan | null) => {
      const store = useGenerationCanvasStore.getState()
      const current = store.nodes.find((candidate) => candidate.id === node.id)
      if (!selection && !current?.meta?.textGenSelection) return
      store.updateNode(node.id, { meta: { ...(current?.meta || {}), textGenSelection: selection } }, { persist: false, emit: false, history: false })
    },
    [node.id],
  )

  const pressed = React.useRef<(TextWriteFocus & { at: NodePromptFocusAt }) | null>(null)
  // 正文的 owner：画布 store 里这个节点此刻的 contentJson（不是这次渲染拿到的 node 副本）。
  const bodyOwner = React.useMemo<NomiEditorOwner<JSONContent>>(() => ({
    id: node.id,
    subscribe: useGenerationCanvasStore.subscribe,
    getSnapshot: () => (useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)?.contentJson ?? EMPTY_DOC) as JSONContent,
    wholeWrites: {
      followEnd: () => {
        const intent = pressed.current
        if (intent?.at !== 'end' || intent.signal.aborted) return false
        const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
        const run = current?.runs?.[0]
        return Boolean(run?.textDocumentDigest && run.id !== intent.previousRun && run.textDocumentDigest === textDocumentDigest(current?.contentJson))
      },
    },
    replaced: () => {
      const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
      return current && bodyBeforeReplaced(current) as JSONContent | undefined
    },
    write: handleChange,
  }), [node.id, handleChange])

  const { editor } = useNomiRichTextEditor({
    owner: bodyOwner,
    placeholder: '',
    onSelectionChange: handleSelectionChange,
  })

  // 编辑（聚焦）时才显示格式条。按钮的按下 / 禁用态由 useRichTextActions 自己订阅。
  const isFocused = useEditorValue(editor, (current) => Boolean(current?.isFocused))
  React.useEffect(() => {
    onEditingChange?.(isFocused)
  }, [isFocused, onEditingChange])
  React.useEffect(() => () => onEditingChange?.(false), [onEditingChange])
  const actions = useRichTextActions(editor, NODE_FORMAT_ACTION_IDS)

  // 配方 / 节点提示词聚焦请求要把光标放进正文（nodes/nodePromptFocus）。
  // 没有编辑器 = 正文里有这一版不认识的格式（useNomiTiptapEditor）：只给看，不给写；键盘给那段字。
  const unread = !editor
  const unreadRef = React.useRef<HTMLParagraphElement>(null)
  // 没写成时错误卡铺满正文（NodeErrorReport）。盖住的字看不见，就不许再改：键盘收到外面这一层，按键到这儿为止，不删字也不删卡。
  const scrollRegionRef = React.useRef<HTMLElement>(null)
  const covered = node.status === 'error' && Boolean(node.error)
  const takeKeyboard = React.useCallback((at: NodePromptFocusAt, writing?: TextWriteFocus) => {
    if (editor?.isDestroyed) return false
    // 重试排队时可能已经换卡。只有键盘仍收在遮挡层，才要在撤开时还给正文。
    if (writing?.signal.aborted && document.activeElement !== scrollRegionRef.current) return true
    // 点了「重试」、错误卡还没撤：先收在外面这一层，请求留着，撤了再进正文。
    if (covered) {
      scrollRegionRef.current?.focus({ preventScroll: true })
      return false
    }
    pressed.current = writing ? { ...writing, at } : null
    if (writing?.fromInstruction) return true
    if (editor) {
      if (at === 'end' && !writing?.signal.aborted) editor.commands.setTextSelection(editor.state.doc.content.size)
      editor.view.focus()
    } else unreadRef.current?.focus()
    return true
  }, [covered, editor])
  const waitingForFocus = useNodePromptFocusRequest(node.id, takeKeyboard)
  // 快捷键发起时，写着的那段时间键盘归要求框。正文落地时只接键盘，选区已在写入那一笔里定好。
  const runId = node.runs?.[0]?.id
  React.useLayoutEffect(() => {
    const intent = pressed.current
    if (!intent?.fromInstruction || intent.signal.aborted || node.status !== 'success' || !runId || runId === intent.previousRun) return
    pressed.current = null
    if (editor && !editor.isDestroyed) editor.view.focus()
    else unreadRef.current?.focus()
  }, [editor, node.status, runId])
  React.useEffect(() => {
    if (covered && isFocused) scrollRegionRef.current?.focus({ preventScroll: true })
  }, [covered, isFocused])

  const showPlaceholder = !unread && isDocEmpty(node.contentJson)
  const presetBlocks = useTextPresetBlocks(node.id)
  const { busy: running, queued } = useGenerationNodeActivity(node)
  const runningLabel = queued ? t('generationCommon.observability.progress.queued') : t('generationCommon.textProcess.running')
  const splitCount = node.meta?.textGenPreset === 'split' && !running ? countSplitItems(node.contentJson) : null
  const bodyText = React.useMemo(() => (showPlaceholder ? '' : docToPlainText(node.contentJson)), [node.contentJson, showPlaceholder])
  const writing = pendingWriting(node)
  // 改写选中的一段：写完才换，写的时候不给看（那段和新字隔着整篇正文，摆在末尾会让人以为是续写）。
  const arriving = running && writing && typeof writing.into === 'string' ? writing : null
  const kept = !running && writing?.text.trim() ? writing : null
  // 底部只说一件事：正在写（可停止）> 写了没换上 > 有不认识的格式 > 拆成几条 > 正文很长。都没有就不占位置。
  const footer = running ? 'running' : kept ? 'kept' : unread ? 'unread' : splitCount !== null ? 'split' : bodyText.length >= LONG_TEXT_CHARACTERS ? 'long' : null

  return (
    // 外层 flex-col + overflow 可见：画布宿主下格式条 absolute 浮在节点上方（不占高度），
    // 列表大详情宿主下格式小工具直接内聚在卡片顶栏右侧，绝不撑出卡片外额外浮层。
    <div className="relative flex h-full w-full flex-col">
      {/* 画布宿主浮动格式条：编辑时浮在节点上方（不占节点高度），走节点浮条的共享外壳。 */}
      {!isListDetail && editor && isFocused ? (
        <FloatingToolbarShell ariaLabel={t('generationCommon.textDocument.formattingAria')} nodeId={null}>
          <TooltipProvider delayDuration={250} disableHoverableContent>
            {actions.map((action) => (
              <RichTextActionButton key={action.id} action={action} side="top" className="size-8 [&>svg]:size-4" />
            ))}
          </TooltipProvider>
        </FloatingToolbarShell>
      ) : null}

      <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-nomi bg-nomi-paper shadow-nomi-md ring-1 ring-inset ring-nomi-line">
        {/* 顶栏：画布宿主是拖拽手柄；列表大详情聚焦时右侧安静呈现内聚排版工具条。 */}
        <header
          className={cn(
            'shrink-0 flex items-center gap-1 px-2.5',
            isListDetail ? 'min-h-8 py-0.5' : 'h-7 px-2 cursor-grab',
            'border-b border-nomi-line-soft text-nomi-ink-40 select-none',
          )}
          aria-label={t('generationCommon.textDocument.dragAria')}
        >
          {!isListDetail ? <IconGripVertical size={13} stroke={1.8} aria-hidden="true" /> : null}
          <span className="shrink-0 text-micro font-medium tracking-[0.04em]">{t('generationCommon.textDocument.label')}</span>
          <span className="flex-1" />
          {isListDetail && editor && isFocused ? (
            <div
              className="flex flex-wrap items-center justify-end gap-0.5"
              role="toolbar"
              aria-label={t('generationCommon.textDocument.formattingAria')}
              data-text-inline-header-toolbar="true"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <TooltipProvider delayDuration={250} disableHoverableContent>
                {actions.map((action) => (
                  <RichTextActionButton key={action.id} action={action} side="top" className="size-6 [&>svg]:size-3.5" />
                ))}
              </TooltipProvider>
            </div>
          ) : null}
        </header>

        {/* 正文：ProseMirror 编辑区。stopPropagation 挡画布快捷键；select-text/touch-auto 覆盖
            外层 article 的 select-none/touch-none；[&_.ProseMirror]:outline-none 去掉 contenteditable
            的系统 focus 描边（否则 macOS 强调色会画出黄/橙框）。 */}
        <section
          ref={scrollRegionRef}
          // 移除 tabIndex 就会丢掉键盘。等正文接稳，再撤外层的落点。
          tabIndex={covered || waitingForFocus ? -1 : undefined}
          className={cn(
            NODE_SCROLL_REGION_CLASS_NAME,
            'relative flex-1 min-h-0 overflow-auto cursor-text select-text touch-auto outline-none',
            TEXT_BODY_CLASS_NAME,
            '[&_.ProseMirror]:p-3',
          )}
          onKeyDown={(event) => event.stopPropagation()}
          onKeyUp={(event) => event.stopPropagation()}
          onBlur={() => commitPersistedChange()}
        >
          {showPlaceholder && !isFocused && !arriving?.text ? (
            // 2026-10-08 拍板 ③：空文本卡用「试试」替换那句说明。外层不接指针（点空白处照样落进正文去写），只有列表项能点。
            <div className="pointer-events-none absolute inset-0">
              <NodeEmptyState
                height={resolveNodeVisualSize(node).height}
                icon={React.createElement(getGenerationNodeIcon('text'), { size: 18, stroke: 1.5 })}
                title={t('canvas.nodeKinds.text')}
                description={t('generationCommon.nodeTry.status.text')}
                action={(
                  <div className="pointer-events-auto flex min-w-0 max-w-full flex-nowrap items-center justify-center gap-0.5 overflow-hidden whitespace-nowrap" data-text-empty-try data-node-try="text" role="group" aria-label={t('generationCommon.nodeTry.label')}>
                    {EMPTY_TRY_PRESETS.map((id, index) => (
                      <React.Fragment key={id}>
                        {index > 0 ? <span aria-hidden="true" className="text-caption text-nomi-ink-30">·</span> : null}
                        <button
                          type="button"
                          data-preset={id}
                          disabled={Boolean(presetBlocks[id])}
                          title={presetBlocks[id] ? presetBlockHint(presetBlocks[id]!) : undefined}
                          className="inline-flex h-6 items-center whitespace-nowrap rounded-nomi-sm px-1.5 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05 disabled:cursor-not-allowed disabled:text-nomi-ink-30"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation()
                            runTextPreset(node.id, id, (message) => toast(message, 'info', `text-process:${node.id}`))
                          }}
                        >
                          {t(TEXT_PROCESS_PRESET_LABEL_KEY[id])}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              />
            </div>
          ) : null}
          {unread
            // 能接住键盘（tabIndex）：点了正文、选了字，按键就归正文，退格不会落到画布上把整张卡删掉。
            ? <p ref={unreadRef} data-text-body-unread tabIndex={-1} className="m-0 box-border min-h-full whitespace-pre-wrap break-words p-3 text-body-sm leading-5 text-nomi-ink-80 outline-none">{bodyText}</p>
            : <EditorContent editor={editor} />}
          {arriving ? (
            <ArrivingText
              text={arriving.text}
              body={editor}
              bodyEmpty={showPlaceholder}
              // 和点正文下面一样：光标到他自己的字末尾。不滚动，眼前还是他点的那几个字。
              onPress={() => { if (editor) editor.commands.focus('end', { scrollIntoView: false }); else unreadRef.current?.focus({ preventScroll: true }) }}
              scrollRegionRef={scrollRegionRef}
            />
          ) : null}
        </section>
        {footer ? (
          <footer
            data-text-node-footer={footer}
            // 不带 nodrag，画布拖节点会把按下整个截走，下面「停止」不接键盘那句轮不到跑。
            className="nodrag generation-canvas-react-flow__no-pan grid min-h-9 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 border-t border-nomi-line-soft py-1 pl-3.5 pr-2 text-caption text-nomi-ink-40"
            onPointerDown={(event) => event.stopPropagation()}
          >
            {footer === 'running' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <NomiLoadingMark size={12} label={runningLabel} />
                  {runningLabel}
                </span>
                {/* 停止只在这次运行声明了停的路时出现（文本运行从排队起就有，开始保存时收回），和画布遮罩、任务中心读同一个 taskCancelRoute。 */}
                {taskCancelRoute(node) ? <button
                  type="button"
                  className="inline-flex h-6 items-center rounded-nomi-sm px-1.5 text-caption text-nomi-ink-80 hover:bg-nomi-ink-05"
                  // 停下以后这颗钮就没了：不接键盘，键盘留在正文里。
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => { event.stopPropagation(); requestTaskCancel(node, (message) => { if (message) toast(message, 'warning') }) }}
                >
                  {t('generationCommon.textProcess.stop')}
                </button> : null}
              </>
            ) : footer === 'kept' && kept ? (
              <KeptWriting writing={kept} />
            ) : footer === 'unread'
              ? <span>{t('generationCommon.textDocument.unread')}</span>
              : footer === 'split'
              ? <span>{t('generationCommon.textProcess.splitCount', { count: splitCount ?? 0 })}</span>
              : <span>{t('generationCommon.textProcess.longText', { count: bodyText.length })}</span>}
          </footer>
        ) : null}
      </div>
    </div>
  )
}

const TextDocumentNode = React.memo(TextDocumentNodeImpl, (prev, next) => prev.node === next.node)
TextDocumentNode.displayName = 'TextDocumentNode'
export default TextDocumentNode
