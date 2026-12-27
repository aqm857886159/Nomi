import React from 'react'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import {
  pasteClipboardMediaToGenerationCanvas,
  extractClipboardMediaFiles,
  extractClipboardMediaUrl,
  showClipboardMediaPasteNotes,
} from '../adapters/clipboardImagePaste'
import type { CanvasPlacement } from '../model/canvasPlacement'
import { clearNodePromptFocus, requestNodePromptFocus } from '../nodes/nodePromptFocus'
import { shouldMountGenerationComposer } from '../nodes/generationComposerVisibility'
import { hasClipboardContent, markNativeCanvasCopy, ownsNativeCanvasPaste } from '../store/canvasClipboard'
import { logRendererError } from '../../../desktop/rendererLog'
import { platformModifier } from '../../../design/platformShortcut'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { showUndoToast } from '../../../utils/showUndoToast'
import i18n from '../../../i18n'
import { canvasWindowInput, registerHistoryShortcut, shortcutLetter, shortcutSurfaceMayHandle } from '../../shortcutSurface'

type CanvasZoomShortcutInput = {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

const CANVAS_TEXT_EDITING_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

type ClosestTarget = {
  closest?: (selector: string) => unknown
  parentElement?: ClosestTarget | null
}

function editableAncestor(target: EventTarget | null): EventTarget | null {
  const candidate = target as unknown as ClosestTarget | null
  const element = typeof candidate?.closest === 'function' ? candidate : candidate?.parentElement
  return (element?.closest?.(CANVAS_TEXT_EDITING_SELECTOR) as EventTarget | null) || null
}

export function isCanvasTextEditingContext(
  eventTarget: EventTarget | null,
  activeElement: EventTarget | null,
): boolean {
  const eventEditor = editableAncestor(eventTarget)
  const activeEditor = editableAncestor(activeElement)
  // The event target is the actual source of the keystroke. A stale textarea in activeElement
  // must not swallow a canvas command emitted by a model picker; a real key from that textarea
  // still resolves to the editor. When both are editable, require the same root so two editors
  // cannot leak each other's shortcut ownership.
  return Boolean(eventEditor && (!activeEditor || eventEditor === activeEditor))
}

export function canvasZoomShortcutDirection(input: CanvasZoomShortcutInput): -1 | 0 | 1 {
  if ((!input.ctrlKey && !input.metaKey) || input.altKey) return 0
  if (input.code === 'Equal' || input.code === 'NumpadAdd' || input.key === '+' || input.key === '=') return 1
  if (input.code === 'Minus' || input.code === 'NumpadSubtract' || input.key === '-' || input.key === '_') return -1
  return 0
}

type CanvasKeydownHandlerOptions = {
  stageRef: React.RefObject<HTMLDivElement | null>
  selectedNodeCount: number
  selectedGroupCount: number
  activeCategoryId: string
  setActiveEdge: (edge: null) => void
  deleteActiveEdge?: () => void
  /** 选中的空框（框本身就是选区）：删掉返回 true。 */
  deleteActiveFrame?: () => boolean
  cancelConnection: () => void
  deleteSelectedNodes: () => void
  groupSelectedNodes: () => void
  ungroupSelectedNodes: () => void
  copySelectedNodes: () => void
  cutSelectedNodes: () => void
  pasteNodes: (event: KeyboardEvent) => void
  zoomByStep: (direction: -1 | 1) => void
  undo: () => void
  redo: () => void
  /** Cmd/Ctrl+D：所选节点及其之间的边原地复制。 */
  duplicateSelectedNodes: () => void
  /** Cmd/Ctrl+L：选中两张卡时把它们连起来（左 → 右）。 */
  connectSelectedNodes: () => void
  /** Tab：单选可编辑节点时聚焦提示词，其余情况在鼠标处打开「添加节点」菜单。 */
  openAddNodeMenu: () => void
  /** ⌥⇧F / Alt+Shift+F：整理画布（与左下「整理」按钮同一个动作）。 */
  tidyCanvas: () => void
}

export { shortcutLetter as canvasShortcutKey } from '../../shortcutSurface'

const INTERACTIVE_FOCUS_SELECTOR =
  'button, a[href], input, select, textarea, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="menuitem"], [role="tab"], [role="slider"], [role="checkbox"], [role="switch"], [role="option"], [role="combobox"]'

const ERROR_CARD_FOCUSABLE_SELECTOR = [
  '[data-node-error-card] button:not([disabled])',
  '[data-node-error-card] a[href]',
  '[data-node-error-card] input:not([disabled])',
  '[data-node-error-card] select:not([disabled])',
  '[data-node-error-card] textarea:not([disabled])',
  '[data-node-error-card] [tabindex]:not([tabindex="-1"])',
].join(', ')

const NODE_SHELL_SELECTOR = '.react-flow__node, .generation-canvas-react-flow__node-shell'

/**
 * Tab 只在「焦点不在任何可交互控件上，且不在装着错误兜底卡可交互按钮的节点外壳上」时归画布；
 * 焦点在按钮 / 菜单 / 输入上、或落在带重试按钮的坏卡外壳上时，Tab 仍是浏览器的焦点切换——
 * 键盘用户靠它走遍界面与坏卡恢复按钮，画布不能把它吃掉。
 */
export function tabBelongsToCanvas(activeElement: Element | null): boolean {
  if (!activeElement || activeElement === document.body) return true
  if (activeElement.matches(INTERACTIVE_FOCUS_SELECTOR)) return false
  if (activeElement.closest?.('[data-node-error-card]')) return false
  if (
    activeElement.closest?.(NODE_SHELL_SELECTOR) &&
    activeElement.querySelector?.(ERROR_CARD_FOCUSABLE_SELECTOR)
  ) {
    return false
  }
  return true
}

function shouldIgnoreCanvasShortcut(target: EventTarget | null, stageRef: React.RefObject<HTMLDivElement | null>): boolean {
  const candidate = target as unknown as ClosestTarget | null
  const element = typeof candidate?.closest === 'function' ? candidate : candidate?.parentElement
  if (element?.closest?.('[data-nomi-inline-whiteboard], [data-whiteboard-panel]')) return true
  if (isCanvasTextEditingContext(target, document.activeElement)) return true
  // 画布藏起来了、或者同屏的另一面（时间轴）刚被按过：这一下不归画布（shortcutSurface.ts 唯一 owner）。
  if (!shortcutSurfaceMayHandle(stageRef.current)) return true
  return false
}

export function registerCanvasHistoryShortcut({ stageRef, undo, redo }: Pick<CanvasKeydownHandlerOptions, 'stageRef' | 'undo' | 'redo'>) {
  return registerHistoryShortcut('canvas', () => shortcutSurfaceMayHandle(stageRef.current), (direction, event) => {
    if (shouldIgnoreCanvasShortcut(event.target, stageRef)) return false
    if (direction === 'undo') undo()
    else redo()
  })
}

export function createCanvasKeydownHandler(opts: CanvasKeydownHandlerOptions): (event: KeyboardEvent) => void {
  const {
    stageRef,
    selectedNodeCount,
    selectedGroupCount,
    activeCategoryId,
    setActiveEdge,
    deleteActiveEdge,
    deleteActiveFrame,
    cancelConnection,
    deleteSelectedNodes,
    groupSelectedNodes,
    ungroupSelectedNodes,
    copySelectedNodes,
    cutSelectedNodes,
    pasteNodes,
    zoomByStep,
    undo,
    duplicateSelectedNodes,
    connectSelectedNodes,
    openAddNodeMenu,
    tidyCanvas,
  } = opts
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    // 输入法组字中（中文 / 日文候选框开着）按的任何键都属于输入法。
    if (event.isComposing) return
    if (shouldIgnoreCanvasShortcut(event.target, stageRef)) return
    const key = shortcutLetter(event)
    const mod = event.metaKey || event.ctrlKey
    const hasTextSelection = !(window.getSelection()?.isCollapsed ?? true)
    if (mod && hasTextSelection && (key === 'c' || key === 'x')) return
    if (event.key === 'Escape') {
      setActiveEdge(null)
      cancelConnection()
      return
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      if (!selectedNodeCount) {
        if (deleteActiveFrame?.()) {
          event.preventDefault()
          return
        }
        if (deleteActiveEdge) {
          event.preventDefault()
          deleteActiveEdge()
        }
        return
      }
      event.preventDefault()
      const removedCount = selectedNodeCount
      deleteSelectedNodes()
      // 误删安全网（fb-20260724：画板衍生截图与原图在画布上无区分，框选一键 del 把原图也删了）。
      // 删除照常发生，但删**多个**时给可点撤销的 toast（复用画布 undo）——单个删除很明确、不打扰；
      // 多选才是批量误删的入口。这是通用护栏，覆盖所有多选误删，不止画板场景（P2 整类不复发）。
      if (removedCount > 1) {
        showUndoToast({
          message: i18n.t('generationCommon.canvas.deletedNodesUndo', { count: removedCount }),
          onUndo: undo,
        })
      }
      return
    }
    if (!mod) {
      if (event.key === 'Tab' && !event.altKey && !event.shiftKey) {
        if (!tabBelongsToCanvas(document.activeElement)) return
        event.preventDefault()
        if (selectedNodeCount === 1) {
          const { nodes, selectedNodeIds } = useGenerationCanvasStore.getState()
          const node = nodes.find(candidate => candidate.id === selectedNodeIds[0])
          if (node && shouldMountGenerationComposer(node)) {
            requestNodePromptFocus(node.id)
            return
          }
          if (node) clearNodePromptFocus(node.id)
        }
        openAddNodeMenu()
        return
      }
      if (key === 'f' && event.altKey && event.shiftKey) {
        event.preventDefault()
        tidyCanvas()
      }
      return
    }
    if (key === 'd' && !event.altKey && !event.shiftKey) {
      if (!selectedNodeCount) return
      event.preventDefault()
      duplicateSelectedNodes()
      return
    }
    if (key === 'l' && !event.altKey && !event.shiftKey) {
      if (selectedNodeCount !== 2) return
      event.preventDefault()
      connectSelectedNodes()
      return
    }
    const zoomDirection = canvasZoomShortcutDirection(event)
    if (zoomDirection !== 0) {
      event.preventDefault()
      zoomByStep(zoomDirection)
      return
    }
    if (key === 'g' && event.shiftKey) {
      if (!selectedGroupCount) return
      event.preventDefault()
      ungroupSelectedNodes()
      return
    }
    if (key === 'g') {
      if (selectedNodeCount < 2) return
      event.preventDefault()
      groupSelectedNodes()
      return
    }
    // v0.7.5: Cmd+A 全选当前分类
    if (key === 'a') {
      event.preventDefault()
      useGenerationCanvasStore.getState().selectAllNodes(activeCategoryId)
      return
    }
    if (key === 'c') {
      event.preventDefault()
      copySelectedNodes()
      return
    }
    if (key === 'x') {
      event.preventDefault()
      cutSelectedNodes()
      return
    }
    if (key === 'v') {
      pasteNodes(event)
      return
    }
  }
  return handleKeyDown
}

