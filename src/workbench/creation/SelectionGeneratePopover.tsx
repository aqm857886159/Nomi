import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { IconPencil } from '@tabler/icons-react'
import { isEditorReady } from '../common/useNomiRichTextEditor'
import { SelectionFormats } from './WritingTools'
import { WorkbenchButton } from '../../design/actions'
import { TEXT_ACTION_INTENT_PROPS } from '../api/textActionIntent'
import { cn } from '../../utils/cn'
import { canRunSelectionAction, runSelectionAction, selectionActionsIn, type SelectionAction, type SelectionActionPorts } from './selectionActions'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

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
  room?: { previous: number; prior: number }
}

const POPOVER_OFFSET = 10
const actionButtonClass = 'workbench-selection-popover__tool h-[30px] gap-1 px-1.5'

// 只走到选区两端所属的顶层正文块。长稿不扫描整篇，表格、列表和换行段落当作完整块避开。
function contentBlock(editor: Editor, pos: number): Element | null {
  const view = editor.view
  let node: Node | null = view.domAtPos(pos).node
  while (node && node.parentNode !== view.dom) node = node.parentNode
  return node instanceof Element ? node : null
}

// translate 不占版面。滚动、浮窗拖动和字体加载后仍要按未让位时的坐标重新计算。
function naturalBlockRect(block: Element) {
  const rect = block.getBoundingClientRect()
  if (!block.closest('[data-selection-room]')) return rect
  const lift = Number.parseFloat(getComputedStyle(block).getPropertyValue('--writing-block-lift')) || 0
  return { top: rect.top + lift, bottom: rect.bottom + lift }
}

// 只借选区前两段已有的段间距，选区本身、文档和滚动位置都不动。
// 首行不在选区、嵌套块或空间不足，继续走正常避让。
function roomBeforeSelection(block: Element | null, top: number, height: number, viewportTop: number) {
  if (!block?.matches('p') || top < viewportTop + 8 || top + height > block.getBoundingClientRect().top) return
  if (!block.querySelector('.nomi-persistent-selection')) return
  const prev = block.previousElementSibling
  if (!prev?.matches('p')) return
  const rect = naturalBlockRect(prev)
  const previous = rect.bottom - top
  if (previous <= 0 || rect.top - previous < viewportTop) return
  const before = prev.previousElementSibling
  if (!before) return // 篇首留白是页边距，不是段间距。
  const priorRect = naturalBlockRect(before)
  const prior = Math.max(0, priorRect.bottom - (rect.top - previous))
  if (!prior) return { previous, prior }
  if (!before.matches('p, h1, h2, h3')) return
  const edge = before.previousElementSibling
  if (!edge) return
  const limit = Math.max(viewportTop, naturalBlockRect(edge).bottom)
  if (priorRect.top - prior >= limit) return { previous, prior }
}

// 从选区向一侧试放，遇到挡路的块就越过它。整条已越过正文视口时停止，不量屏外余稿。
function nearestClearTop(
  block: Element | null, anchor: number, limit: number, height: number, side: 'top' | 'bottom',
): number | null {
  if (!block) return null
  const up = side === 'top'
  const bounds = naturalBlockRect(block)
  // 多行选区的端点可能在段落中间，不能把同段的其他行当作空白。
  let edge = up ? anchor - POPOVER_OFFSET : anchor + POPOVER_OFFSET
  if (up && edge > bounds.top) edge = bounds.top - POPOVER_OFFSET
  if (!up && edge < bounds.bottom) edge = bounds.bottom + POPOVER_OFFSET
  let cursor = block
  while (up ? edge - height >= limit : edge + height <= limit) {
    const next: Element | null = up ? cursor.previousElementSibling : cursor.nextElementSibling
    const top = up ? edge - height : edge
    if (!next) return top
    const rect = naturalBlockRect(next)
    if (up ? rect.bottom <= top : rect.top >= top + height) return top
    edge = up ? rect.top - POPOVER_OFFSET : rect.bottom + POPOVER_OFFSET
    cursor = next
  }
  return null
}

