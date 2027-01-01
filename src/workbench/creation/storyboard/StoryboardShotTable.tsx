import type { StoryboardShotTableProps as Props } from './storyboardShotTableTypes'
import React, { type JSX } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { defaultRangeExtractor, measureElement, observeElementRect, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { useWorkbenchStore } from '../../workbenchStore'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronRight, IconPlayerPlay, IconPlus } from '@tabler/icons-react'
import { storyboardProfileForKey } from '../../generationCanvas/agent/storyboardProfiles'
import {
  duplicateShotAt,
  moveShot,
  NO_SCENE_VALUE,
  insertShotAt,
  sceneGroupsOf,
  editShot,
  shotPositionOf,
  totalDurationSec,
  type LatestStoryboardPlan,
  type PlanShotEdit,
  type SceneGroup,
} from '../../generationCanvas/agent/storyboardPlanEdits'
import type { PlanShot } from '../../generationCanvas/agent/storyboardPlan'
import type { AnchorCardRuntime, StoryboardRowRuntime } from './exec/storyboardRowStatus'
import { deriveStoryboardBatch } from './exec/storyboardRowStatus'
import { useShotMentionPool, useShotRowMentions, type ShotMentionPool } from './shotRow/useShotMentionSource'
import { StoryboardRowDensityContext, StoryboardRowWidthContext, useStoryboardRowsMetrics } from './shotRow/storyboardRowDensity'
import { StoryboardPromptHistoryContext } from './shotRow/promptHistoryCarry'
import StoryboardShotRowPlaceholder from './shotRow/StoryboardShotRowPlaceholder'
import { planItemMounts, useStoryboardRowFocus } from './storyboardMountPlan'
import { framePromptId, keyframePromptId, transitionPromptId } from './shotRow/shotRowModel'
import { openingGeneratedFramePlan, shotFrameById, shotFrameTransitionPrompt } from '../../../../electron/shared/storyboard/shotFrames'
import { useVendorPreferenceOrder } from '../../common/useVendorPreference'
import { useStoryboardDefaultModel } from './shotRow/useStoryboardDefaultModel'
import StoryboardShotRow from './shotRow/StoryboardShotRow'
import { densityBox, frameMediaBox, isPortraitBox, type FrameMediaBox } from './shotRow/shotFrameGeometry'
import {
  effectiveShotAspect,
  planDefaultAspect,
  setShotAspectOverride,
} from '../../generationCanvas/agent/storyboardShotScope'
import { stableShotId } from '../../generationCanvas/agent/storyboardPlan'
import type { ShotVariant } from './shotRow/shotVariants'
import { positionsForAnchorFilter } from './storyboardDInteractions'
import StoryboardSelectionToolbar from './StoryboardSelectionToolbar'
import { confirmDialog } from '../../../design'
import { cn } from '../../../utils/cn'

/**
 * 分镜表主体（v5 场分组 + 执行态）：`sceneGroupsOf` 把镜序切成场组——组头（▾ 场名 · N 镜 ·
 * 合计时长 · 异常计数）+ 可折叠行区。无场旧 plan = 单一隐式组，不渲染组头。
 * 行执行态（rows，与 plan.shots 同序）由编辑器统一 derive 传入——组头计数与行状态同一份
 * （F2 禁静态快照）。拖拽 = 行对行（moveShot 场感知）。合计口径 = totalDurationSec。
 *
 * **只挂看得见的行**（2026-10-16，C-trace storyboard-plan-open：320 镜打开 18.2 秒、期间整个应用不响应）：
 * 组头与镜头行摊平成一条项目列表，交给 `@tanstack/react-virtual`（仓库里素材库 / 提示词库 / 生成列表同一个库）
 * 只渲染视口 + 缓冲；每行的提示词编辑器、参数区随行一起挂卸，挂载量只随视口、不随镜头总数。
 * 不可见的行不在 DOM 里，所以凡是「找到某一镜」的动作（从画布定位过来、键盘上下移）都按**项目下标**
 * 先让虚拟列表滚过去，等那一行挂上再聚焦，不再 querySelector 整张表。正在编辑（焦点在里面）和正在拖的那一行
 * 始终挂着（`rangeExtractor` 钉住），滚走了也不丢输入法组字、撤销栈和弹层锚点。
 */

/** 还没量到滚动区（首帧 / 服务端渲染 / 设计实验室没有滚动区）时按这个视口算首屏。 */
const FALLBACK_VIEWPORT = { width: 1200, height: 1080 }
/** 视口上下各多挂几项：键盘上下移、滚轮小步滚动时下一行已经在，不闪白。 */
const OVERSCAN = 3
/** 估高只决定首帧的总高与滚动条，挂上后按实测改（`measureElement`）。 */
const HEAD_ESTIMATE = 30
/**
 * 镜头行估高（没量过的行用它；快速滚动时的占位也按它的高度摆，所以要贴近实测，免得停下换成完整行时列表跳）：
 * 视觉列 = 预览框（窄档按 176/240 缩）+ 横版 / 方图时框下那条参考缩略图（约 42）；竖版参考在框右边、不加高；
 * 内容列（提示词 + 底栏）至少约 100；再加行内边距 24 + 分隔线 1 + 行间插入线 6。
 * 2026-10-16 实测：9:16 宽档 265 / 窄档 201，16:9 宽档 201。
 */
