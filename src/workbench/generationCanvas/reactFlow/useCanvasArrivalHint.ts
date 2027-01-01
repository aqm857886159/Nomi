import React from 'react'
import { getViewportForBounds } from '@xyflow/react'
import { useWorkbenchStore } from '../../workbenchStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getUndoJournalGeneration } from '../events/canvasPatchHistory'
import { takePushedCards } from '../store/makeRoomForGrownResult'
import { arrivalBounds, composerOverflowSide, isNodeSeen, nextComposerWatch, nextUnseenArrivals, resolveArrivalHint, type ArrivalHint, type ComposerWatch } from '../components/canvasArrivalModel'
import { useCanvasChromeOcclusionController } from '../components/useCanvasChromeOcclusion'
import { CANVAS_MIN_ZOOM, fitPaddingFromRatio, type CanvasFitRect } from '../model/canvasFitBounds'
import { shouldMountGenerationComposer } from '../nodes/generationComposerVisibility'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import type { FocusViewRect } from './focusViewportRecovery'
import { composerMounted, composerScreenRect, editingBoundsFitInView, editingView, fitEditingBounds, selectedEditor, selectionRevealMode, stageView } from './selectionComposerViewport'

type FlowViewport = { x: number; y: number; zoom: number }

const noSubscription = () => () => {}
const notPaused = () => false

export function resolveArrivalViewport(input: {
  bounds: CanvasFitRect
  free: FocusViewRect
  maxZoom: number
  editor: Parameters<typeof fitEditingBounds>[2]
}): FlowViewport {
  const { bounds, free, maxZoom, editor } = input
  if (editor) return fitEditingBounds(bounds, free, editor, maxZoom)
  const fitted = getViewportForBounds(bounds, free.width, free.height, CANVAS_MIN_ZOOM, maxZoom, fitPaddingFromRatio(0.2))
  return { x: fitted.x + free.left, y: fitted.y + free.top, zoom: fitted.zoom }
}

/**
 * 画布边缘提示的宿主状态（纯逻辑在 components/canvasArrivalModel.ts）。
 *
 * 基线：「打开的是哪一张画布」用撤销日志的 generation 判（`getUndoJournalGeneration`：只在打开 / 切换 /
 * 清空画布时变）。它一变就重新登记全部节点当基线——打开项目时恢复出来的几十张卡不是「新到的」。
 *
 * 点提示 = 用户要它动：先切到那个分类（若不在），再用定位动画把那一批框进扣掉浮层后的自由区
 * （若包含当前唯一选中的节点，一并留出其生成框与顶部浮条空位，避免底栏压住左下角缩放条 / 底部工具条）；
 * 缩放不放大（只在装不下时缩小）。这是这个画布上仅有的几条「程序移动视口」之一，且只由这一次点击触发。
 *
 * 同一颗胶囊还管「生成框被挡」（判据与触发时刻见 canvasArrivalModel.ts `nextComposerWatch` / `composerOverflowSide`）：
 * 新到的节点没看见时说新节点；节点看得见、只是它的生成框伸出舞台被裁掉时说「生成面板在下方」，点了同样框过去。
 */
