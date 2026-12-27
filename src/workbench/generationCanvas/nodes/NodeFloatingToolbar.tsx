import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconInfoCircle, IconCopy, IconTimeline } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { toolbarButtonClass } from './toolbarButtonClass'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { computePosition, platform as floatingDomPlatform, shift, size, type Platform, type Rect } from '@floating-ui/dom'
import { useViewport } from '@xyflow/react'
import { useCanvasBottomDockRects } from '../reactFlow/useCanvasBottomDockRects'
import { resolveUsableBottomAboveDocks } from '../../generation/workspaceBottomDocks'
import { logRendererCrash } from '../../../desktop/rendererLog'
import { canDragGenerationNodeToTimeline } from '../model/timelineDragAffordance'
import { ICON_TIERS } from '../../../design'
import { useNodeStageHost } from './nodeStageHostContext'
import { useToolbarTimelineAction } from './toolbarTimelineAction'

// 节点浮动工具栏的**单一共享实现**（P1 收口）：图片编辑 / 视频抽帧 / 全景 / 下载三+条以前是三份
// 几乎一字不差的拷贝、且各自带一堆 token 违规（rgba 硬编码 / gap-[7px] / 图标 16/1.8…）。这里一次性
// 做成 token 合规的容器 + 按钮原子，所有浮条改用它。规范见 docs/design/nomi-design-system.md §2/§6。
//
// 几何：浮在节点正上方、反向缩放抵消画布 zoom（恒定屏幕尺寸，缩放也看得清），transform-origin 贴节点底边。

const ICON = ICON_TIERS.tool

/** 浮条离舞台边缘至少留多少屏幕像素。 */
const FLOATING_TOOLBAR_EDGE = 8
/** 舞台再窄，浮条也至少这么宽（屏幕像素），再窄就让它被裁。 */
const FLOATING_TOOLBAR_MIN_WIDTH = 240
/**
 * 低于这个变化量（屏幕像素）就算收敛：不再 setState。
 * 必须大于取整布局宽带来的 ~1px 净缩放噪声，避免折行时循环更新（React #185）。
 */
const FLOATING_TOOLBAR_SETTLE_PX = 2

type ScreenRect = { left: number; right: number; top: number; bottom: number; width: number }

export type FloatingToolbarPlacement = {
  /** 水平位移（本地单位；外壳按 `translate(shiftX / zoom)` 施加，屏幕上 = shiftX × 净缩放）。 */
  shiftX: number
  shiftY: number
  /** 本地像素的最大宽度；`undefined` = 还没量过。 */
  maxWidth: number | undefined
}

const TOOLBAR_SCREEN_PLATFORM: Platform = {
  ...floatingDomPlatform,
  getElementRects: ({ reference, floating }) => {
    const refRect = reference.getBoundingClientRect()
    const floatRect = floating.getBoundingClientRect()
    return {
      reference: { x: refRect.left, y: refRect.top, width: refRect.width, height: refRect.height },
      floating: { x: 0, y: 0, width: floatRect.width, height: floatRect.height },
    }
  },
  getDimensions: (element) => {
    const rect = element.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  },
  getClippingRect: ({ boundary }) => boundary as Rect,
  convertOffsetParentRelativeRectToViewportRelativeRect: ({ rect }) => rect,
  getDocumentElement: () => ({} as HTMLElement),
  getOffsetParent: () => ({} as Element),
  isElement: () => false,
  isRTL: () => false,
  getScale: () => ({ x: 1, y: 1 }),
}

/**
 * 一次测量 → 下一份摆放；返回 `null` 表示已经收敛，不许再 setState。
 *
 * 边界夹取（四边 + 宽浮条左对齐）与居中对称限宽统一委托 `@floating-ui/dom` 的
 * `computePosition` + `shift` + `size`；净缩放从 DOM 实测（`rect.width / layoutWidth`），
 * 还原自然位置后再按净缩放换算回本地位移，确保任意画布 zoom 与滞后帧下三次提交内收敛为不动点。
 */