/** 最窄档：缩略图一行 + 参考 / 提示词 / 底栏（底栏可能折两行）整列往下排。 */
const rowEstimate = (box: FrameMediaBox, compact = false): number => (compact ? box.height + 230 : Math.max(isPortraitBox(box) ? box.height : box.height + 42, 100)) + 24 + 1 + 6

/**
 * 分镜页被藏起来时（切到生成页：React.Activity / display:none），滚动区和每一项都会被量成 0。
 * 照收的话，视口变 0 → 一行都不挂（藏着时行被拆光，撤销 / 焦点 / 编辑器都跟着没了，回来再全部重建）；
 * 各项高度变 0 → 回来前的那一刻整张表都挤进视口。所以 0 尺寸不算数：视口保持上一次可见时的大小，
 * 项的高度保持上一次的实测（没有就用估高）。藏着时挂着的行与藏之前一致，和窗口化之前一样（CI：storyboard-delete-undo「hidden」）。
 */
const observeVisibleRect: typeof observeElementRect = (instance, callback) =>
  observeElementRect(instance, (rect) => { if (rect.width > 0 || rect.height > 0) callback(rect) })
const measureVisibleElement: typeof measureElement = (element, entry, instance) => {
  const size = measureElement(element, entry, instance)
  if (size > 0) return size
  const index = instance.indexFromElement(element)
  return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? instance.options.estimateSize(index)
}

type TableItem =
  | { kind: 'head'; key: string; group: SceneGroup; groupIndex: number }
  | { kind: 'shot'; key: string; shot: PlanShot; pos: number }

const promptEditorOf = (row: HTMLElement): HTMLElement | null =>
  row.querySelector<HTMLElement>('[data-prompt-box] [contenteditable="true"]')

/**
 * 行级 @ mention 适配层（C1）：`useShotMentionSource` 需要 shot 作为参数，所以必须在行级调用。
 * 这一层**只**负责把 hook 的产出补进行 props——其余 props 原样透传（以前逐字段重列一遍，
 * 每加一个行属性就要在三处同步，是典型的"同一份契约抄了两遍"）。
 */
type ShotRowProps = React.ComponentProps<typeof StoryboardShotRow>

function ShotRowWithMention({
  rowProps,
  anchorCards,
  pool,
}: {
  rowProps: ShotRowProps
  anchorCards: AnchorCardRuntime[]
  pool: ShotMentionPool
}): JSX.Element {
  const { mentionSearch, onMentionSelect, referenceByUrl, thumbnailByUrl, currentReferenceUrls, mentionUpload, frameMentionInput } =
    useShotRowMentions(rowProps.shot, anchorCards, pool)
  return (
    <StoryboardShotRow
      {...rowProps}
      mentionSearch={mentionSearch}
      onMentionSelect={onMentionSelect}
      referenceByUrl={referenceByUrl}
      thumbnailByUrl={thumbnailByUrl}
      currentRefUrls={currentReferenceUrls}
      mentionUpload={mentionUpload}
      frameMentionInput={frameMentionInput}
    />
  )
}

