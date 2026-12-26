import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { SelectionFormats } from './WritingTools'
import { WorkbenchButton } from '../../design/actions'
import { NomiLogoMark } from '../../design/identity'
import { TEXT_ACTION_INTENT_PROPS } from '../api/textActionIntent'
import { cn } from '../../utils/cn'
import { canRunSelectionAction, runSelectionAction, selectionActionsIn, type SelectionAction, type SelectionActionPorts } from './selectionActions'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'

type SelectionGeneratePopoverProps = {
  editor: Editor | null
  selectedText: string
  selectionVersion: number
  /** 常驻 Agent 发布的分镜启动器；不在创作面时为空，「拆成镜头」灰。 */
  launchStoryboard: ((selectedText: string) => void) | null
  onCreated?: () => void
  /** 点「AI 编辑」。不给 = 不显示这一颗。 */
  onAiEdit?: () => void
  /** AI 编辑进行中：浮条让位给输入框。 */
  hidden?: boolean
}

type SelectionPopoverPosition = {
  left: number
  top: number
  placement: 'top' | 'bottom' | 'dock'
}

const POPOVER_OFFSET = 10

// 只走到选区两端所属的顶层正文块。长稿不扫描整篇，表格、列表和换行段落当作完整块避开。
function contentBlock(editor: Editor, pos: number): Element | null {
  const view = editor.view
  let node: Node | null = view.domAtPos(pos).node
  while (node && node.parentNode !== view.dom) node = node.parentNode
  return node instanceof Element ? node : null
}

// 从选区向一侧试放，遇到挡路的块就越过它。整条已越过正文视口时停止，不量屏外余稿。
function nearestClearTop(
  block: Element | null, anchor: number, limit: number, height: number, side: 'top' | 'bottom',
): number | null {
  if (!block) return null
  const up = side === 'top'
  const bounds = block.getBoundingClientRect()
  // 多行选区的端点可能在段落中间，不能把同段的其他行当作空白。
  let edge = up ? anchor - POPOVER_OFFSET : anchor + POPOVER_OFFSET
  if (up && edge > bounds.top) edge = bounds.top - POPOVER_OFFSET
  if (!up && edge < bounds.bottom) edge = bounds.bottom + POPOVER_OFFSET
  let cursor = block
  while (up ? edge - height >= limit : edge + height <= limit) {
    const next: Element | null = up ? cursor.previousElementSibling : cursor.nextElementSibling
    const top = up ? edge - height : edge
    if (!next) return top
    const rect = next.getBoundingClientRect()
    if (up ? rect.bottom <= top : rect.top >= top + height) return top
    edge = up ? rect.top - POPOVER_OFFSET : rect.bottom + POPOVER_OFFSET
    cursor = next
  }
  return null
}

function resolveSelectionPosition(editor: Editor, root: HTMLElement | null, popover: HTMLElement | null): SelectionPopoverPosition | null {
  const width = popover?.offsetWidth || 320
  const height = popover?.offsetHeight || 40
  if (!root) return null
  const { from, to, empty } = editor.state.selection
  if (empty || from === to) return null
  const start = editor.view.coordsAtPos(from)
  const end = editor.view.coordsAtPos(to)
  const rootRect = root.getBoundingClientRect()
  const selectionLeft = Math.min(start.left, end.left)
  const selectionRight = Math.max(start.right, end.right)
  const selectionTop = Math.min(start.top, end.top)
  const selectionBottom = Math.max(start.bottom, end.bottom)
  const scroll = root.querySelector('.workbench-editor__scroll')
  if (!scroll) return null
  const viewport = scroll.getBoundingClientRect()
  if (selectionBottom <= viewport.top || selectionTop >= viewport.bottom) return null
  // 折行时两个光标端点不代表选中文字的左右边界。仅量屏内选区，跨屏时用正文列中心。
  let center = (selectionLeft + selectionRight) / 2
  if (start.bottom <= end.top) {
    center = rootRect.left + rootRect.width / 2
    if (selectionTop >= viewport.top && selectionBottom <= viewport.bottom) {
      const first = editor.view.domAtPos(from)
      const last = editor.view.domAtPos(to)
      const range = editor.view.dom.ownerDocument.createRange()
      range.setStart(first.node, first.offset)
      range.setEnd(last.node, last.offset)
      const bounds = range.getBoundingClientRect?.()
      if (bounds?.width) center = bounds.left + bounds.width / 2
    }
  }
  const preferredLeft = center - rootRect.left - width / 2
  const left = Math.max(12, Math.min(preferredLeft, Math.max(12, rootRect.width - width - 12)))
  const above = nearestClearTop(contentBlock(editor, from), selectionTop, viewport.top + 8, height, 'top')
  // 释放底行后可用的是编辑器底边。比较浮条靠近选区一侧的距离，同距仍优先上方。
  const below = nearestClearTop(contentBlock(editor, to), selectionBottom, rootRect.bottom - 8, height, 'bottom')
  if (above !== null && (below === null || selectionTop - above - height <= below - selectionBottom)) {
    return { left, top: above - rootRect.top, placement: 'top' }
  }
  if (below !== null) return { left, top: below - rootRect.top, placement: 'bottom' }
  return { left: 0, top: 0, placement: 'dock' }
}