// eslint-disable-next-line react-refresh/only-export-components -- 浮条位置唯一 owner（canvas.floating-toolbar-update-loop）
export async function computeFloatingToolbarPlacement(input: {
  rect: ScreenRect
  layoutWidth: number
  stage: ScreenRect
  applied: FloatingToolbarPlacement
  centerOnNode?: boolean
}): Promise<FloatingToolbarPlacement | null> {
  const { rect, layoutWidth, stage, applied, centerOnNode } = input
  if (!(rect.width > 0) || !(layoutWidth > 0)) return null
  const scale = rect.width / layoutWidth
  if (!Number.isFinite(scale) || scale <= 0) return null

  const naturalLeft = rect.left - applied.shiftX * scale
  const naturalTop = rect.top - applied.shiftY * scale
  const naturalWidth = rect.width
  const naturalHeight = rect.bottom - rect.top
  const naturalCenterX = naturalLeft + naturalWidth / 2
  const boundary: Rect = {
    x: stage.left,
    y: stage.top,
    width: Math.max(0, stage.right - stage.left),
    height: Math.max(0, stage.bottom - stage.top),
  }

  const reference = {
    getBoundingClientRect: () => ({
      x: naturalCenterX, y: naturalTop, left: naturalCenterX, right: naturalCenterX,
      top: naturalTop, bottom: naturalTop, width: 0, height: 0,
    }),
  }
  const floating = {
    getBoundingClientRect: () => ({
      x: 0, y: 0, left: 0, right: naturalWidth, top: 0, bottom: naturalHeight,
      width: naturalWidth, height: naturalHeight,
    }),
  } as unknown as HTMLElement

  let availableWidth = boundary.width - 2 * FLOATING_TOOLBAR_EDGE
  const shiftOpts = { boundary, padding: FLOATING_TOOLBAR_EDGE, crossAxis: true }
  const sizeMiddleware = size({
    boundary,
    padding: FLOATING_TOOLBAR_EDGE,
    apply({ availableWidth: nextAvailable }) {
      availableWidth = nextAvailable
    },
  })

  const { x, y } = await computePosition(reference, floating, {
    placement: 'bottom',
    strategy: 'fixed',
    platform: TOOLBAR_SCREEN_PLATFORM,
    middleware: centerOnNode
      ? [sizeMiddleware, shift(() => ({ ...shiftOpts, mainAxis: availableWidth < FLOATING_TOOLBAR_MIN_WIDTH }))]
      : [shift({ ...shiftOpts, mainAxis: true }), sizeMiddleware],
  })

  const limit = Math.max(FLOATING_TOOLBAR_MIN_WIDTH, Math.floor(availableWidth)) / scale
  const maxWidthChanged = applied.maxWidth === undefined || Math.abs(limit - applied.maxWidth) * scale > FLOATING_TOOLBAR_SETTLE_PX
  const rawShiftX = (x - naturalLeft) / scale
  const rawShiftY = (y - naturalTop) / scale
  const shiftXChanged = Math.abs(rawShiftX - applied.shiftX) * scale > FLOATING_TOOLBAR_SETTLE_PX
  const shiftYChanged = Math.abs(rawShiftY - applied.shiftY) * scale > FLOATING_TOOLBAR_SETTLE_PX
  if (!maxWidthChanged && !shiftXChanged && !shiftYChanged) return null
  return {
    maxWidth: maxWidthChanged ? limit : applied.maxWidth,
    shiftX: shiftXChanged ? rawShiftX : applied.shiftX,
    shiftY: shiftYChanged ? rawShiftY : applied.shiftY,
  }
}

/**
 * 浮条外壳：定位 + 反向缩放 + token 合规容器。
 *
 * `nodeId` 必填（不是可选）：它决定尾部那颗「加到时间轴」按钮挂在哪个节点上，每条浮条都得答一次，
 * 写成可选，下一条浮条忘了传就是静默少一颗按钮——让编译器拦，别留给走查。
 * `null` 是合法的一档：手艺产物浮条挂的不是生成节点，没有时间轴按钮。
 */