function resolveSelectionPosition(editor: Editor, root: HTMLElement | null, popover: HTMLElement | null): SelectionPopoverPosition | null {
  // 底行借用浮窗旁的窄宽度。贴近选区时按编辑器允许的自然宽度重测，仍需停靠就保留原折行。
  const fitted = popover?.style.maxWidth
  if (!popover || !fitted) return measureSelectionPosition(editor, root, popover)
  popover.style.maxWidth = ''
  try {
    return measureSelectionPosition(editor, root, popover)
  } finally {
    popover.style.maxWidth = fitted
  }
}

function measureSelectionPosition(editor: Editor, root: HTMLElement | null, popover: HTMLElement | null): SelectionPopoverPosition | null {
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
  // 按候选位置投影按钮，避开浮窗或收起胶囊。
  const layer = root.closest('[data-shell-content]')?.querySelector('[data-shell-agent-layer]') ?? null
  const panel = floatIn(layer)?.getBoundingClientRect() ?? capsuleBounds(layer)
  const clear = (top: number | null) => {
    if (top === null || !popover || !panel?.width || !panel.height || top >= panel.bottom || top + height <= panel.top) return top
    const bounds = popover.getBoundingClientRect()
    return coversAction(popover, panel, rootRect.left + left - bounds.left, top - bounds.top) ? null : top
  }
  const firstBlock = contentBlock(editor, from)
  const idealTop = selectionTop - POPOVER_OFFSET - height
  const { $from, $to } = editor.state.selection
  if (popover && $from.depth === 1 && $from.sameParent($to) && clear(idealTop) !== null) {
    const room = roomBeforeSelection(firstBlock, idealTop, height, viewport.top)
    if (room) return { left, top: idealTop - rootRect.top, placement: 'top', room }
  }
  const above = clear(nearestClearTop(firstBlock, selectionTop, viewport.top + 8, height, 'top'))
  // 释放底行后可用的是编辑器底边。比较浮条靠近选区一侧的距离，同距仍优先上方。
  const below = clear(nearestClearTop(contentBlock(editor, to), selectionBottom, rootRect.bottom - 8, height, 'bottom'))
  if (above !== null && (below === null || selectionTop - above - height <= below - selectionBottom)) {
    return { left, top: above - rootRect.top, placement: 'top' }
  }
  if (below !== null) return { left, top: below - rootRect.top, placement: 'bottom' }
  return { left: 0, top: 0, placement: 'dock' }
}

function floatIn(layer: Element | null): Element | null {
  return layer?.matches('[data-agent-form="float"]') ? layer.querySelector('[data-agent-float="creation"]') : null
}

function capsuleIn(layer: Element | null): Element | null {
  return layer?.querySelector('[data-shell-agent-collapsed-capsule]') ?? null
}

function capsuleBounds(layer: Element | null): DOMRect | undefined {
  const capsule = capsuleIn(layer)
  return capsule?.checkVisibility?.() === false ? undefined : capsule?.getBoundingClientRect()
}

function coversAction(bar: HTMLElement, obstacle: DOMRect, dx = 0, dy = 0): boolean {
  return Array.from(bar.querySelectorAll('button')).some(button => {
    const rect = button.getBoundingClientRect()
    return rect.left + dx < obstacle.right && rect.right + dx > obstacle.left &&
      rect.top + dy < obstacle.bottom && rect.bottom + dy > obstacle.top
  })
}

