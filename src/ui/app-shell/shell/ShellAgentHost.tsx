// Agent 三种形态的宿主（10-08 外壳拍板稿 Main / CanvasAgent / CreationDoc / Chrome）：收起 / 浮窗 / 停靠右侧。
// 收起后的入口：顶栏最右的侧栏开关（ShellNomiEntry）+ 右下探头的纸人（BrandFigure 板 figure.peek；点击、⌘J 不变）。
// 设计卡 docs/plan/2026-10-08-shell-redesign.md「Agent 三形态状态表」。
//
// 形态归 agentFormStore（唯一 owner，每页一份；人选的、此刻显示的、算出来的分开放）。这里只做四件事：
//   1. 把同一个常驻面板（ProjectAgentResidentShell）摆到对的地方：停靠 → 工作区给的右栏；浮窗 → react-rnd 窗；
//      收起 → 面板挪进看不见的容器（回执效果、计划预览、角标投影照跑），叫回走顶栏入口或右下的纸人；
//   2. 面板头部右端换成「收起 · 浮窗 · 停靠」三选一（AgentPanelHeaderSlotContext），浮窗窄时收进「⋯」；
//   3. 快捷键：Mod+J 打开并聚焦输入框；Mod+\ 当前页在「打开 ↔ 收起」之间切（打开 = 回到上次选的摆法）；
//   4. 浮窗的坐标系：工作区给的「浮层位」（生成页 = 画布那一格，让开底边时间轴），没给就是整块内容区。
// 窄窗档（窗口宽 < NARROW_TIER_WIDTH，WindowNarrow 板）：这里挂唯一的 matchMedia，写剪辑页以外三页的窄不窄；
// 剪辑页的「停靠」是它自己那张右卡，放不放得下由 PreviewWorkspace 量那一排。停靠的页此刻显示成收起、点开是浮窗，形态切换里「停靠」变灰。这里只调动作（openAgent / collapseAgent / chooseAgentPlacement），
// 只读 useShownForm / shownForm——手里没有形态可以传，「窄窗写不写存档」归 store 管。
// 拖动、改大小、出界约束全交给 react-rnd；窗口缩小后的「夹回可见区」在渲染时算（不回写），见 agentFormStore.clampRect。
import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Rnd } from 'react-rnd'
import { createHtmlPortalNode, InPortal, OutPortal, type HtmlPortalNode } from 'react-reverse-portal'
import { IconLayoutSidebarRight, IconLayoutSidebarRightCollapse, IconPictureInPicture, IconX } from '@tabler/icons-react'
import { ICON_TIERS, NomiAgentFigure, WorkbenchButton, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../design'
import { resolveBrandFigureSize } from '../../../design/brandPlaces.mjs'
import { modalInputLayerCovers } from '../../../design/modalInputLayer'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { useTaskCenterOverlayStore } from '../../../workbench/taskCenter/taskCenterOverlayStore'
import { useResidentActivityStore } from '../../../workbench/ai/residentActivity'
import { requestResidentComposerFocus } from '../../../workbench/ai/residentComposerFocus'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { BOTTOM_DOCK_ATTR, resolveUsableBottomAboveDocks } from '../../../workbench/generation/workspaceBottomDocks'
import { useCanvasBottomDockRects } from '../../../workbench/generationCanvas/reactFlow/useCanvasBottomDockRects'
import {
  AgentPanelHeaderSlotContext,
  hasSeenDockDragHint,
  markDockDragHintSeen,
  type AgentPanelHeaderSlot,
} from './agentPanelHeaderSlot'
import {
  FLOAT_MIN,
  NARROW_MOTION_CLEAR_MS,
  NARROW_TIER_QUERY,
  NARROW_TIER_WIDTH,
  carryAgentToCanvas,
  chooseAgentPlacement,
  clampRect,
  clearAgentNarrowMotion,
  collapseAgent,
  defaultFloatRect,
  openAgent,
  setAgentWindowNarrow,
  shownForm,
  useAgentFormStore,
  useAgentNarrowMotion,
  useAgentNarrow,
  useShownForm,
  type AgentForm,
  type AgentFormSurface,
} from './agentFormStore'
import { BarTooltip } from './BarTooltip'
import { nomiEntryShortcutPrefix } from './nomiEntryLook'
import { useNomiEntry } from './useNomiEntry'
import { FORM_CONTROL_SELECTOR } from '../../../design/textEntry'

const DRAG_HANDLE = 'shell-agent-drag-handle'
const DOCK_HEADER_DRAG_HINT_DURATION_MS = 5000

const MOD = nomiEntryShortcutPrefix(typeof navigator !== 'undefined' ? navigator.platform : '')

function useAreaSize(node: HTMLElement | null): { width: number; height: number } {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  React.useLayoutEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const update = () => setSize({ width: node.clientWidth, height: node.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return size
}

/** 面板头部右端：形态互切（停靠 ↔ 小窗）· 收起 两颗单层 28×28 按钮（UxU1AgentTopbar 板 agent.header.crisp-single-tier）。 */
function FormSwitch({ surface, form }: { surface: AgentFormSurface; form: AgentForm }): JSX.Element {
  const { t } = useTranslation()
  // 剪辑页的停靠放不下时点开的也是那张卡，照样能选回去。
  const tight = useAgentNarrow(surface)
  const narrow = tight && surface !== 'preview'
  const nextPlacement = form === 'dock' ? 'float' : 'dock'
  // data-agent-form-to 写动作（float / dock / collapse），与单层 28×28 头部历史钮同尺（size-7 + 16px tool 档图标）。
  const collapse = {
    key: 'collapse',
    to: 'collapse' as const,
    label: t('appShell.agent.withShortcut', { label: t('appShell.agent.toCollapse'), shortcut: `${MOD}\\` }),
    // 剪辑页窗口窄、点纸人叫出来的那张卡，右上角是「×」；宽窗里不放，收起在顶栏。
    icon: surface === 'preview' && form === 'dock'
      ? <IconX size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
      : <IconLayoutSidebarRightCollapse size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />,
    blocked: false,
  }
  const options: { key: string; to: 'collapse' | 'float' | 'dock'; label: string; icon: JSX.Element; blocked: boolean }[] = [
    nextPlacement === 'float'
      ? {
          key: 'placement',
          to: 'float',
          label: t('appShell.agent.toFloat'),
          icon: <IconPictureInPicture size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />,
          blocked: false,
        }
      : {
          key: 'placement',
          to: 'dock',
          label: t('appShell.agent.toDock'),
          icon: <IconLayoutSidebarRight size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />,
          blocked: narrow,
        },
    ...(surface === 'preview' && form === 'dock' && !tight ? [] : [collapse]),
  ]
  const narrowHint = t('appShell.agent.dockNarrow', { width: NARROW_TIER_WIDTH })
  return (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <span className="inline-flex shrink-0 items-center gap-0.5" role="group" aria-label={t('appShell.agent.formMenu')} data-agent-form-switch>
        {options.map((option) => {
          // 窄窗档里「停靠」放不下：变灰、点了不动，悬停说为什么、什么时候自己回来（WindowNarrow 板 agent.form-switch-dock-disabled）。
          const { blocked } = option
          const button = (
            <button
              key={option.key}
              type="button"
              aria-disabled={blocked || undefined}
              aria-label={blocked ? `${option.label} · ${narrowHint}` : option.label}
              title={blocked ? undefined : option.label}
              data-agent-form-to={option.to}
              data-agent-form-blocked={blocked ? 'narrow' : undefined}
              onClick={() => {
                if (blocked) return
                if (option.to === 'collapse') collapseAgent(surface)
                else {
                  chooseAgentPlacement(surface, option.to)
                  requestResidentComposerFocus()
                }
              }}
              className={cn(
                'grid size-7 shrink-0 place-items-center rounded-nomi-sm border-0 bg-transparent p-0 transition-[background,color] duration-nomi-fast',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
                blocked
                  ? 'cursor-not-allowed text-nomi-ink-30'
                  : 'text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink',
              )}
            >
              {option.icon}
            </button>
          )
          if (!blocked) return button
          return (
            <Tooltip key={option.key}>
              <TooltipTrigger asChild>{button}</TooltipTrigger>
              <TooltipContent side="top" data-agent-form-blocked-hint>{narrowHint}</TooltipContent>
            </Tooltip>
          )
        })}
      </span>
    </TooltipProvider>
  )
}

function AgentFloat({
  surface,
  area,
  layerNode,
  children,
}: {
  surface: AgentFormSurface
  area: { width: number; height: number }
  layerNode: HTMLElement | null
  children: React.ReactNode
}): JSX.Element | null {
  const { t } = useTranslation()
  const stored = useAgentFormStore((state) => state.bySurface[surface].float)
  const setFloatRect = useAgentFormStore((state) => state.setFloatRect)
  const taskRect = useTaskCenterOverlayStore((state) => state.rect)
  const autoPlace = useGenerationViewStore((state) => surface === 'generation' && !stored && state.view === 'canvas')
  const layerRef = React.useMemo(() => ({ current: layerNode }), [layerNode])
  const docks = useCanvasBottomDockRects(layerRef, autoPlace)
  if (!area.width || !area.height) return null

  // 只给尚未摆过的画布浮窗留出下方工具条。拖动范围仍是完整父层，手动位置不回写、不让位。
  const preferred = stored ? clampRect(stored, area) : defaultFloatRect(area)
  const dockTop = autoPlace ? resolveUsableBottomAboveDocks({
    viewport: { top: 0, bottom: area.height },
    span: { left: preferred.x, right: preferred.x + preferred.width },
    docks,
  }) : area.height
  const bottom = Math.min(area.height, Math.max(FLOAT_MIN.height, dockTop))
  const baseRect = bottom < area.height ? defaultFloatRect({ width: area.width, height: bottom }) : preferred
  let effectiveY = baseRect.y
  let effectiveHeight = baseRect.height
  if (taskRect && layerNode) {
    const layerBox = layerNode.getBoundingClientRect()
    const floatLeft = layerBox.left + baseRect.x
    const floatRight = floatLeft + baseRect.width
    const overlapsHorizontally = floatRight > taskRect.left + 4 && floatLeft < taskRect.right - 4
    if (overlapsHorizontally) {
      const clearanceTop = Math.max(0, Math.ceil(taskRect.bottom + 8 - layerBox.top))
      if (clearanceTop > effectiveY) {
        effectiveY = Math.min(clearanceTop, Math.max(0, bottom - 200))
        const availableHeight = Math.max(180, bottom - effectiveY - 8)
        effectiveHeight = Math.min(baseRect.height, availableHeight)
      }
    }
  }
  return (
    <Rnd
      className="pointer-events-auto"
      bounds="parent"
      size={{ width: baseRect.width, height: effectiveHeight }}
      position={{ x: baseRect.x, y: effectiveY }}
      minWidth={Math.min(FLOAT_MIN.width, area.width)}
      minHeight={Math.min(FLOAT_MIN.height, effectiveHeight, area.height)}
      dragHandleClassName={DRAG_HANDLE}
      cancel={`${FORM_CONTROL_SELECTOR}, button, [role='menu'], [role='group'], [role='radiogroup']`}
      onDragStop={(_event, data) => setFloatRect(surface, { ...baseRect, x: data.x, y: data.y })}
      onResizeStop={(_event, _direction, element, _delta, position) => setFloatRect(surface, {
        x: position.x, y: position.y, width: element.offsetWidth, height: element.offsetHeight,
      })}
    >
      <section
        className="relative size-full overflow-hidden rounded-nomi-lg bg-nomi-paper shadow-nomi-lg ring-1 ring-nomi-line [&_[data-v4-panel]]:rounded-none [&_[data-v4-panel]]:ring-0"
        aria-label={t('appShell.agent.floatAria')}
        data-agent-float={surface}
        data-board="agent.float.clean-chrome"
      >
        {children}
      </section>
    </Rnd>
  )
}

/**
 * 摆面板。`dockTarget` 是工作区给的右栏（只有停靠形态用它）；`layerTarget` 是工作区给的浮层位
 * （浮窗的坐标系，生成页 = 画布那一格）；没给就用整块内容区（本组件自己那一层）。
 */
export function ShellAgentHost({
  surface,
  dockTarget,
  layerTarget,
  cornerTarget,
  agent,
}: {
  surface: AgentFormSurface
  dockTarget: HTMLDivElement | null
  layerTarget?: HTMLDivElement | null
  cornerTarget?: HTMLDivElement | null
  agent: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const form = useShownForm(surface)
  const entry = useNomiEntry(surface)
  // 正聊着切到画布，对话跟过来。画出来之前就定好，画布不会先铺满再让开。
  const leaving = React.useRef(surface)
  React.useLayoutEffect(() => {
    const from = leaving.current
    leaving.current = surface
    if (surface === 'generation' && from !== surface) carryAgentToCanvas(from, useResidentActivityStore.getState().talking)
  }, [surface])
  const handleCollapsedCapsuleClick = React.useCallback(() => {
    if (modalInputLayerCovers(document.body)) return
    openAgent(surface)
    requestResidentComposerFocus()
  }, [surface])
  const narrow = useAgentNarrow(surface) && surface !== 'preview'
  const narrowMotion = useAgentNarrowMotion(surface)
  const restoring = narrowMotion === 'restore'
  const [ownLayer, setOwnLayer] = React.useState<HTMLDivElement | null>(null)
  const [hidden, setHidden] = React.useState<HTMLDivElement | null>(null)
  const layer = layerTarget ?? ownLayer
  const area = useAreaSize(layer)

  // 「面板占不占位」是显示态 projectAgentDockCollapsed（助手读布局时右边那张卡开没开读它）。
  // 形态是它的写入者：collapsed ⇔ 收起。单向驱动；这是挂载 / 切页 / 窗口变化时的显示同步，**不让项目落盘**——
  // setProjectAgentDockCollapsed 在布局登记表里是 display 层，结构上碰不到落盘那份（跟机器走，2026-11-13）。
  React.useEffect(() => {
    const store = useWorkbenchStore.getState()
    const collapsed = form === 'collapsed'
    if (store.projectAgentDockCollapsed !== collapsed) store.setProjectAgentDockCollapsed(collapsed)
  }, [form])
  // 别处叫回面板（任务中心「定位到制作」、助手自己改布局）：人要 Nomi 出来 = 打开（回到这一页上次选的摆法）。
  // 看的是「叫回」计数（agentRecallNonce），不是 projectAgentDockCollapsed 的翻转：重开项目时那个投影会被还原 / 重置翻一下，
  // 按翻转去猜，面板就会在用户什么也没点时自己弹成浮窗（评测 j5 重开项目后浮窗盖住生成钮）。
  React.useEffect(() => useWorkbenchStore.subscribe((state) => state.agentRecallNonce, () => {
    if (shownForm(surface) === 'collapsed') openAgent(surface)
  }), [surface])
  // 外壳唯一的窄窗判断（narrow.one-threshold）：一条 matchMedia，跨阈值才回调（拖窗过程中不逐帧算）。
  // 挂载时那次对齐不算「跨过」，不播收拢。
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(NARROW_TIER_QUERY)
    setAgentWindowNarrow(query.matches, { animate: false })
    const onChange = (event: MediaQueryListEvent) => setAgentWindowNarrow(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  // 跨阈值的过渡只播这一次：到点就清。不靠 animationend——减弱动效 / 这一页不是停靠时没有元素在播，
  // 留着的标记会让之后某次手动停靠凭空再播一遍。
  React.useEffect(() => {
    if (!narrowMotion) return undefined
    const timer = window.setTimeout(() => clearAgentNarrowMotion(surface), NARROW_MOTION_CLEAR_MS)
    return () => window.clearTimeout(timer)
  }, [narrowMotion, surface])
  // Mod+J：打开并聚焦输入框（代替被删掉的那条常驻输入条）。Mod+\：收起 / 展开 Nomi（快捷键表原话）——开着就收起，
  // 收着就打开到上次选的摆法，和点顶栏 Nomi 入口同一个动作（用户 2026-11-14「收起再打开回到上次选的」）；选停靠 / 浮窗只在形态切换和菜单里。
  // 聚焦只发请求，由输入框的主人自己落焦点（residentComposerFocus）——外壳不在页面里找输入框。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      // 整窗模态开着时不叫面板，也不把焦点抢出模态；灯箱只盖画布那一格，不算。
      if (modalInputLayerCovers(document.body)) return
      const shown = shownForm(surface)
      if (event.key.toLowerCase() === 'j') {
        event.preventDefault()
        if (shown === 'collapsed') openAgent(surface)
        requestResidentComposerFocus()
      } else if (event.key === '\\') {
        event.preventDefault()
        if (shown === 'collapsed') openAgent(surface)
        else collapseAgent(surface)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [surface])

  // E2E 专用桥（同 TaskCenterButton / ProductionCanvasLandingHost 的既有写法）：仅当 localStorage['__nomiE2E']==='1'
  // 时把顶栏入口读的角标投影与形态 store 挂到 window，供零额度走查摆出入口各态截图（不跑真 Agent、不花钱）。生产从不置该标志。
  React.useEffect(() => {
    try {
      if (window.localStorage?.getItem('__nomiE2E') === '1') {
        const w = window as unknown as { __nomiResidentActivityStore?: unknown; __nomiAgentFormStore?: unknown; __nomiAgentForm?: unknown }
        w.__nomiResidentActivityStore = useResidentActivityStore
        // 走查读浮窗位置用 store 本身；读「此刻显示的形态」只经唯一读函数，种存档走真动作。
        w.__nomiAgentFormStore = useAgentFormStore
        w.__nomiAgentForm = { shownForm, openAgent, collapseAgent, chooseAgentPlacement }
      }
    } catch {
      // localStorage 不可用 → 跳过
    }
  }, [])

  const [dockDragHintVisible, setDockDragHintVisible] = React.useState(false)
  const dockDragHintTriggeredRef = React.useRef(false)
  const handleDockedHeaderDragAttempt = React.useCallback(() => {
    if (shownForm(surface) !== 'dock') return
    if (dockDragHintTriggeredRef.current || hasSeenDockDragHint()) return
    dockDragHintTriggeredRef.current = true
    markDockDragHintSeen()
    setDockDragHintVisible(true)
  }, [surface])
  const dismissDockDragHint = React.useCallback(() => {
    setDockDragHintVisible(false)
  }, [])
  React.useEffect(() => {
    if (form !== 'dock') setDockDragHintVisible(false)
  }, [form])
  React.useEffect(() => {
    if (!dockDragHintVisible) return undefined
    const timer = globalThis.setTimeout(() => setDockDragHintVisible(false), DOCK_HEADER_DRAG_HINT_DURATION_MS)
    return () => globalThis.clearTimeout(timer)
  }, [dockDragHintVisible])

  const slot = React.useMemo<AgentPanelHeaderSlot>(() => ({
    collapsed: form === 'collapsed',
    actions: <FormSwitch surface={surface} form={form} />,
    menuItems: [
      { id: 'form-collapse', label: t('appShell.agent.toCollapse'), onSelect: () => collapseAgent(surface) },
      { id: 'form-float', label: t('appShell.agent.toFloat'), onSelect: () => chooseAgentPlacement(surface, 'float') },
      narrow
        ? { id: 'form-dock', label: t('appShell.agent.toDock'), disabled: true, disabledReason: t('appShell.agent.dockNarrow', { width: NARROW_TIER_WIDTH }), onSelect: () => undefined }
        : { id: 'form-dock', label: t('appShell.agent.toDock'), onSelect: () => chooseAgentPlacement(surface, 'dock') },
    ],
    ...(form === 'float' ? { dragHandleClassName: cn(DRAG_HANDLE, 'cursor-move') } : {}),
    ...(form === 'dock' ? {
      onDockedHeaderDragAttempt: handleDockedHeaderDragAttempt,
      ...(dockDragHintVisible ? {
        dockDragHint: {
          text: t('appShell.agent.dockDragHint'),
          dismissLabel: t('agentPanelV4.dismissError'),
          onDismiss: dismissDockDragHint,
        },
      } : {}),
    } : {}),
  }), [dismissDockDragHint, dockDragHintVisible, form, handleDockedHeaderDragAttempt, narrow, surface, t])
  // 面板只挂**一棵**稳定的 React 树（react-reverse-portal：InPortal 渲染一次，OutPortal 决定它的 DOM 落在哪）。
  // 三形态切换只是把同一个 DOM 节点挪到停靠栏 / 浮窗 / 隐藏容器，不卸载重挂——待确认卡的勾选与折叠、滚动、
  // 历史分页、线程菜单、草稿都留在原地（#1136 评审阻断 1：此前每种形态 portal 到不同容器，切一次就整棵重挂）。
  const [panelNode] = React.useState<HtmlPortalNode>(() => createHtmlPortalNode({
    attributes: { style: 'display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0', 'data-agent-portal': 'true' },
  }))
  const panelOut = <OutPortal node={panelNode} />
  const floating = form === 'float' ? <AgentFloat surface={surface} area={area} layerNode={layer}>{panelOut}</AgentFloat> : null
  const capsuleTarget = cornerTarget ?? layerTarget
  const showCollapsedCapsule = form === 'collapsed' && surface !== 'storyboard'
  // 收起入口：纸人从这一块的下边后面探头（BrandFigure 板 figure.peek），站在右边就看左。旁边那句话只在做事和等人时有，窄窗只留等人那句；点哪儿都是打开。
  const waiting = entry.look.status === 'needs-confirm'
  // 剪辑页它站在播放那排右边，那排没有放话的地方：在做事只看姿势，等人那句放到它头上。
  const inPlayRow = surface === 'preview'
  const says = waiting || (entry.look.status === 'running' && !narrow && !inPlayRow)
  const collapsedCapsule = showCollapsedCapsule ? (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <BarTooltip label={entry.label} side="top" align="end">
        <WorkbenchButton
          variant="text"
          onClick={handleCollapsedCapsuleClick}
          aria-label={entry.label}
          data-shell-agent-collapsed-capsule=""
          {...{ [BOTTOM_DOCK_ATTR]: cornerTarget ? 'true' : undefined }}
          data-status={entry.look.status}
          data-pending={entry.pendingCount}
          style={inPlayRow ? { minHeight: resolveBrandFigureSize('editCorner').height } : undefined}
          className={cn(
            'pointer-events-auto flex h-auto items-end gap-2 border-0 bg-transparent p-0 hover:bg-transparent',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            cornerTarget ? 'relative' : 'absolute bottom-0 right-3',
          )}
        >
          {says ? (
            <span
              className={cn(
                'flex h-9 max-w-[288px] items-center rounded-nomi px-3.5 text-body-sm font-medium shadow-nomi-sm',
                inPlayRow ? 'absolute bottom-full right-0 mb-2 w-max' : 'mb-4',
                waiting ? 'bg-nomi-ink text-nomi-paper' : 'bg-nomi-paper text-nomi-ink ring-1 ring-nomi-line',
              )}
              data-shell-agent-says={entry.look.status}
            >
              <span className="truncate">{entry.says}</span>
            </span>
          ) : null}
          <NomiAgentFigure place={inPlayRow ? 'editCorner' : 'corner'} pose={entry.look.status} facing="left" />
        </WorkbenchButton>
      </BarTooltip>
    </TooltipProvider>
  ) : null
  return (
    <div ref={setOwnLayer} className="pointer-events-none absolute inset-0 z-[60]" data-shell-agent-layer data-agent-form={form} data-board="agent.dock-default">
      <InPortal node={panelNode}>
        <AgentPanelHeaderSlotContext.Provider value={slot}>{agent}</AgentPanelHeaderSlotContext.Provider>
      </InPortal>
      {/* 收起：同一棵面板挪进看不见的容器（回执效果、计划预览、角标投影照常跑），点顶栏入口再挪回来。 */}
      <div ref={setHidden} hidden />
      {form === 'dock' && dockTarget ? createPortal(
        // 拉宽跨回阈值：停靠栏里的面板从右侧展回来（只播一次，减弱动效直接出现）。
        <div
          className={cn('flex size-full min-h-0 min-w-0 flex-col', restoring && 'motion-safe:animate-nomi-agent-dock-in')}
          data-agent-dock-motion={restoring ? 'restore' : undefined}
        >
          {panelOut}
        </div>,
        dockTarget,
      ) : null}
      {form === 'collapsed' && hidden ? createPortal(panelOut, hidden) : null}
      {collapsedCapsule ? (capsuleTarget ? createPortal(collapsedCapsule, capsuleTarget) : collapsedCapsule) : null}
      {/* 浮窗一律 createPortal 进浮层位（工作区给的，没给就是外壳自己这一层），两页同一条路：
          面板住在 InPortal 里，React 树上它不在 Rnd 之下，头部的 onMouseDown 本来冒不到 react-draggable；
          只有 Rnd 自己也是 portal 子树时，React 才会按 DOM 挂点（OutPortal 的占位 div）把事件再投一遍进 Rnd。
          以前只有生成页给了浮层位 → 生成页能拖、创作页头部拖不动（2026-12-13 F6-B）。 */}
      {layer ? createPortal(floating, layer) : null}
    </div>
  )
}
