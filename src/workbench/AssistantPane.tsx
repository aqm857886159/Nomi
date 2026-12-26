import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'
import { ASSISTANT_PANE_GUTTER, ASSISTANT_WIDTH_MIN, assistantWidthMaxFor, normalizeAssistantWidth } from './assistantWidthBounds'
import { useTaskCenterOverlayStore } from './taskCenter/taskCenterOverlayStore'
import { useWorkbenchStore } from './workbenchStore'

/**
 * Agent 停靠栏（10-08 外壳重设计：停靠是三形态之一，另两种是收起（入口在顶栏）/ 浮窗，见 ShellAgentHost）。
 * 所有工作区给同一个无框落点；可见的那圈框归 AgentPanelV4Panel 自己画。
 *
 * 停靠栏左边是工作面之间那条 8px 缝，宽度把手就画在缝里（拍板稿 .wgrip：4×36 的竖条）。
 * 收起 / 浮窗时（collapsed）这一格让出来、什么都不挂——面板摆到哪由外壳决定。
 *
 * `className` 是**外壳给的落位**，不是装饰：落在哪一格网格由宿主写明（见 GenerationWorkspace 的注释）。
 *
 * 放不下时网格让这一格窄于存的宽（assistantDockColumns，不写存档）。所以拖 / 按键从**看到的**宽起步，
 * 不从存的宽起步——否则被让过的那一下，手柄一碰就跳到存的宽。
 *
 * `sizing` 只有剪辑页给：它那张右卡多宽记在这台机器上，能拖到多宽由它那一排算。`children` 摆在里面时不挂停靠点（对话在小窗里）。
 */
export function AssistantPane({ dockRef, collapsed = false, className, sizing, children }: {
  dockRef?: React.Ref<HTMLDivElement>; collapsed?: boolean; className?: string
  sizing?: Readonly<{ width: number; max: number; onResize: (width: number) => void }>
  children?: React.ReactNode
}): JSX.Element | null {
  const { t } = useTranslation()
  const storedWidth = useWorkbenchStore(state => state.editingPanelLayout.assistantWidth)
  const syncSize = useWorkbenchStore(state => state.syncEditingPanelSize)
  const width = sizing?.width ?? storedWidth
  const widthMax = sizing?.max ?? assistantWidthMaxFor(typeof window === 'undefined' ? 0 : window.innerWidth)
  const setWidth = (next: number): void => {
    const fitted = Math.min(widthMax, normalizeAssistantWidth(next))
    if (sizing) sizing.onResize(fitted)
    else syncSize({ assistantWidth: fitted })
  }
  const taskRect = useTaskCenterOverlayStore(state => state.rect)
  const asideRef = React.useRef<HTMLElement | null>(null)
  const [topClearance, setTopClearance] = React.useState(0)
  const drag = React.useRef<{ x: number; width: number } | null>(null)
  const [dragging, setDragging] = React.useState(false)
  React.useLayoutEffect(() => {
    if (collapsed || !taskRect || !asideRef.current) {
      setTopClearance(0)
      return
    }
    const paneRect = asideRef.current.getBoundingClientRect()
    const parentTop = asideRef.current.parentElement?.getBoundingClientRect().top ?? paneRect.top
    const overlapsHorizontally = paneRect.right > taskRect.left + 4 && paneRect.left < taskRect.right - 4
    if (!overlapsHorizontally) {
      setTopClearance(0)
      return
    }
    setTopClearance(Math.max(0, Math.ceil(taskRect.bottom + 8 - parentTop)))
  }, [collapsed, taskRect, width])
  const shownWidth = (handle: HTMLElement): number => {
    const pane = handle.parentElement?.getBoundingClientRect().width
    return pane ? Math.round(pane - ASSISTANT_PANE_GUTTER) : width
  }
  const finish = (event: React.PointerEvent<HTMLDivElement>): void => {
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  if (collapsed) return null
  return <aside
    ref={asideRef}
    data-assistant-pane="true"
    className={cn('relative min-h-0 min-w-0', topClearance === 0 && 'h-full', className)}
    style={{
      paddingLeft: ASSISTANT_PANE_GUTTER,
      ...(topClearance > 0 ? { marginTop: topClearance, height: `calc(100% - ${topClearance}px)` } : {}),
    }}
  >
    <div
      role="separator" tabIndex={0} aria-orientation="vertical"
      aria-label={t('generationCommon.workspace.resizeAssistant')}
      title={t('generationCommon.workspace.resizeAssistant')}
      aria-valuemin={ASSISTANT_WIDTH_MIN} aria-valuemax={widthMax} aria-valuenow={Math.min(widthMax, normalizeAssistantWidth(width))}
      className="group absolute inset-y-0 left-0 z-10 flex cursor-col-resize touch-none items-center justify-center focus-visible:outline-none"
      style={{ width: ASSISTANT_PANE_GUTTER }}
      onPointerDown={event => { event.preventDefault(); drag.current = { x: event.clientX, width: shownWidth(event.currentTarget) }; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId) }}
      onPointerMove={event => { if (drag.current) setWidth(drag.current.width + drag.current.x - event.clientX) }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={() => { drag.current = null; setDragging(false) }}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setWidth(shownWidth(event.currentTarget) + (event.key === 'ArrowLeft' ? 10 : -10)) }
        if (event.key === 'Home') { event.preventDefault(); setWidth(ASSISTANT_WIDTH_MIN) }
        if (event.key === 'End') { event.preventDefault(); setWidth(widthMax) }
      }}
      data-assistant-resize
    >
      <span
        aria-hidden="true"
        data-assistant-resize-rail=""
        className={cn(
          'pointer-events-none absolute inset-y-2 w-0.5 rounded-full transition-colors duration-nomi-fast',
          dragging ? 'bg-nomi-accent/60' : 'bg-transparent group-hover:bg-nomi-accent/40 group-focus-visible:bg-nomi-accent/40',
        )}
      />
      <span
        aria-hidden="true"
        data-assistant-resize-grip=""
        className={cn(
          'relative z-10 w-1 rounded-full transition-[height,background-color] duration-nomi-fast',
          // 剪辑页几张卡之间的缝平时都看不见把手，指上去才出来。
          !dragging && (sizing ? 'bg-transparent' : 'bg-nomi-ink-20'),
          dragging ? 'h-12 bg-nomi-accent' : 'h-9 group-hover:h-12 group-hover:bg-nomi-accent group-focus-visible:h-12 group-focus-visible:bg-nomi-accent',
        )}
      />
    </div>
    {children ?? <div ref={dockRef} className="h-full min-h-0 w-full min-w-0" />}
  </aside>
}