export default function StoryboardShotTable({ pendingActions, plan, planSource, projectId, rows, anchorCards, imageModelOptions, videoModelOptions, emptyPromptShots, durationWarnings, onChange, onStoryboardShotSelect, onGenerateRow, onGenerateFrameRow, onGenerateSelected, onRegenerateRow, onRecoverRow, onToggleFrozenRow, onOpenPreviewRow, onLocateInCanvasRow, onRerunFreshRefsRow, onDeleteSelected, filterAnchorId, variantsByShotId, adoptedVariantByShotId, outputTagByShotId, onAgentHandoff, onPlayGroup, reservedShotIds, onAdoptVariant: props_onAdoptVariant, onDeleteVariant: props_onDeleteVariant, appendRevealRef, scrollRef, selectionHost }: Props): JSX.Element {
  const { t } = useTranslation()
  const orderedVendorKeys = useVendorPreferenceOrder()
  const imageDefault = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys)
  const shotModelOptions = React.useMemo(() => [...imageModelOptions, ...videoModelOptions], [imageModelOptions, videoModelOptions])
  // 正在拖的、拖到上面的是哪一镜：记稳定编号，不记位置（拖的时候表可能被助手改过）。
  const [draggedShotId, setDraggedShotId] = React.useState<string | null>(null)
  const [overShotId, setOverShotId] = React.useState<string | null>(null)
  const [foldedScenes, setFoldedScenes] = React.useState<ReadonlySet<string>>(new Set())
  const [selectedShotIds, setSelectedShotIds] = React.useState<ReadonlySet<string>>(new Set())
  const selectionTarget = React.useRef<string | null>(null)
  const [selectionAnchor, setSelectionAnchor] = React.useState<number | null>(null)
  const [appendedShotId, setAppendedShotId] = React.useState<string | null>(null)
  React.useImperativeHandle(appendRevealRef, () => setAppendedShotId, [])

  const tableRef = React.useRef<HTMLDivElement>(null)
  // 行宽与档位：行区量**一次**，经 context 递给每一行（行不再各量自己）。
  const { density, width: rowWidth } = useStoryboardRowsMetrics(tableRef)
  // @ 候选的素材池：整张表一份（挂载即扫一次项目文件），各行只读。
  const mentionPool = useShotMentionPool(projectId)
  const rowFocus = useWorkbenchStore((state) => state.storyboardRowFocus)
  const workspaceMode = useWorkbenchStore((state) => state.workspaceMode)
  const activeDesignId = useWorkbenchStore((state) => state.activeStoryboardId)
  const focusShot = rowFocus?.designId === activeDesignId ? plan.shots.find((shot) => stableShotId(shot) === rowFocus.rowId) : undefined

  const visiblePositions = positionsForAnchorFilter(plan, filterAnchorId ?? null)
  const visiblePlan = filterAnchorId ? { ...plan, shots: visiblePositions.map((position) => plan.shots[position]) } : plan
  const groups = sceneGroupsOf(visiblePlan)
  const allGroups = sceneGroupsOf(plan)
  // 单一隐式组 = 无分场故事：不显组头（表退化成今天的平铺行为）。
  const showHeads = !(groups.length === 1 && groups[0].scene === null)
  const foldKeyOf = (sceneId: string | undefined): string => sceneId ?? '__implicit__'
  const shotKeyOf = (shot: PlanShot): string => `shot:${shot.shotId ?? `index:${shot.index}`}`

  // 组头 + 镜头行摊平成一条列表（窗口化按它的下标挂卸）。折叠的组只剩组头。
  const items: TableItem[] = []
  groups.forEach((group, groupIndex) => {
    if (showHeads) items.push({ kind: 'head', key: `head:${groupIndex}:${foldKeyOf(group.scene?.id)}`, group, groupIndex })
    if (foldedScenes.has(foldKeyOf(group.scene?.id))) return
    group.shots.forEach((shot, indexInGroup) => {
      items.push({ kind: 'shot', key: shotKeyOf(shot), shot, pos: visiblePositions[group.startPos + indexInGroup] })
    })
  })
  const itemIndexOfKey = (key: string | null): number => (key === null ? -1 : items.findIndex((item) => item.key === key))

  // 焦点在哪一行里、哪一行正被拖着：这两行滚出视口也不卸（输入法组字、编辑器撤销栈、拖拽源都挂在它们身上）。
  const [focusedItemKey, setFocusedItemKey] = React.useState<string | null>(null)
  const draggedShot = draggedShotId !== null ? plan.shots.find((shot) => stableShotId(shot) === draggedShotId) : undefined
  const pinnedIndexes = [itemIndexOfKey(focusedItemKey), draggedShot ? itemIndexOfKey(shotKeyOf(draggedShot)) : -1].filter((index) => index >= 0)
  const pinnedSignature = pinnedIndexes.join(',')
  const rangeExtractor = React.useCallback((range: Range): number[] => {
    const pinned = pinnedSignature ? pinnedSignature.split(',').map(Number) : []
    if (!pinned.length) return defaultRangeExtractor(range)
    return [...new Set([...defaultRangeExtractor(range), ...pinned])].sort((a, b) => a - b)
  }, [pinnedSignature])

  // 媒体盒**一张表算一次**（§2.4 修订 · 2026-09-06 用户反馈四「不同画幅的行一放进来整个框就不齐」）：
  // 盒子 = **整片默认画幅**的框（`planDefaultAspect`，与落画布同一个 resolver）；覆盖了画幅的镜在这只框里
  // contain + 角标。2026-10-06 起不再用「镜数最多的画幅」近似——覆盖过半时那样算会让整张表跟着少数派变形。
  const tableBox = React.useMemo(() => frameMediaBox(planDefaultAspect(plan)), [plan])
  const shotEstimate = rowEstimate(densityBox(tableBox, density), density === 'compact')

  // 表上面还有执行计划条、参考卡区、标题行：列表的起点 = 行区在滚动区里的偏移（TanStack `scrollMargin`）。
  const [scrollMargin, setScrollMargin] = React.useState(0)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef?.current ?? null,
    estimateSize: (index) => (items[index]?.kind === 'head' ? HEAD_ESTIMATE : shotEstimate),
    getItemKey: (index) => items[index]?.key ?? index,
    overscan: OVERSCAN,
    scrollMargin,
    initialRect: FALLBACK_VIEWPORT,
    rangeExtractor,
    observeElementRect: observeVisibleRect,
    measureElement: measureVisibleElement,
  })
  // 偏移量：每次表渲染读一次（编辑器状态变了，上面几块的高度可能跟着变），再加一个 ResizeObserver 接住
  // 上面几块自己长高 / 变矮（参考卡出图、执行计划条出现）。都是整张表一次，不随行数增长。
  const measureScrollMargin = React.useCallback((): void => {
    const scrollElement = scrollRef?.current
    const table = tableRef.current
    if (!scrollElement || !table) return
    const next = table.getBoundingClientRect().top - scrollElement.getBoundingClientRect().top + scrollElement.scrollTop
    setScrollMargin((previous) => (Math.abs(previous - next) < 1 ? previous : next))
  }, [scrollRef])
  React.useLayoutEffect(measureScrollMargin)
  React.useLayoutEffect(() => {
    const scrollElement = scrollRef?.current
    if (!scrollElement || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measureScrollMargin)
    for (const child of Array.from(scrollElement.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [measureScrollMargin, scrollRef])

  const virtualItems = virtualizer.getVirtualItems()
  const { itemElementOf, pendingFocus, setPendingFocus, revealRow } = useStoryboardRowFocus({
    tableRef, scrollRef, virtualizer, shotKeyOf, itemIndexOfKey, promptEditorOf,
    mountedSignature: virtualItems.map((item) => item.key).join('|'),
  })
  const revealShot = React.useEffectEvent(revealRow)
  /**
   * 键盘上下移：相邻那一行通常在缓冲里已经挂着——直接聚焦，浏览器自己把它滚进视口（与窗口化前同一个行为）。
   * 它不在 DOM 里（焦点所在行被钉住、视口早已滚远）时，先把滚动区直接摆到那一项的估算位置，挂上后再原生聚焦
   * （聚焦那一下由浏览器把它滚准）。这里**不用** `scrollToIndex`：方向键自己还会让滚动区原生滚一下，
   * 虚拟列表的「滚到位校准」于是一直对不上，5 秒内只要有行高变化就把视口拽回目标（2026-10-16 走查实测）。
   */
  const focusAdjacentShot = (shot: PlanShot): void => {
    const itemKey = shotKeyOf(shot)
    const item = itemElementOf(itemKey)
    const row = item?.querySelector<HTMLElement>('[data-storyboard-row]')
    if (row) { row.focus(); return }
    // 挂着的是轻量占位（刚滚进来）：不用滚，钉住它（下一帧就是完整行）再聚焦。
    if (item?.querySelector('[data-storyboard-row-placeholder]')) {
      setPendingFocus({ itemKey, nativeScroll: true })
      return
    }
    const itemIndex = itemIndexOfKey(itemKey)
    const offset = itemIndex >= 0 ? virtualizer.getOffsetForIndex(itemIndex, 'auto')?.[0] : undefined
    const scrollElement = scrollRef?.current
    if (offset === undefined || !scrollElement) return
    scrollElement.scrollTop = offset
    setPendingFocus({ itemKey, nativeScroll: true })
  }
  // 滚动中新进来的镜头行先挂轻量占位，停下后每帧升级一行（storyboardMountPlan）：滚动中不建编辑器。
  const mountedFullRef = React.useRef<ReadonlySet<string>>(new Set())
  const mountedLightRef = React.useRef<ReadonlySet<string>>(new Set())
  const viewportRange = virtualizer.range
  const mountPlan = planItemMounts({
    items: virtualItems.flatMap((virtualItem) => {
      const item = items[virtualItem.index]
      if (!item) return []
      const inViewport = viewportRange ? virtualItem.index >= viewportRange.startIndex && virtualItem.index <= viewportRange.endIndex : true
      return [{ key: item.key, kind: item.kind, inViewport }]
    }),
    isScrolling: virtualizer.isScrolling,
    previousFull: mountedFullRef.current,
    previousLight: mountedLightRef.current,
    // 钉住：焦点所在、正在拖、等着被聚焦的那一镜（它一挂上就得是完整行，焦点才有地方落）。
    pinned: new Set([
      ...pinnedIndexes.map((index) => items[index]?.key),
      pendingFocus?.itemKey,
    ].filter((key): key is string => Boolean(key))),
  })
  // 停下以后每帧升级一个占位：在每次提交后（布局 effect，每次提交必跑）排下一帧，直到没有占位。
  const upgradePending = !virtualizer.isScrolling && mountPlan.light.size > 0
  const [, setUpgradeFrame] = React.useState(0)
  const upgradeFrameRef = React.useRef<number | null>(null)
  React.useLayoutEffect(() => {
    mountedFullRef.current = mountPlan.full
    mountedLightRef.current = mountPlan.light
    if (upgradeFrameRef.current !== null) cancelAnimationFrame(upgradeFrameRef.current)
    upgradeFrameRef.current = upgradePending
      ? requestAnimationFrame(() => { upgradeFrameRef.current = null; setUpgradeFrame((value) => value + 1) })
      : null
  })
  React.useEffect(() => () => { if (upgradeFrameRef.current !== null) cancelAnimationFrame(upgradeFrameRef.current) }, [])
  // 编辑器撤销历史跨卸载：按镜头 id 存在这张表里（promptHistoryCarry），与表同寿。
  const promptHistoryRef = React.useRef<Map<string, import('@tiptap/react').JSONContent[]>>(new Map())

  /**
   * 点在还没换掉的占位行上（V-1210 复验 R2-1）：在按下的这一刻**同步**把它钉成完整行并交出焦点——
   * flushSync 让升级、挂编辑器、聚焦都在这次 pointerdown 里完成，紧跟着的按键直接进编辑器，一个字都不落空。
   */
  const activatePlaceholder = (shot: PlanShot, target: 'prompt' | 'row'): void => {
    flushSync(() => setPendingFocus({ itemKey: shotKeyOf(shot), nativeScroll: false, prompt: target === 'prompt' }))
  }

  React.useLayoutEffect(() => {
    if (appendedShotId === null || filterAnchorId) return
    const shot = plan.shots.find((candidate) => stableShotId(candidate) === appendedShotId)
    if (!shot) { setAppendedShotId(null); return }
    const scene = foldKeyOf(shot.sceneId)
    if (foldedScenes.has(scene)) {
      const unfolded = new Set(foldedScenes)
      unfolded.delete(scene)
      setFoldedScenes(unfolded)
      return
    }
    if (revealShot(shot, 'prompt')) setAppendedShotId(null)
  }, [appendedShotId, filterAnchorId, plan.shots, foldedScenes])

  // 从画布 / 列表「定位到这一镜」：展开折叠的场 → 滚到那一项 → 聚焦并选中。
  React.useLayoutEffect(() => {
    if (workspaceMode !== 'storyboard' || !focusShot) return
    if (foldedScenes.size) { setFoldedScenes(new Set()); return }
    // 被参考卡筛选挡住时先不动：编辑器收到定位会清掉筛选，下一次渲染这一镜回到列表里再滚。
    if (!revealShot(focusShot, 'row')) return
    selectionTarget.current = shotKeyOf(focusShot)
    setSelectedShotIds(new Set([focusShot.shotId ?? `index:${focusShot.index}`]))
    useWorkbenchStore.getState().setStoryboardRowFocus(null)
  }, [focusShot, foldedScenes, filterAnchorId, workspaceMode])
  const selectedRows = rows.filter((runtime) => selectedShotIds.has(runtime.shot.shotId ?? `index:${runtime.shot.index}`))
  const toolbarVisible = selectedRows.length > 0
  const lastItemKey = items.at(-1)?.key
  const previousBarHeight = React.useRef(0)
  React.useLayoutEffect(() => {
    const scroll = scrollRef?.current
    if (!scroll || !toolbarVisible) {
      previousBarHeight.current = 0
      return
    }
    const reveal = (selectionChanged: boolean) => {
      const height = selectionHost?.offsetHeight ?? 0
      const growth = height - previousBarHeight.current
      previousBarHeight.current = height
      if (!selectionChanged && growth <= 0) return
      const key = selectionTarget.current
      const row = key ? itemElementOf(key)?.querySelector<HTMLElement>('[data-storyboard-row][data-selected]') : null
      if (!row) return
      const viewport = scroll.getBoundingClientRect()
      const bounds = row.getBoundingClientRect()
      const room = Math.floor(bounds.top - viewport.top)
      if (room <= 0) return
      let bottom = bounds.bottom
      // 选镜条挤小列表前已在末尾时，尽量保住刚才能看全的末镜。
      // 只量已挂载的末行，目标行放不下时仍优先当前编辑位置。
      const remaining = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop
      if (growth > 0 && remaining <= growth + 1 && lastItemKey && lastItemKey !== key) {
        const last = itemElementOf(lastItemKey)?.querySelector('[data-storyboard-row]')?.getBoundingClientRect()
        if (last && last.top >= viewport.top && last.bottom <= viewport.bottom + Math.min(growth, room)) {
          bottom = Math.max(bottom, last.bottom)
        }
      }
      const overflow = Math.min(Math.ceil(bottom - viewport.bottom), room)
      if (overflow > 0) scroll.scrollTop += overflow
    }
    reveal(true)
    if (!selectionHost || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => reveal(false))
    observer.observe(selectionHost)
    return () => observer.disconnect()
  }, [itemElementOf, lastItemKey, scrollRef, selectedShotIds, selectionHost, toolbarVisible])
  const selectKeyOf = (shot: StoryboardRowRuntime['shot']): string => shot.shotId ?? `index:${shot.index}`
  const onSelectShot = (position: number, event: React.MouseEvent): void => {
    selectionTarget.current = shotKeyOf(rows[position].shot)
    const keyAt = (index: number): string => selectKeyOf(rows[index].shot)
    const visible = visiblePositions
    if (event.shiftKey && selectionAnchor !== null) {
      const start = Math.min(selectionAnchor, visible.indexOf(position))
      const end = Math.max(selectionAnchor, visible.indexOf(position))
      setSelectedShotIds(new Set(visible.slice(start, end + 1).map((index) => selectKeyOf(rows[index].shot))))
    } else if (event.metaKey || event.ctrlKey) {
      setSelectedShotIds((previous) => {
        const next = new Set(previous)
        const key = keyAt(position)
        if (next.has(key)) next.delete(key); else next.add(key)
        return next
      })
      setSelectionAnchor(visible.indexOf(position))
    } else {
      setSelectedShotIds(new Set([keyAt(position)]))
      setSelectionAnchor(visible.indexOf(position))
    }
    onStoryboardShotSelect?.(rows[position].shot)
  }
  const toggleSelectedAt = (position: number): void => {
    selectionTarget.current = shotKeyOf(rows[position].shot)
    const key = selectKeyOf(rows[position].shot)
    setSelectedShotIds((previous) => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
    setSelectionAnchor(visiblePositions.indexOf(position))
  }
  const deleteSelected = async (): Promise<void> => {
    const generated = selectedRows.some((row) => Boolean(row.exec.displayUrl))
    if (generated && !(await confirmDialog({ title: t('storyboardEditor.rowActions.deleteTitle'), message: t('storyboardEditor.rowActions.deleteMessage'), confirmLabel: t('storyboardEditor.selection.delete'), danger: true }))) return
    onDeleteSelected(selectedRows)
    setSelectedShotIds(new Set())
  }
  const toggleFold = (group: SceneGroup): void => {
    const key = foldKeyOf(group.scene?.id)
    setFoldedScenes((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const headTitleOf = (group: SceneGroup, groupIndex: number): string => {
    if (group.scene === null) return t('storyboardEditor.sceneGroup.unassigned')
    return group.scene.title.trim() || t('storyboardEditor.sceneGroup.untitled', { index: groupIndex + 1 })
  }

  // 组头小结：与行状态同一份 derive（rows 按 startPos 切片；F2 禁静态快照）。
  const groupRowsOf = (group: SceneGroup): StoryboardRowRuntime[] =>
    group.shots
      .map((_shot, index) => rows[visiblePositions[group.startPos + index]])
      .filter((row): row is StoryboardRowRuntime => Boolean(row))

  const renderHead = (group: SceneGroup, groupIndex: number): JSX.Element => {
    const sceneKey = foldKeyOf(group.scene?.id)
    const folded = foldedScenes.has(sceneKey)
    const groupRows = groupRowsOf(group)
    const missingCount = groupRows.filter((row) => row.exec.status === 'missing-required').length
    const doneCount = groupRows.filter((row) => row.exec.status === 'done' || row.exec.status === 'locked').length
    const lockedCount = groupRows.filter((row) => row.exec.status === 'locked').length
    return (
      <div className="flex w-full items-center gap-2 bg-nomi-ink-05/60 px-3 py-1.5 hover:bg-nomi-ink-05">
        <button
          type="button"
          onClick={() => toggleFold(group)}
          aria-expanded={!folded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {folded ? (
            <IconChevronRight size={13} stroke={1.8} className="shrink-0 text-nomi-ink-40" aria-hidden />
          ) : (
            <IconChevronDown size={13} stroke={1.8} className="shrink-0 text-nomi-ink-40" aria-hidden />
          )}
          <span className="min-w-0 truncate text-caption font-medium text-nomi-ink-80">{headTitleOf(group, groupIndex)}</span>
          <span className="ml-auto shrink-0 flex items-center gap-2.5 text-micro text-nomi-ink-40">
          <span>{(() => {
            const allGroup = allGroups.find((candidate) => foldKeyOf(candidate.scene?.id) === sceneKey)
            return filterAnchorId && allGroup
              ? t('storyboardEditor.sceneGroup.filteredSummary', { visible: group.shots.length, total: allGroup.shots.length, seconds: totalDurationSec(group.shots) })
              : t('storyboardEditor.sceneGroup.summary', { count: group.shots.length, seconds: totalDurationSec(group.shots) })
          })()}</span>
          {doneCount > 0 ? (
            <span className="text-workbench-success">{t('storyboardEditor.sceneGroup.doneCount', { count: doneCount })}</span>
          ) : null}
          {lockedCount > 0 ? (
            <span>{t('storyboardEditor.sceneGroup.frozenCount', { count: lockedCount })}</span>
          ) : null}
          {missingCount > 0 ? (
            <span className="text-workbench-danger">{t('storyboardEditor.sceneGroup.missingRequired', { count: missingCount })}</span>
          ) : null}
          </span>
        </button>
        {onPlayGroup ? (
          <button
            type="button"
            onClick={() => onPlayGroup(groupRows)}
            disabled={groupRows.length === 0}
            data-storyboard-play-scene={sceneKey}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-nomi-line-soft px-2 py-0.5 text-micro text-nomi-ink-60 hover:border-nomi-ink-30 hover:text-nomi-accent disabled:cursor-not-allowed disabled:opacity-40"
            aria-label={t('storyboardEditor.playback.sceneAria', { name: headTitleOf(group, groupIndex) })}
          >
            <IconPlayerPlay size={11} stroke={1.8} />
            {t('storyboardEditor.playback.scene')}
          </button>
        ) : null}
      </div>
    )
  }

  const renderShot = (shot: PlanShot, pos: number): JSX.Element => {
    const runtime = rows[pos]
    const shotKey = stableShotId(shot)
    // 以这一镜为准改方案：位置在最新那份里现找，它已经不在了就什么都不改。
    const editHere = (edit: (latest: LatestStoryboardPlan, position: number) => LatestStoryboardPlan) => onChange((latest) => {
      const position = shotPositionOf(latest, shotKey)
      return position < 0 ? latest : edit(latest, position)
    })
    const onUpdate = (edit: PlanShotEdit): PlanShot | null =>
      onChange((latest) => editShot(latest, shotKey, edit))?.shots.find((candidate) => stableShotId(candidate) === shotKey) ?? null
    const previousRuntime = pos > 0 ? rows[pos - 1] : undefined
    const previousNode = previousRuntime?.exec.node
    const previousResult = previousNode?.result
    const tailUrl = previousResult?.lastFrame?.url?.trim()
    const previousShotTail = previousRuntime && previousNode && previousResult?.type === 'video' && tailUrl
      ? {
        shotId: stableShotId(previousRuntime.shot),
        shotIndex: previousRuntime.shot.index,
        nodeId: previousNode.id,
        resultId: previousResult.id,
        url: tailUrl,
        name: previousRuntime.shot.title?.trim() || undefined,
      }
      : null
    const commonRowProps = {
      shot,
      projectId,
      imageModelOptions,
      previousShotTail,
      promptSource: {
        id: shotKey,
        subscribe: planSource.subscribe,
        getSnapshot: () => planSource.getSnapshot()?.shots.find((candidate) => stableShotId(candidate) === shotKey)?.prompt ?? '',
      },
      keyframePromptSource: {
        id: keyframePromptId(shotKey),
        subscribe: planSource.subscribe,
        getSnapshot: () => {
          const found = planSource.getSnapshot()?.shots.find(candidate => stableShotId(candidate) === shotKey)
          return (found ? openingGeneratedFramePlan(found)?.prompt : undefined) ?? ''
        },
      },
      framePromptSourceOf: (frameId: string) => ({
        id: framePromptId(shotKey, frameId),
        subscribe: planSource.subscribe,
        getSnapshot: () => {
          const found = planSource.getSnapshot()?.shots.find((candidate) => stableShotId(candidate) === shotKey)
          const frame = found ? shotFrameById(found, frameId) : null
          return frame?.source.kind === 'generate' ? frame.source.prompt : ''
        },
      }),
      transitionPromptSourceOf: (fromFrameId: string, toFrameId: string) => ({
        id: transitionPromptId(shotKey, fromFrameId, toFrameId),
        subscribe: planSource.subscribe,
        getSnapshot: () => {
          const found = planSource.getSnapshot()?.shots.find((candidate) => stableShotId(candidate) === shotKey)
          return found ? shotFrameTransitionPrompt(found, fromFrameId, toFrameId) : ''
        },
      }),
      keyframeDefaultModel: {
        modelKey: imageDefault?.modelKey ?? imageDefault?.value, modelVendor: imageDefault?.vendor,
      },
      actionBusy: pendingActions?.has(`shot:${shotKey}`),
      anchors: plan.anchors,
      modelOptions: shotModelOptions,
      promptInvalid: emptyPromptShots.has(shot.index),
      durationWarning: durationWarnings?.get(shotKey),
      exec: runtime?.exec,
      onGenerate: runtime ? () => onGenerateRow(runtime) : undefined,
      onGenerateFrame: runtime && onGenerateFrameRow ? (frameId: string) => onGenerateFrameRow(runtime, frameId) : undefined,
      onRegenerate: runtime ? () => onRegenerateRow(runtime) : undefined,
      onRecover: runtime && onRecoverRow ? () => onRecoverRow(runtime) : undefined,
      onToggleFrozen: runtime ? () => onToggleFrozenRow(runtime) : undefined,
      // 画幅（v6 §2.4.1）：生效值与"是不是覆盖"都从 storyboardShotScope 单源读，
      // 行自己不判"读哪一个"。
      aspect: effectiveShotAspect(plan, shot),
      // 媒体盒是**表级**的（§2.4 修订 · 2026-09-06 用户反馈四）：全表同画幅时盒=该画幅，
      // 混排时全表共用一只盒、画面 letterbox 居中。行自己按画幅算就会一行一个尺寸。
      frameBox: tableBox,
      onChangeAspect: (next: string | null) => { editHere((latest, position) => setShotAspectOverride(latest, position, next)) },
      onToggleSelect: () => toggleSelectedAt(pos),
      variants: variantsByShotId?.[shotKey] ?? [],
      adoptedVariantId: adoptedVariantByShotId?.[shotKey],
      onAdoptVariant: runtime && props_onAdoptVariant ? (variant: ShotVariant) => props_onAdoptVariant(runtime, variant) : undefined,
      onDeleteVariant: runtime && props_onDeleteVariant ? (variant: ShotVariant) => props_onDeleteVariant(runtime, variant) : undefined,
      outputTag: outputTagByShotId?.[shotKey],
      onInsertBelow: () => { editHere((latest, position) => insertShotAt(latest, position + 1, reservedShotIds)) },
      selected: selectedShotIds.has(selectKeyOf(shot)),
      onSelect: (event: React.MouseEvent) => onSelectShot(pos, event),
      scenes: plan.scenes ?? [],
      onCopy: () => { editHere((latest, position) => duplicateShotAt(latest, position, reservedShotIds)) },
      onMoveToScene: (sceneId: string) => { onUpdate(() => ({ sceneId: sceneId === NO_SCENE_VALUE ? undefined : sceneId })) },
      onKeyboardMove: (direction: -1 | 1) => { editHere((latest, position) => moveShot(latest, position, position + direction)) },
      onKeyboardFocus: (direction: -1 | 1) => {
        const target = visiblePositions[visiblePositions.indexOf(pos) + direction]
        if (target === undefined) return
        focusAdjacentShot(plan.shots[target])
      },
      onOpenPreview: runtime ? () => onOpenPreviewRow(runtime) : undefined,
      onLocateInCanvas: runtime && onLocateInCanvasRow ? () => onLocateInCanvasRow(runtime) : undefined,
      onRerunFreshRefs: runtime ? () => onRerunFreshRefsRow(runtime) : undefined,
      draggable: true as const,
      isDragOver: overShotId === shotKey && draggedShotId !== null && draggedShotId !== shotKey,
      onDragStart: () => setDraggedShotId(shotKey),
      onDragOver: (event: React.DragEvent) => { event.preventDefault(); setOverShotId(shotKey) },
      onDrop: () => {
        if (draggedShotId !== null) editHere((latest, position) => moveShot(latest, shotPositionOf(latest, draggedShotId), position))
        setDraggedShotId(null); setOverShotId(null)
      },
      onDragEnd: () => { setDraggedShotId(null); setOverShotId(null) },
      onUpdate,
      onRemove: () => {
        const runtimeForRow = rows[pos]
        if (runtimeForRow?.exec.displayUrl) {
          void confirmDialog({ title: t('storyboardEditor.rowActions.deleteTitle'), message: t('storyboardEditor.rowActions.deleteMessage'), confirmLabel: t('storyboardEditor.row.delete'), danger: true }).then((ok) => { if (ok) onDeleteSelected([runtimeForRow]) })
        } else onDeleteSelected([runtimeForRow])
      },
      storyboardProfile: storyboardProfileForKey(plan.profileKey),
    }
    // C1：有 anchorCards 时走 ShotRowWithMention（含 useShotMentionSource），
    // 缺省（编辑器没提供）退回 StoryboardShotRow（无 @ 面板）。
    const rowProps = commonRowProps
    const row = anchorCards
      ? (
        <ShotRowWithMention
          rowProps={rowProps}
          anchorCards={anchorCards}
          pool={mentionPool}
        />
      )
      : <StoryboardShotRow {...rowProps} />
    return (
      <>
        {pos > 0 ? (
          <div className="group/insert relative h-1.5 bg-nomi-paper" data-storyboard-insert-line={shot.index}>
            <button
              type="button"
              onClick={() => { editHere((latest, position) => insertShotAt(latest, position, reservedShotIds)) }}
              aria-label={t('storyboardEditor.selection.insert')}
              // 保留 Tab 顺序。未聚焦时只有细缝响应悬停，上下两镜仍能点击。
              className="absolute inset-x-2 top-1/2 z-[2] flex h-5 -translate-y-1/2 items-center justify-center rounded-full border border-nomi-line bg-nomi-paper text-nomi-accent shadow-nomi-sm pointer-events-none opacity-0 group-hover/insert:pointer-events-auto group-hover/insert:opacity-100 focus:pointer-events-auto focus:opacity-100"
            >
              <IconPlus size={13} stroke={1.8} />
            </button>
          </div>
        ) : null}
        {row}
      </>
    )
  }

  const toolbar = toolbarVisible ? (
    <StoryboardSelectionToolbar
      selectedCount={selectedRows.length}
      onGenerate={onGenerateSelected ? () => onGenerateSelected(selectedRows) : undefined}
      generateDisabled={deriveStoryboardBatch(selectedRows).runnable.length === 0}
      onDelete={() => { void deleteSelected() }}
      onClear={() => setSelectedShotIds(new Set())}
      onAgentHandoff={onAgentHandoff ? () => onAgentHandoff(selectedRows) : undefined}
    />
  ) : null

  return (
    // 选镜条由列表外的独立行承载。无宿主的样板仍就地渲染。
    <div className="flow-root">
    <div
      ref={tableRef}
      className="overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-paper"
      data-storyboard-rows="true"
      data-storyboard-row-count={visiblePositions.length}
      onFocusCapture={(event) => {
        // 焦点进了哪一项就钉住哪一项（走 portal 的弹层不在行的 DOM 里：找不到项就保持原来的钉子）。
        const key = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-storyboard-item]')?.dataset.storyboardItem : undefined
        if (key && key !== focusedItemKey) setFocusedItemKey(key)
      }}
    >
      <StoryboardRowWidthContext.Provider value={rowWidth}>
      <StoryboardRowDensityContext.Provider value={density}>
      <StoryboardPromptHistoryContext.Provider value={promptHistoryRef.current}>
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualItems.map((virtualItem) => {
            const item = items[virtualItem.index]
            if (!item) return null
            const placeholder = item.kind === 'shot' && mountPlan.light.has(item.key)
            return (
              <div
                key={virtualItem.key}
                // 占位不量：它的高度就是这一项已知的尺寸（量过的实测或估高），换成完整行时再量，不让列表来回跳。
                ref={placeholder ? undefined : virtualizer.measureElement}
                data-index={virtualItem.index}
                data-storyboard-item={item.key}
                // 行间单一 1px 柔分隔线：每项只画上沿，不再叠加 divide-y（旧写法在 6px 插入区上下各画一条形成双轨线）。
                className={cn('absolute left-0 top-0 w-full', virtualItem.index > 0 && 'border-t border-nomi-line-soft', placeholder && 'overflow-hidden')}
                style={{ transform: `translateY(${virtualItem.start - scrollMargin}px)`, ...(placeholder ? { height: virtualItem.size } : {}) }}
              >
                {item.kind === 'head'
                  ? renderHead(item.group, item.groupIndex)
                  : placeholder
                    ? <StoryboardShotRowPlaceholder shot={item.shot} frameBox={tableBox} onActivate={(target) => activatePlaceholder(item.shot, target)} />
                    : renderShot(item.shot, item.pos)}
              </div>
            )
          })}
        </div>
      </StoryboardPromptHistoryContext.Provider>
      </StoryboardRowDensityContext.Provider>
      </StoryboardRowWidthContext.Provider>
    </div>
    {selectionHost ? createPortal(toolbar, selectionHost) : toolbar}
    </div>
  )
}