// Invoking the browser edit command dispatches the same native event as Edit > Copy/Cut.
export const requestCanvasCopy = () => document.execCommand('copy')
export const requestCanvasCut = () => document.execCommand('cut')

/**
 * 画布全局快捷键（从 GenerationCanvas 抽出，R9 防巨壳）。
 *
 * 三道前置守卫（缺一即出「快捷键被画布吞」类 bug，2026-06-12 用户复现）：
 * 1. 实际 keydown 事件来自输入框/contenteditable → 放行（文本编辑自己的快捷键语义）；
 *    仅 activeElement 残留输入框不算编辑态，避免模型选择后 Cmd/Ctrl+Z 被吞；
 * 2. 画布隐藏时不抢——三个工作区共存挂载（WorkspaceSlot hidden 切换），
 *    否则创作/预览区按 Cmd+C/Z 会被隐藏画布劫持；
 * 3. 用户划选了非可编辑文本（助手消息/计划卡/节点提示词）→ Cmd+C/X 还给系统原生复制。
 */
export function useCanvasShortcuts(opts: {
  readOnly: boolean
  stageRef: React.RefObject<HTMLDivElement | null>
  selectedGroupCount: number
  activeCategoryId: string
  /** 只用于清空（Escape）；签名收窄到 null 以兼容任意 ActiveEdge setState。 */
  setActiveEdge: (edge: null) => void
  deleteActiveEdge?: () => void
  cancelConnection: () => void
  deleteSelectedNodes: () => void
  groupSelectedNodes: () => void
  ungroupSelectedNodes: () => void
  copySelectedNodes: () => void
  cutSelectedNodes: () => void
  pasteAtClientPoint: () => void
  /** 鼠标在舞台里 → 那一点；否则舞台中央。`null` = 舞台还没量到尺寸。 */
  getPastePlacement: () => CanvasPlacement | null
  zoomByStep: (direction: -1 | 1) => void
  undo: () => void
  redo: () => void
} & Pick<CanvasKeydownHandlerOptions, 'deleteActiveFrame' | 'duplicateSelectedNodes' | 'connectSelectedNodes' | 'openAddNodeMenu' | 'tidyCanvas'>): void {
  const {
    readOnly,
    stageRef,
    selectedGroupCount,
    activeCategoryId,
    setActiveEdge,
    deleteActiveEdge,
    deleteActiveFrame,
    cancelConnection,
    deleteSelectedNodes,
    groupSelectedNodes,
    ungroupSelectedNodes,
    copySelectedNodes,
    cutSelectedNodes,
    pasteAtClientPoint,
    getPastePlacement,
    zoomByStep,
    undo,
    redo,
    duplicateSelectedNodes,
    connectSelectedNodes,
    openAddNodeMenu,
    tidyCanvas,
  } = opts
  React.useEffect(() => {
    if (readOnly) return undefined
    const keydownOptions: Omit<CanvasKeydownHandlerOptions, 'selectedNodeCount'> = {
      stageRef,
      selectedGroupCount,
      activeCategoryId,
      setActiveEdge,
      deleteActiveEdge,
    deleteActiveFrame,
      cancelConnection,
      deleteSelectedNodes,
      groupSelectedNodes,
      ungroupSelectedNodes,
      copySelectedNodes: requestCanvasCopy,
      cutSelectedNodes: requestCanvasCut,
      pasteNodes: (event) => {
        // The platform modifier already produces paste. On macOS Ctrl+V (or Windows Meta+V)
        // needs the desktop host to dispatch the same event, including the current OS payload.
        const nativeModifier = platformModifier(navigator.platform) === '⌘' ? event.metaKey : event.ctrlKey
        if (nativeModifier || !window.nomiDesktop?.clipboard?.paste) return
        event.preventDefault()
        void window.nomiDesktop.clipboard.paste().catch((error: unknown) => logRendererError('canvas-native-paste-failed', error))
      },
      zoomByStep,
      undo,
      redo,
      duplicateSelectedNodes,
      connectSelectedNodes,
        openAddNodeMenu,
      tidyCanvas,
    }
    // 选中几张在按键那一刻读（不订阅）：画布壳不因选中重渲，这里也就不靠壳递张数。
    const handleKeyDown = (event: KeyboardEvent): void => createCanvasKeydownHandler({
      ...keydownOptions,
      selectedNodeCount: useGenerationCanvasStore.getState().selectedNodeIds.length,
    })(event)
    const handleCopyOrCut = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !event.clipboardData || shouldIgnoreCanvasShortcut(event.target, stageRef)) return
      if (window.getSelection()?.isCollapsed === false || !useGenerationCanvasStore.getState().selectedNodeIds.length) return
      markNativeCanvasCopy(event.clipboardData)
      event.preventDefault()
      if (event.type === 'cut') cutSelectedNodes()
      else copySelectedNodes()
    }
    const handleCanvasPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || shouldIgnoreCanvasShortcut(event.target, stageRef)) return
      const data = event.clipboardData
      if (ownsNativeCanvasPaste(data)) {
        event.preventDefault()
        pasteAtClientPoint()
        return
      }
      const candidate = extractClipboardMediaUrl(data)
      if (!extractClipboardMediaFiles(data).length && !(candidate && (candidate.trustAsMedia || !hasClipboardContent()))) return
      event.preventDefault()
      const placement = getPastePlacement()
      // 粘贴事件即动作起点：此刻签发原项目；没有打开的项目就不落任何媒体。
      withProjectAction((projectContext) => {
        void pasteClipboardMediaToGenerationCanvas({
          projectContext,
          clipboardData: event.clipboardData,
          basePosition: placement?.point ?? { x: 240, y: 240 },
          anchor: placement?.anchor,
          categoryId: activeCategoryId,
        }).then((result) => {
          showClipboardMediaPasteNotes(result, projectContext.binding.projectId)
        }).catch((error: unknown) => logRendererError('canvas-clipboard-import-failed', error))
      })
    }
    const offDesktopZoom = window.nomiDesktop?.window?.onZoomShortcut?.((direction) => {
      // 桌面菜单来的 ⌘+/⌘− 同样是一扇键盘门，走同一条归属规则：看不见的面不认领，
      // 同屏两面时归最近一次指针落下的那一面。此前这里留着旧的 offsetParent 自检，
      // 于是时间轴展开时画布仍会吃掉这一组快捷键。
      if (!shortcutSurfaceMayHandle(stageRef.current)) return
      zoomByStep(direction)
    })
    const unregisterHistory = registerCanvasHistoryShortcut({ stageRef, undo, redo })
    canvasWindowInput.addEventListener('keydown', handleKeyDown)
    canvasWindowInput.addEventListener('copy', handleCopyOrCut)
    canvasWindowInput.addEventListener('cut', handleCopyOrCut)
    canvasWindowInput.addEventListener('paste', handleCanvasPaste)
    return () => {
      unregisterHistory()
      canvasWindowInput.removeEventListener('keydown', handleKeyDown)
      canvasWindowInput.removeEventListener('copy', handleCopyOrCut)
      canvasWindowInput.removeEventListener('cut', handleCopyOrCut)
      canvasWindowInput.removeEventListener('paste', handleCanvasPaste)
      offDesktopZoom?.()
    }
  }, [
    activeCategoryId,
    cancelConnection,
    connectSelectedNodes,
    duplicateSelectedNodes,
    openAddNodeMenu,
    tidyCanvas,
    copySelectedNodes,
    cutSelectedNodes,
    deleteSelectedNodes,
    deleteActiveEdge,
    deleteActiveFrame,
    getPastePlacement,
    groupSelectedNodes,
    pasteAtClientPoint,
    readOnly,
    redo,
    selectedGroupCount,
    setActiveEdge,
    stageRef,
    undo,
    ungroupSelectedNodes,
    zoomByStep,
  ])
}