type FloatingToolbarShellProps = { ariaLabel: string; nodeId: string | null; dataBoard?: string; children: React.ReactNode; side?: 'above' | 'below'; centerOnNode?: boolean; avoidBottomDocks?: boolean; toolbarRef?: React.RefObject<HTMLDivElement | null> }

export function FloatingToolbarShell(props: FloatingToolbarShellProps): JSX.Element {
  const host = useNodeStageHost()
  return (
    <FloatingToolbarBoundary label={props.ariaLabel}>
      {host === 'list-detail' ? <InlineStageToolbarFrame {...props} /> : <FloatingToolbarFrame {...props} />}
    </FloatingToolbarBoundary>
  )
}

/**
 * 列表大详情宿主下的浮条外壳：**不画框**——画面与生成框之间只留一行轻按钮（A1 拍板：中轴零按钮堆）。
 * 「加到时间轴」不在这里追加：列表里它住顶栏（见 `NodeDetailActionsMenu`），同一个动作只一个家。
 */
function InlineStageToolbarFrame({ ariaLabel, dataBoard, children, toolbarRef }: FloatingToolbarShellProps): JSX.Element {
  return (
    <div
      ref={(element) => { if (toolbarRef) toolbarRef.current = element }}
      className="inline-flex max-w-full flex-wrap items-center justify-end gap-0.5"
      data-node-floating-toolbar="true"
      data-board={dataBoard}
      data-node-stage-inline-toolbar="true"
      role="toolbar"
      aria-label={ariaLabel}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}

/**
 * 浮条的故障隔离：浮条是挂在节点上的附件，它渲染出错只该让这一条浮条消失，不该把整块画布带崩——
 * 画布外层只有「React Flow 画布」那一个 chunk 边界，节点里任何渲染错都会冒到那里，整块画布换成「加载失败」
 * （2026-10-06 浮条测量无限更新就是这样把画布带走的）。不吞：照样写进渲染层崩溃日志，并在原处留
 * `data-floating-toolbar-failed` 记号给走查断言；
 * 浮条只在选中时挂载，取消选中再选中就是一次干净的重试。
 */
class FloatingToolbarBoundary extends React.Component<{ label: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logRendererCrash('floating-toolbar-boundary', error, info.componentStack, { boundary: this.props.label })
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children
    // 留一个看不见的记号：走查 / 验收能当场认出「浮条被兜底藏了」，而不是只看到「浮条没出现」去猜
    // （2026-10-07 CI 画布验收就是这样被骗了一轮：测量环转到 #185，兜底静默吞掉，验收只报找不到浮条）。
    return <span hidden data-floating-toolbar-failed={this.props.label} />
  }
}