// 底行和正文分开排版。先让同一组动作在浮窗较宽的一侧自然折行；最窄的一组也放不下时，
// 整条暂避但保留占位，防止半截按钮或键盘焦点留在浮窗后面。收起、移开都沿用原选区。
function fitBesideFloat(bar: HTMLElement, host: DOMRect, panel: DOMRect): boolean {
  if (!coversAction(bar, panel)) return true
  const left = panel.left - host.left
  const right = host.right - panel.right
  const room = Math.floor(Math.max(left, right) - 12 - 6)
  bar.style.maxWidth = Math.max(0, room) + 'px'
  const bounds = bar.getBoundingClientRect()
  if (bounds.width > room || bar.scrollWidth > bar.clientWidth || bounds.height > host.height / 2) {
    bar.style.maxWidth = ''
    return false
  }
  const shift = left >= right ? Math.floor(panel.left - 6 - bounds.right) : Math.ceil(panel.right + 6 - bounds.left)
  bar.style.translate = shift + 'px'
  return true
}

function clearDockFit(bar: HTMLElement): void {
  bar.style.translate = ''
  bar.style.marginBottom = ''
  bar.style.maxWidth = ''
}

// 先量未避让的底行。窄窗换行后，只有背景碰到助手角标时不用挪动按钮。
// 返回底行额外抬高的像素数。null 表示浮窗两侧都放不下，保留底行占位。
function fitDock(bar: HTMLElement, layer: Element | null): number | null {
  clearDockFit(bar)
  const panel = floatIn(layer)?.getBoundingClientRect()
  if (panel?.width && panel.height && bar.parentElement) {
    return fitBesideFloat(bar, bar.parentElement.getBoundingClientRect(), panel) ? 0 : null
  }
  const corner = capsuleBounds(layer)
  if (!corner?.width || !corner.height || !bar.parentElement) return 0
  const bounds = bar.getBoundingClientRect()
  if (bounds.right <= corner.left || bounds.bottom <= corner.top) return 0
  if (!coversAction(bar, corner)) return 0

  // 优先在同一行内平移，保留原有的左右 12px 窗边距。放不下才加高底行。
  const shift = Math.ceil(bounds.right - corner.left)
  if (bounds.left - shift >= bar.parentElement.getBoundingClientRect().left + 12) {
    bar.style.translate = `-${shift}px`
    return 0
  }
  const lift = Math.ceil(bounds.bottom - corner.top)
  bar.style.marginBottom = `${(Number.parseFloat(getComputedStyle(bar).marginBottom) || 0) + lift}px`
  return lift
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
  const [dockBlocked, setDockBlocked] = React.useState(false)
  const addGenerationNode = useGenerationCanvasStore((state) => state.addNode)

  const composing = React.useRef(false)
  const dragPointer = React.useRef<number | null>(null)
  const updatePosition = React.useCallback(() => {
    if (!isEditorReady(editor) || !normalizedText || dragPointer.current !== null || composing.current || editor.view.composing || hidden) {
      setPosition(null)
      return
    }
    const root = (rootRef.current?.closest('.workbench-editor') ??
      editor.view.dom.closest('.workbench-editor')) as HTMLElement | null
    setPosition(resolveSelectionPosition(editor, root, rootRef.current))
  }, [editor, normalizedText, hidden])

  // 拖动中的选区变化只更新测量内容，手势的生命周期跟着编辑器走。
  const measureAfterInput = React.useEffectEvent(updatePosition)
  React.useLayoutEffect(() => {
    if (!isEditorReady(editor)) return
    const dom = editor.view.dom
    const start = (event: PointerEvent) => {
      if (event.button === 0 && dragPointer.current === null) dragPointer.current = event.pointerId
    }
    const finish = (event: PointerEvent) => {
      if (dragPointer.current !== event.pointerId) return
      dragPointer.current = null
      measureAfterInput()
    }
    let frame = 0
    const suspend = () => {
      composing.current = true
      setPosition(null)
    }
    const resume = () => {
      composing.current = false
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => measureAfterInput())
    }
    dom.addEventListener('compositionstart', suspend)
    dom.addEventListener('compositionend', resume)
    dom.addEventListener('pointerdown', start)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      cancelAnimationFrame(frame)
      dragPointer.current = null
      composing.current = false
      dom.removeEventListener('compositionstart', suspend)
      dom.removeEventListener('compositionend', resume)
      dom.removeEventListener('pointerdown', start)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [editor])

  React.useLayoutEffect(() => {
    updatePosition()
  }, [selectionVersion, updatePosition])

  const previous = position?.room?.previous
  const prior = position?.room?.prior
  React.useLayoutEffect(() => {
    const scroll = rootRef.current?.parentElement?.querySelector<HTMLElement>('.workbench-editor__scroll')
    if (!scroll || !previous || prior === undefined) return
    scroll.style.setProperty('--selection-prev-lift', previous + 'px')
    scroll.style.setProperty('--selection-prior-lift', prior + 'px')
    scroll.toggleAttribute('data-selection-room', true)
    return () => {
      scroll.removeAttribute('data-selection-room')
      scroll.style.removeProperty('--selection-prev-lift')
      scroll.style.removeProperty('--selection-prior-lift')
    }
  }, [editor, previous, prior])

  const placement = position?.placement
  React.useLayoutEffect(() => {
    const bar = rootRef.current
    const root = bar?.parentElement
    if (!placement || !bar || !root || !editor) return
    const layer = root.closest('[data-shell-content]')?.querySelector('[data-shell-agent-layer]') ?? null
    let previous = 0
    const layout = () => {
      if (placement === 'dock') {
        const lift = fitDock(bar, layer)
        setDockBlocked(lift === null)
        const height = bar.offsetHeight + (lift ?? 0)
        const scroll = root.querySelector('.workbench-editor__scroll')
        // 只补偿底行新增的高度，手动滚动时不把人拉回来。
        if (scroll && height > previous && !editor.isDestroyed) {
          const { from, to } = editor.state.selection
          const start = editor.view.coordsAtPos(from)
          const end = editor.view.coordsAtPos(to)
          const viewport = scroll.getBoundingClientRect()
          const overflow = Math.min(end.bottom - viewport.bottom, start.top - viewport.top)
          if (overflow > 0) scroll.scrollTop += Math.ceil(overflow)
        }
        previous = height
      }
      updatePosition()
    }
    const observer = new ResizeObserver(layout)
    observer.observe(bar)
    observer.observe(root)
    // 浮窗只拖动时变的是外层 transform，尺寸和正文都不变。不订阅聊天内容的变化。
    let obstacle: Element | null = null
    let frame = 0
    const motion = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout() })
    })
    const attach = () => {
      motion.disconnect()
      if (obstacle) observer.unobserve(obstacle)
      const panel = floatIn(layer)
      obstacle = panel ?? capsuleIn(layer)
      if (obstacle) observer.observe(obstacle)
      if (panel?.parentElement) {
        motion.observe(panel.parentElement, { attributes: true, attributeFilter: ['style'] })
      }
      layout()
    }
    const form = new MutationObserver(attach)
    if (layer) form.observe(layer, { childList: true, attributes: true, attributeFilter: ['data-agent-form'] })
    attach()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      motion.disconnect()
      form.disconnect()
      clearDockFit(bar)
    }
  }, [editor, placement, updatePosition])

  React.useEffect(() => {
    if (!isEditorReady(editor) || !normalizedText) return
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

  const blocked = placement === 'dock' && dockBlocked
  const ports: SelectionActionPorts = { addGenerationNode, launchStoryboard }
  const actionButton = (action: SelectionAction) => (
    <WorkbenchButton
      key={action.id}
      size="sm"
      className={actionButtonClass}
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
      inert={blocked}
      className={cn(
        'workbench-selection-popover',
        blocked && 'invisible',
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
          <WorkbenchButton
            size="sm"
            className={cn(actionButtonClass, 'workbench-selection-popover__tool--ai')}
            {...TEXT_ACTION_INTENT_PROPS}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAiEdit}
          >
            <IconPencil aria-hidden="true" />
            {t('creationAi.rewrite.button')}
          </WorkbenchButton>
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