export function useCanvasArrivalHint(input: {
  ready: boolean
  allNodes: readonly GenerationCanvasNode[]
  activeCategoryId: string
  getViewport: () => FlowViewport
  viewportSettleVersion: number
  stageSize: { width: number; height: number }
  animateViewportTo: (zoom: number, offset: { x: number; y: number }, duration?: number) => void
  hostRef?: React.RefObject<HTMLDivElement | null>
}): { hint: ArrivalHint | null; goToArrivals: () => void } {
  const { ready, allNodes, activeCategoryId, getViewport, viewportSettleVersion, stageSize, animateViewportTo, hostRef } = input
  const setActiveCategoryId = useWorkbenchStore((state) => state.setActiveCategoryId)
  // 画布壳零选区重渲：不订阅 selectedNodeIds，而是在 useEffect 里按当前快照同步与命令式 subscribe 维护 composerWatchRef，
  // 仅当单选被解除且原先正挂着 composerHint 时才清掉本地 hint（其余点击 / 加选 / 框选 0 次重渲）。
  const readyRef = React.useRef(ready)
  readyRef.current = ready
  const allNodesRef = React.useRef(allNodes)
  allNodesRef.current = allNodes
  const composerWatchRef = React.useRef<ComposerWatch | null>(null)
  const [composerHint, setComposerHint] = React.useState<ArrivalHint | null>(null)
  // 刚盯上时生成框往往还没挂上：等它挂上再量（有期限，同 useSelectionComposerPan 等首帧的 500ms），不拿估高去判。
  const composerWaitRef = React.useRef(0)
  const [composerFrame, setComposerFrame] = React.useState(0)
  const baselineRef = React.useRef<{ generation: number; ids: Set<string>; width: number; height: number } | null>(null)
  const [unseen, setUnseen] = React.useState<string[]>([])
  const unseenRef = React.useRef(unseen)
  unseenRef.current = unseen
  // 动画、平移和缩放共用这份暂停状态。最后一个手势松开时可能没有新的视口帧，也要补判一次。
  const controller = useCanvasChromeOcclusionController()
  const paused = React.useSyncExternalStore(controller?.subscribe ?? noSubscription, controller?.isPaused ?? notPaused, notPaused)
  const visible = React.useMemo(() => {
    if (paused) return null
    const liveViewport = getViewport()
    return stageSize.width > 0 && stageSize.height > 0 && liveViewport.zoom > 0
      ? { x: -liveViewport.x / liveViewport.zoom, y: -liveViewport.y / liveViewport.zoom, width: stageSize.width / liveViewport.zoom, height: stageSize.height / liveViewport.zoom }
      : null
  // viewportSettleVersion triggers recompute cleanly only after pan/zoom/animation settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getViewport, paused, stageSize.height, stageSize.width, viewportSettleVersion])

  React.useEffect(() => {
    if (!ready) {
      baselineRef.current = null
      composerWatchRef.current = null
      setUnseen((previous) => (previous.length ? [] : previous))
      setComposerHint((previous) => (previous ? null : previous))
      return
    }
    const generation = getUndoJournalGeneration()
    const prior = baselineRef.current?.generation === generation ? baselineRef.current : null
    // 打开画布仍要登记基线。移动中保留上次的节点集合，停稳后一次比较这期间新增且仍在的卡。
    if (paused && prior) return
    const baseline = prior?.ids ?? null
    // 结果长高把看得见的卡挤出屏外：当它们是刚到的，用同一颗胶囊指过去。
    const pushedOut = new Set(takePushedCards().filter((node) => isNodeSeen(node, activeCategoryId, visible)).map((node) => node.id))
    const known = baseline && new Set([...baseline].filter((id) => !pushedOut.has(id)))
    const next = nextUnseenArrivals({ previousIds: known, unseen: baseline ? unseenRef.current : [], nodes: allNodes, activeCategoryId, visible })
    const storeState = useGenerationCanvasStore.getState()
    const selectedId = storeState.selectedNodeIds.length === 1 ? storeState.selectedNodeIds[0]! : null
    const selected = selectedId ? allNodes.find((node) => node.id === selectedId) ?? null : null
    // 拆解表也带来源边，但只挂自己的拆解栏，派生生成框的自动露出不会处理它。
    const arrivedUnrevealed = Boolean(selected && baseline && !baseline.has(selected.id)
      && (selected.kind === 'shot_table' || selectionRevealMode(selected.id, [], storeState.edges) === null))
    const previousWatch = prior ? composerWatchRef.current : null
    // 助手展开、时间轴抬高时，卡和选区都没变，原先露出的生成钮却可能被裁。只补查这一张，不替用户移画布。
    const lostRoom = Boolean(prior && visible && selected && previousWatch?.id === selected.id
      && (stageSize.width < prior.width || stageSize.height < prior.height) && shouldMountGenerationComposer(selected))
    composerWatchRef.current = nextComposerWatch(previousWatch, selected, arrivedUnrevealed || lostRoom)
    if (composerWatchRef.current?.armed && !(previousWatch?.armed && previousWatch.id === composerWatchRef.current.id)) {
      composerWaitRef.current = performance.now() + 500
    }
    baselineRef.current = { generation, ids: new Set(allNodes.map((node) => node.id)), width: stageSize.width, height: stageSize.height }
    setUnseen((previous) => (previous.length === next.length && previous.every((id, index) => id === next[index]) ? previous : next))
  }, [activeCategoryId, allNodes, paused, ready, stageSize.height, stageSize.width, visible])

  // 仅选区变化（nodes 未变）时同步 composerWatch：记录新单选节点的基准尺寸，换选 / 取消选中时撤防并清掉已有 composerHint。
  // nodes 同步变了（如新建并选中）则交给上面按 allNodes 触发的 effect，避免在 baseline 更新前抢跑。
  React.useEffect(() => useGenerationCanvasStore.subscribe((state, previous) => {
    if (state.selectedNodeIds === previous.selectedNodeIds) return
    if (!readyRef.current || state.nodes !== allNodesRef.current) return
    const nextSelectedId = state.selectedNodeIds.length === 1 ? state.selectedNodeIds[0]! : null
    if (nextSelectedId === (composerWatchRef.current?.id ?? null)) return
    const selected = nextSelectedId ? selectCanvasNodeById(state, nextSelectedId) ?? null : null
    composerWatchRef.current = nextComposerWatch(composerWatchRef.current, selected, false)
    if (!composerWatchRef.current?.armed) {
      setComposerHint((previousHint) => (previousHint ? null : previousHint))
    }
  }), [])

  // 生成框被裁：只在盯着的时候量（DOM：舞台 + 生成框真实高），看见了就放下，不再提示。
  // 判看不看得见用舞台矩形、不用扣掉停靠条的空地：停靠条给生成框让位（useCanvasChromeOcclusion），口径跟它走同一个主人。
  React.useEffect(() => {
    if (paused) return
    const watch = composerWatchRef.current
    const host = hostRef?.current ?? null
    const node = ready && watch?.armed && host ? allNodes.find((entry) => entry.id === watch.id) : undefined
    const viewport = getViewport()
    const editor = node && host && (node.categoryId || 'shots') === activeCategoryId && viewport.zoom > 0
      ? selectedEditor(host, node, viewport.zoom, 'arrival')
      : null
    if (host && node && (editor || node.kind === 'shot_table') && !composerMounted(host, node.id) && performance.now() < composerWaitRef.current) {
      const frame = requestAnimationFrame(() => setComposerFrame((tick) => tick + 1))
      return () => cancelAnimationFrame(frame)
    }
    const composerSide = editor && host ? composerOverflowSide(composerScreenRect(viewport, editor), stageView(host)) : null
    let cardTop = false
    if (!composerSide && host && editor && watch?.grewFromY !== undefined) {
      // 同一视口比较前后标题，仅在变高把它推过上沿、且点击后确实放得下时提示。生成框越界仍优先。
      const titleY = (nodeY: number) => (nodeY - (editor.above?.label ?? 0)) * viewport.zoom + viewport.y
      cardTop = titleY(watch.grewFromY) >= -0.5 && titleY(editor.node.y) < -0.5 &&
        editingBoundsFitInView(editor.node, editingView(host, editor), editor)
    }
    const side = composerSide ?? (cardTop ? 'up' : null)
    if (!side || !node) {
      if (watch) watch.armed = false
      setComposerHint((previous) => (previous ? null : previous))
      return
    }
    setComposerHint((previous) => (previous?.kind === 'composer' && previous.direction === side && previous.cardTop === cardTop && previous.nodeIds[0] === node.id
      ? previous
      : { kind: 'composer', direction: side, cardTop, deconstruct: node.kind === 'shot_table', count: 1, categoryId: activeCategoryId, nodeIds: [node.id] }))
  }, [activeCategoryId, allNodes, composerFrame, getViewport, hostRef, paused, ready, visible])

  const arrivalHint = React.useMemo(
    () => resolveArrivalHint({ unseen, nodes: allNodes, activeCategoryId, visible }),
    [activeCategoryId, allNodes, unseen, visible],
  )
  // 新节点没看见时先说新节点（它没看见，它的生成框自然也没看见）；一次只出一颗。
  const hint = paused ? null : arrivalHint ?? composerHint

  // 点提示时若要先切分类：等切过去（那个分类记住的视口已由画布同步写好）再动画过去。
  const pendingGoRef = React.useRef<{ categoryId: string; nodeIds: string[] } | null>(null)
  const animateToArrivals = React.useCallback((nodeIds: readonly string[]) => {
    const bounds = arrivalBounds(nodeIds, allNodes)
    if (!bounds || !(stageSize.width > 0 && stageSize.height > 0)) return
    const host = hostRef?.current ?? null
    const currentViewport = getViewport()
    const maxZoom = Math.max(CANVAS_MIN_ZOOM, currentViewport.zoom || 1)
    const selectedIds = useGenerationCanvasStore.getState().selectedNodeIds
    const selectedArrival = selectedIds.length === 1 && nodeIds.includes(selectedIds[0]!)
      ? allNodes.find((node) => node.id === selectedIds[0])
      : undefined
    const editor = host && selectedArrival ? selectedEditor(host, selectedArrival, currentViewport.zoom || 1, 'arrival') : null
    const free: FocusViewRect = host
      ? editingView(host, editor)
      : { left: 0, top: 0, width: stageSize.width, height: stageSize.height }
    const next = resolveArrivalViewport({ bounds, free, maxZoom, editor })
    if (![next.x, next.y, next.zoom].every(Number.isFinite)) return
    animateViewportTo(next.zoom, { x: next.x, y: next.y }, 220)
  }, [allNodes, animateViewportTo, getViewport, hostRef, stageSize.height, stageSize.width])

  React.useEffect(() => {
    const pending = pendingGoRef.current
    if (!pending || pending.categoryId !== activeCategoryId) return
    pendingGoRef.current = null
    animateToArrivals(pending.nodeIds)
  }, [activeCategoryId, animateToArrivals])

  const goToArrivals = React.useCallback(() => {
    if (!hint) return
    if (hint.kind === 'composer') {
      // 点过就不再盯：框进来了它本来也会消失；空地窄到放不下生成框时也不留一颗点不掉的提示。
      if (composerWatchRef.current) composerWatchRef.current.armed = false
      setComposerHint(null)
      animateToArrivals(hint.nodeIds)
      return
    }
    if (hint.categoryId !== activeCategoryId) {
      pendingGoRef.current = { categoryId: hint.categoryId, nodeIds: hint.nodeIds }
      setActiveCategoryId(hint.categoryId)
      return
    }
    animateToArrivals(hint.nodeIds)
  }, [activeCategoryId, animateToArrivals, hint, setActiveCategoryId])

  return { hint, goToArrivals }
}