function FloatingToolbarFrame({ ariaLabel, nodeId, dataBoard, children, side = 'above', centerOnNode, avoidBottomDocks = false, toolbarRef }: FloatingToolbarShellProps): JSX.Element {
  // 反向缩放用的必须是**此刻贴在 DOM 上的那个缩放**——React Flow 的 transform（唯一真相，见 canvasViewportScale）。
  // 不许读 workbenchStore 里「记住的视角」：那份只在手势 / 动画结束时才写，打开项目摆全貌那一刻还停在 1，
  // 和屏幕上的 2.1 倍差出一倍多，下面的测量环就是被它带进无限更新的（React #185，整块画布崩）。
  // 订的是**整个视口**（平移 + 缩放，框架自带 useViewport 按 x/y/zoom 浅比较），不只是缩放：浮条的屏幕位置随平移变，
  // 平移完不重渲就不重量，贴边时会停在旧位置被舞台裁掉（2026-10-07 CI 画布验收「节点贴左边」抓到；
  // 旧代码靠订 categoryViewports 整个对象、平移结束换新对象才顺带重渲，是碰巧的）。浮条只在单选时挂一条，每帧多量一次可以接受。
  const { zoom: canvasZoom } = useViewport()
  const shellRef = React.useRef<HTMLDivElement>(null)
  const stageRef = React.useRef<HTMLElement | null>(null)
  const docks = useCanvasBottomDockRects(stageRef, avoidBottomDocks)
  // 浮条整条留在可见画布里（上下左右夹住，让开右侧面板 / 顶栏）；舞台太窄就限宽折行。
  // 位移与宽度由 @floating-ui/dom（computePosition + shift + size）算，一次测量就是不动点。
  const [placement, setPlacement] = React.useState<FloatingToolbarPlacement>({ shiftX: 0, shiftY: 0, maxWidth: undefined })
  // 窗口 / 面板拖宽拖窄时舞台尺寸变了，但 React 不一定重渲：舞台一变就推一次渲染，让下面那次测量重新跑。
  const [, setStageTick] = React.useState(0)
  React.useEffect(() => {
    const stage = shellRef.current?.closest<HTMLElement>('.generation-canvas-v2__stage')
    if (!stage || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setStageTick((tick) => tick + 1))
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])
  // 刻意不写依赖：画布平移、缩放、节点落位、窗口缩放都会改浮条的屏幕位置，每次渲染后量一次最省心
  // （平移 / 缩放由上面的 useViewport 推渲染，舞台尺寸由 ResizeObserver 推，节点落位由节点自己重渲推）；
  // computeFloatingToolbarPlacement 返回 null 就是已收敛——同一帧至多三次提交。
  React.useLayoutEffect(() => {
    const shell = shellRef.current
    const stage = shell?.closest<HTMLElement>('.generation-canvas-v2__stage')
    if (!shell || !stage) return
    const rect = shell.getBoundingClientRect()
    const stageRect = stage.getBoundingClientRect()
    const usableBottom = avoidBottomDocks ? stageRect.top + resolveUsableBottomAboveDocks({
      viewport: { top: 0, bottom: stageRect.height },
      span: { left: rect.left - stageRect.left, right: rect.right - stageRect.left },
      docks,
    }) : stageRect.bottom
    let cancelled = false
    void computeFloatingToolbarPlacement({
      rect,
      // 带小数的布局宽（border-box，不含 transform）：offsetWidth 取整，净缩放会带噪声。
      layoutWidth: Number.parseFloat(getComputedStyle(shell).width),
      stage: { left: stageRect.left, right: stageRect.right, top: stageRect.top, width: stageRect.width, bottom: usableBottom },
      applied: placement,
      centerOnNode,
    }).then((next) => {
      if (!cancelled && next) setPlacement(next)
    })
    return () => { cancelled = true }
  })
  const zoom = canvasZoom || 1
  return (
    <div
      ref={(element) => { shellRef.current = element; stageRef.current = element?.closest<HTMLElement>('.generation-canvas-v2__stage') ?? null; if (toolbarRef) toolbarRef.current = element }}
      className={cn(
        'nodrag generation-canvas-react-flow__no-pan',
        'absolute left-1/2 z-[12]',
        side === 'below' ? 'top-[calc(100%+8px)]' : 'bottom-[calc(100%+40px)] group-has-[[data-node-inline-status]_[data-generation-status]]/node:bottom-[calc(100%+72px)]',
        'inline-flex w-max flex-wrap items-center justify-center gap-1 min-h-9 px-1.5 py-1',
        'border border-nomi-line rounded-nomi',
        'bg-nomi-paper shadow-nomi-md',
        // 画布上**任何**节点被拖动时隐身（用户 2026-08-08 提、08-09 扩到全画布）：工具条跟着飞、
        // 或杵在原地看着别人被拖走，都脏。用 visibility 不卸载——松手要原样回来，也不丢按钮忙态。
        // 状态源见 canvasDraggingFlag（stage 上的 data-dragging）。
        'group-data-[dragging=true]/canvas:invisible',
      )}
      data-node-floating-toolbar="true"
      data-board={dataBoard}
      style={{ maxWidth: placement.maxWidth, transform: `translate(${placement.shiftX / zoom}px, ${placement.shiftY / zoom}px) translateX(-50%) scale(${1 / zoom})`, transformOrigin: side === 'below' ? 'top center' : 'bottom center' }}
      role="toolbar"
      aria-label={ariaLabel}
      onPointerDown={(event) => event.stopPropagation()}
      // 浮条里的点击不是「点这个节点」：菜单是 portal，但 React 合成事件沿组件树冒泡，不拦就会一路冒到 React Flow 的
      // 节点 onClick，把选中改回这个节点——「拆解 ▾ → 镜头表」刚选中新表，同一下点击又把视频选回来（2026-10-18 走查）。
      onClick={(event) => event.stopPropagation()}
    >
      {children}
      {nodeId ? <ToolbarTimelineButton nodeId={nodeId} /> : null}
    </div>
  )
}