export default function SelectionGeneratePopover({
  editor,
  selectedText,
  selectionVersion,
  launchStoryboard,
  onCreated,
  onAiEdit,
  hidden = false,
}: SelectionGeneratePopoverProps): JSX.Element | null {
  const { t } = useTranslation()
  const normalizedText = selectedText.trim()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = React.useState<SelectionPopoverPosition | null>(null)
  const addGenerationNode = useGenerationCanvasStore((state) => state.addNode)
  const setWorkspaceMode = useWorkbenchStore((state) => state.setWorkspaceMode)

  const composing = React.useRef(false)
  const dragging = React.useRef(false)
  const dockHeight = React.useRef(0)
  const updatePosition = React.useCallback(() => {
    if (!editor || editor.isDestroyed || !normalizedText || dragging.current || composing.current || editor.view.composing || hidden) {
      setPosition(null)
      return
    }
    const root = (rootRef.current?.closest('.workbench-editor') ??
      editor.view.dom.closest('.workbench-editor')) as HTMLElement | null
    setPosition(resolveSelectionPosition(editor, root, rootRef.current))
  }, [editor, normalizedText, hidden])

  React.useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    const start = () => { dragging.current = true }
    const finish = () => {
      if (!dragging.current) return
      dragging.current = false
      updatePosition()
    }
    let frame = 0
    const suspend = () => {
      composing.current = true
      setPosition(null)
    }
    const resume = () => {
      composing.current = false
      frame = requestAnimationFrame(updatePosition)
    }
    dom.addEventListener('compositionstart', suspend)
    dom.addEventListener('compositionend', resume)
    dom.addEventListener('pointerdown', start)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      cancelAnimationFrame(frame)
      dom.removeEventListener('compositionstart', suspend)
      dom.removeEventListener('compositionend', resume)
      dom.removeEventListener('pointerdown', start)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [editor, updatePosition])

  React.useLayoutEffect(() => {
    updatePosition()
  }, [selectionVersion, updatePosition])

  // 只在新增或增高底行时补偿被挤掉的可见选区。手动滚动时不把人拉回来。
  React.useLayoutEffect(() => {
    const bar = rootRef.current
    const scroll = bar?.parentElement?.querySelector('.workbench-editor__scroll')
    const previous = dockHeight.current
    dockHeight.current = position?.placement === 'dock' && bar ? bar.offsetHeight : 0
    if (!scroll || !editor || dockHeight.current <= previous) return
    const { from, to } = editor.state.selection
    const start = editor.view.coordsAtPos(from)
    const end = editor.view.coordsAtPos(to)
    const viewport = scroll.getBoundingClientRect()
    const overflow = Math.min(end.bottom - viewport.bottom, start.top - viewport.top)
    if (overflow > 0) scroll.scrollTop += Math.ceil(overflow)
  }, [editor, position])

  const visible = Boolean(position) && !hidden && Boolean(normalizedText)
  React.useLayoutEffect(() => {
    const popover = rootRef.current
    if (!visible || !popover) return
    updatePosition()
    const observer = new ResizeObserver(updatePosition)
    observer.observe(popover)
    if (popover.parentElement) observer.observe(popover.parentElement)
    return () => observer.disconnect()
  }, [visible, updatePosition])

  React.useEffect(() => {
    if (!editor || !normalizedText) return
    const root = (rootRef.current?.closest('.workbench-editor') ??
      editor.view.dom.closest('.workbench-editor')) as HTMLElement | null
    const scrollRoot = root?.querySelector('.workbench-editor__scroll')
    let frame = 0
    const schedule = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(updatePosition)
    }
    scrollRoot?.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      scrollRoot?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [editor, normalizedText, updatePosition])

  if (hidden || !normalizedText || !editor || !position) return null

  const ports: SelectionActionPorts = { addGenerationNode, setWorkspaceMode, launchStoryboard }
  const actionButton = (action: SelectionAction) => (
    <WorkbenchButton
      key={action.id}
      size="sm"
      className="workbench-selection-popover__tool h-[30px] gap-1 px-1.5"
      data-selection-action={action.id}
      aria-label={t(action.labelKey)}
      title={action.target.kind === 'agent-storyboard' ? t('creationAi.selection.storyboardTitle') : t(action.labelKey)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (runSelectionAction(action.target, normalizedText, ports)) onCreated?.()
      }}
      disabled={!canRunSelectionAction(action.target, ports)}
    >
      <action.Icon aria-hidden="true" />
      {t(action.labelKey)}
    </WorkbenchButton>
  )

  return (
    <div
      ref={rootRef}
      className={cn(
        'workbench-selection-popover',
        position.placement === 'dock' ? 'order-last justify-self-center my-1' : 'absolute',
        'z-20 inline-flex items-center',
        'w-max max-w-[calc(100%-24px)] min-h-[40px] flex-wrap gap-1 p-1',
        'border border-workbench-border rounded-nomi-lg',
        'bg-workbench-overlay shadow-workbench-pop',
        'backdrop-blur-[18px] backdrop-saturate-[1.06]',
        'origin-[50%_100%]',
      )}
      role="toolbar"
      aria-label={t('creationAi.selection.toolbar')}
      data-placement={position.placement}
      style={position.placement === 'dock' ? undefined : { left: position.left, top: position.top }}
    >
      <SelectionFormats editor={editor} />
      <div aria-hidden className="workbench-selection-popover__divider self-stretch w-px mx-[2px] my-[3px] bg-workbench-border-soft" />
      <div
        className={cn('workbench-selection-popover__ai-group', 'inline-flex items-center gap-[3px] flex-wrap')}
        data-selection-cluster="beside-ai-edit"
      >
        {onAiEdit ? (
          <button
            type="button"
            className={cn(
              'workbench-selection-popover__tool workbench-selection-popover__tool--ai',
              'h-[30px] inline-flex items-center justify-center gap-1 px-2',
              'border border-workbench-border-soft rounded-workbench-control',
              'bg-transparent text-body-sm font-medium text-workbench-ink',
              'cursor-pointer whitespace-nowrap',
              'hover:border-nomi-ink-30 hover:bg-workbench-hover',
            )}
            {...TEXT_ACTION_INTENT_PROPS}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAiEdit}
          >
            <NomiLogoMark size={16} />
            {t('creationAi.rewrite.button')}
          </button>
        ) : null}
        {selectionActionsIn('beside-ai-edit').map(actionButton)}
      </div>
      <div
        className={cn(
          'workbench-selection-popover__divider',
          'self-stretch w-px mx-[2px] my-[3px] bg-workbench-border-soft',
        )}
      />
      <div
        className={cn('workbench-selection-popover__generate-group', 'inline-flex items-center gap-[3px] flex-wrap')}
        aria-label={t('creationAi.selection.generate')}
        data-selection-cluster="generate"
      >
        {selectionActionsIn('generate').map(actionButton)}
      </div>
    </div>
  )
}