type ToolbarButtonProps = {
  icon: React.ReactNode
  label?: string
  accent?: boolean
  disabled?: boolean
  ariaBusy?: boolean
  title?: string
  ariaLabel?: string
  className?: string
  /** 走查 / 单测按它找这颗钮（`data-toolbar-action`），不靠文案。 */
  actionId?: string
  onClick?: (event: React.MouseEvent) => void
  draggable?: boolean
  onDragStart?: (event: React.DragEvent<HTMLButtonElement>) => void
}

/** 带文字的工具栏按钮（定妆 / 裁剪 / 下载 / 抽首帧…）。 */
export function ToolbarButton({ icon, label, accent, disabled, ariaBusy, title, ariaLabel, className, actionId, onClick }: ToolbarButtonProps): JSX.Element {
  return (
    <button
      type="button"
      data-toolbar-action={actionId}
      className={cn(toolbarButtonClass(accent), 'gap-1.5 px-2.5', accent && 'font-medium', className)}
      title={title}
      aria-label={ariaLabel ?? label}
      aria-busy={ariaBusy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      {label ? <span>{label}</span> : null}
    </button>
  )
}

/** 仅图标的工具栏按钮（方形）。 */
export function ToolbarIconButton({ icon, disabled, title, ariaLabel, actionId, dataBoard, onClick, draggable, onDragStart }: Omit<ToolbarButtonProps, 'label' | 'accent'> & { dataBoard?: string }): JSX.Element {
  return (
    <button
      type="button"
      data-toolbar-action={actionId}
      data-board={dataBoard}
      className={cn(toolbarButtonClass(false), 'w-7')}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
    >
      {icon}
    </button>
  )
}

/** 媒体工具栏共用一个入口；动作触发时重读主结果，不沿用渲染时的旧版本。 */
export function ToolbarTimelineButton({ nodeId, readOnly = false }: { nodeId: string; readOnly?: boolean }): JSX.Element | null {
  const action = useToolbarTimelineAction(nodeId, readOnly)
  if (!action) return null
  return <ToolbarIconButton
    icon={<IconTimeline size={ICON.size} stroke={ICON.stroke} />}
    actionId="add-to-timeline"
    ariaLabel={action.label}
    title={action.label}
    draggable
    onClick={action.onClick}
    onDragStart={action.onDragStart}
  />
}

/**
 * 悬停 / 多选时的拖入把手（用户 2026-10-12 拍板「悬停也能拖」）：浮条只在单选时出现，未选中和多选的节点
 * 靠它直接拖进时间轴；不常驻，悬停或聚焦节点才显出来。复用 ToolbarTimelineButton（同一个拖拽载荷与点击入口，
 * 不另写一套）。单选且浮条在场时由 `group-has` 藏掉，免得同一动作出现两处。
 * 隐藏时 pointer-events-none，悬停节点后才开启。把手整个在节点**外**（上边缘正上方，底边与节点上边缘贴齐，指针从节点滑上去不断悬停）：
 * 节点本体的每一点都不被它占，点选 / 框选 / 拖动 / 走查找点都碰不到它；放在节点内会在鼠标移到那一点时抢走点击（CI 走查「两版卡没选中」）。
 */
export function NodeHoverTimelineHandle({ nodeId, readOnly = false }: { nodeId: string; readOnly?: boolean }): JSX.Element | null {
  const node = useGenerationCanvasStore((state) => selectCanvasNodeById(state, nodeId))
  if (!node || !canDragGenerationNodeToTimeline(node, { readOnly })) return null
  return (
    <div
      className={cn(
        'nodrag generation-canvas-react-flow__no-pan',
        'absolute bottom-full right-2 z-[9] inline-flex items-center',
        'rounded-nomi border border-nomi-line bg-nomi-paper shadow-nomi-sm',
        'pointer-events-none opacity-0 transition-opacity duration-nomi-fast ease-nomi-fast',
        'group-hover/node:pointer-events-auto group-hover/node:opacity-100 group-focus-within/node:pointer-events-auto group-focus-within/node:opacity-100',
        'group-has-[[data-node-floating-toolbar]]/node:hidden group-data-[dragging=true]/canvas:invisible',
      )}
      data-node-timeline-hover-handle="true"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <ToolbarTimelineButton nodeId={nodeId} readOnly={readOnly} />
    </div>
  )
}

/** 竖分隔线。 */
export function ToolbarDivider(): JSX.Element {
  return <span className="w-px h-5 bg-nomi-line" aria-hidden />
}

/**
 * 「生成记录」按钮。原先住在卡片右上角，是 `bg-nomi-paper/[0.82]` 半透明**常驻**盖在图上的
 * （条件是 hasResult，跟选中/hover 无关）——设计系统 §1.5：动作不许压在内容上。
 * 2026-08-04 迁进浮动工具栏的「看和拿」组：工具栏浮在卡片**上方**，不遮画面。
 *
 * ⚠️ 这条工具栏是「**选中**才出」，不是「hover 才出」——门是
 * `selected && !isMultiSelectActive && !readOnly`（见 BaseGenerationNode）。
 * 光把鼠标移上去不出现，得单击选中节点。最初这里写的是「hover 浮条」，
 * 2026-08-04 对着渲染条件复核时改正——注释写错会让下一个人按错的前提做判断。
 *
 * 它是 ProvenancePanel 的**唯一入口**，所以只能搬不能删。一份定义、**四处**复用：
 * 图片与图编辑（同一条 ImageQuickActionsToolbar）/ 视频（NodeVideoFrameToolbar）/
 * 全景（BaseGenerationNode）/ 其余结果（NodeResultDownloadButton）。不留近似拷贝（P1）。
 */
export function ToolbarProvenanceButton({ onOpen }: { onOpen: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <ToolbarIconButton
      icon={<IconInfoCircle size={ICON.size} stroke={ICON.stroke} />}
      title={t('generationCommon.provenance.actionTitle')}
      ariaLabel={t('generationCommon.provenance.view')}
      onClick={onOpen}
    />
  )
}

export function ToolbarDuplicateVariantButton({ nodeId }: { nodeId: string }): JSX.Element {
  const { t } = useTranslation()
  const duplicateAsVariant = useGenerationCanvasStore((state) => state.duplicateNodeForRegeneration)
  return (
    <ToolbarIconButton
      icon={<IconCopy size={ICON.size} stroke={ICON.stroke} />}
      title={t('generationCommon.node.duplicateVariant')}
      ariaLabel={t('generationCommon.node.duplicateVariant')}
      // 副本落在屏外时由画布边缘提示指路；不再替用户把画布挪过去（2026-09-25「程序不再主动平移画布」）。
      onClick={() => { duplicateAsVariant(nodeId) }}
    />
  )
}

// 「重拍这镜」按钮 2026-10-06 按用户拍板删除：对成功的镜头它和节点 ↑「再出一版」是同一件事，两个按钮分不清；
// 失败镜头的「重试」（NodeErrorReport → useProductionNodeRetry）走的仍是 reworkProductionShot，停下的批次照样能接着跑。

export function ToolbarVariantProvenanceActions({ nodeId, onOpenProvenance }: { nodeId: string; onOpenProvenance: () => void }): JSX.Element {
  return (
    <>
      <ToolbarDuplicateVariantButton nodeId={nodeId} />
      <ToolbarProvenanceButton onOpen={onOpenProvenance} />
    </>
  )
}

/** 工具栏内统一图标尺寸（U-2 统一 tool 档：16/2）。 */
export const TOOLBAR_ICON = ICON
