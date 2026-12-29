// 「拆片子第一次」（引导清单图 33）：第一次把视频放进画布并选中时，在画布下方演一遍
// 9 格编号拆镜条（尾部淡出），手一动就停在定格态，下面停在「拆成一镜一镜，再换成你的产品？」
// 与主按钮（接好模型写「拆开」或「拆开 · ≈…」，没接模型写「连接模型」），跨会话只演一次，点按钮才花钱。
import { create } from 'zustand'
import { createModelPricingResolver, deriveShotPrice, type PricedModelRow } from '../../../../../electron/shared/contracts/shotPricingRule'
import type { ModelOption } from '../../../../config/models'
import { shouldReduceMotion } from '../../../../design/motion'
import { hasSeenVideoSplitFirstDemo, markVideoSplitFirstDemoSeen } from '../../../onboarding/onboardingState'
import { declareStoreLifetime } from '../../../project/storeLifetime'
import { canvasWindowInput } from '../../../shortcutSurface'

export const VIDEO_SPLIT_DEMO_COUNT = 9
export const VIDEO_SPLIT_DEMO_OPACITIES = Object.freeze([1, 1, 1, 1, 1, 1, 0.45, 0.12, 0.12] as const)
export const VIDEO_SPLIT_DEMO_DURATION_MS = 1200
const POINTER_SETTLE_MS = 120
const POINTER_MOVE_STOP_PX = 6

export type VideoSplitFirstDemoView = Readonly<{
  nodeId: string
  visibleCount: number
  settled: boolean
}>

type VideoSplitFirstDemoState = {
  active: VideoSplitFirstDemoView | null
}

export const useVideoSplitFirstDemoStore = create<VideoSplitFirstDemoState>(() => ({ active: null }))

declareStoreLifetime({
  store: 'useVideoSplitFirstDemoStore',
  fields: { active: 'project' },
  releaseProject: () => dismissVideoSplitFirstDemo(),
})

let activeFrameId: number | null = null
let detachListeners: (() => void) | null = null

function clearMotionHandles(): void {
  if (activeFrameId !== null) {
    cancelAnimationFrame(activeFrameId)
    activeFrameId = null
  }
  if (detachListeners) {
    detachListeners()
    detachListeners = null
  }
}

/** 纯函数：按已播毫秒数算当前露出的镜头格数（1..9）；减少动态或播满直接定格 9 格。 */
export function computeVideoSplitVisibleCount(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion || elapsedMs >= VIDEO_SPLIT_DEMO_DURATION_MS) return VIDEO_SPLIT_DEMO_COUNT
  if (elapsedMs <= 0) return 1
  return Math.max(1, Math.min(VIDEO_SPLIT_DEMO_COUNT, Math.ceil((elapsedMs / VIDEO_SPLIT_DEMO_DURATION_MS) * VIDEO_SPLIT_DEMO_COUNT)))
}

/** 纯函数：把 9 个展示格均匀映射到胶片条的 tile 索引。 */
export function computeFilmstripTileIndex(slotIndex: number, slotCount: number, tiles: number): number {
  if (tiles <= 1 || slotCount <= 1) return 0
  const clamped = Math.max(0, Math.min(slotCount - 1, slotIndex))
  return Math.max(0, Math.min(tiles - 1, Math.round((clamped * (tiles - 1)) / (slotCount - 1))))
}

/** 纯函数：按源视频时长估算待读镜数（未知时长回退 9 镜，仅作读图目录价约数显示）。 */
export function estimateDeconstructShotCount(durationSeconds: number | undefined): number {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return VIDEO_SPLIT_DEMO_COUNT
  }
  return Math.max(1, Math.min(20, Math.round(durationSeconds / 3)))
}

/** 纯函数：按源视频宽高比算单格缩略图尺寸（9:16 贴合拍板稿 88×156，横屏自适应不裁切变形）。 */
export function computeVideoSplitTileSize(aspectRatio: number | undefined): Readonly<{ width: number; height: number }> {
  if (typeof aspectRatio !== 'number' || !Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    return { width: 88, height: 156 }
  }
  if (aspectRatio <= 0.75) {
    const height = Math.max(118, Math.min(156, Math.round(88 / Math.max(aspectRatio, 9 / 16))))
    return { width: 88, height }
  }
  if (aspectRatio >= 1.25) {
    const width = 112
    const height = Math.max(62, Math.min(90, Math.round(width / Math.min(aspectRatio, 16 / 9))))
    return { width, height }
  }
  return { width: 92, height: 92 }
}

export type VisionPreclickEstimate =
  | Readonly<{ known: true; credits: number }>
  | Readonly<{ known: false }>

/**
 * 纯函数：复用 `shotPricingRule.ts` 唯一目录计价式算读图预估总积分。
 * 仅在明确选定模型、或可用目录里所有带目录价的读图模型能诚实给出正数单价时才报约数；
 * 绝不编造写死价（如 `0.25`），读不到就诚实返回 `{ known: false }`（按钮只写「拆开」）。
 */
export function resolveVisionPreclickEstimate(
  eligibleOptions: readonly ModelOption[],
  chosen: Readonly<{ vendorKey: string; modelKey: string }> | undefined,
  shotCount: number,
): VisionPreclickEstimate {
  if (!Number.isFinite(shotCount) || shotCount <= 0 || eligibleOptions.length === 0) return { known: false }
  const target = chosen
    ? eligibleOptions.find((option) => option.vendor === chosen.vendorKey && option.modelKey === chosen.modelKey)
    : eligibleOptions.length === 1
      ? eligibleOptions[0]
      : undefined
  if (!target?.vendor || !target.modelKey) return { known: false }
  const rows: PricedModelRow[] = [{
    vendorKey: target.vendor,
    modelKey: target.modelKey,
    modelAlias: target.modelAlias,
    pricing: target.pricing,
  }]
  const perShot = deriveShotPrice({
    candidate: { providerId: target.vendor, modelId: target.modelKey },
    resolvePricing: createModelPricingResolver(rows),
  })
  if (!perShot.known || perShot.amount <= 0 || !Number.isFinite(perShot.amount)) return { known: false }
  const total = perShot.amount * shotCount
  if (!Number.isFinite(total) || total <= 0) return { known: false }
  return { known: true, credits: total }
}

export type VideoSplitPrimaryAction =
  | Readonly<{ kind: 'connect' }>
  | Readonly<{ kind: 'split'; disabled: boolean }>

/** 共享判据（引导图 33 与拆解栏同一份）：确认无读图模型时优先给「连接模型」，绝不放行去撞后端报错。 */
export function resolveVideoSplitPrimaryAction(input: {
  noModel: boolean
  loading: boolean
  paused: boolean
  stale?: boolean
  sourceAvailable?: boolean
}): VideoSplitPrimaryAction {
  if (input.noModel && !input.paused) return { kind: 'connect' }
  const disabled = input.loading || input.paused || Boolean(input.stale) || input.sourceAvailable === false
  return { kind: 'split', disabled }
}

/** 动画中途手一动：立刻停掉逐格动画并落到定格态（9 格 + 主按钮留着给用户点）。 */
export function settleVideoSplitFirstDemo(): void {
  clearMotionHandles()
  const current = useVideoSplitFirstDemoStore.getState().active
  if (!current || current.settled) return
  useVideoSplitFirstDemoStore.setState({
    active: { nodeId: current.nodeId, visibleCount: VIDEO_SPLIT_DEMO_COUNT, settled: true },
  })
}

/** 收起示范条（取消选中、按 Esc、打开别的视频工具或点击拆开 / 连接模型）。 */
export function dismissVideoSplitFirstDemo(nodeId?: string): void {
  const current = useVideoSplitFirstDemoStore.getState().active
  if (nodeId && current && current.nodeId !== nodeId) return
  clearMotionHandles()
  if (current !== null) useVideoSplitFirstDemoStore.setState({ active: null })
}

function attachMotionSettleListeners(startedAt: number): void {
  if (typeof window === 'undefined') return
  let origin: { x: number; y: number } | null = null
  const onImmediate = (): void => { settleVideoSplitFirstDemo() }
  const onMove = (event: PointerEvent): void => {
    if (performance.now() - startedAt < POINTER_SETTLE_MS) return
    if (!origin) {
      origin = { x: event.clientX, y: event.clientY }
      return
    }
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > POINTER_MOVE_STOP_PX) {
      settleVideoSplitFirstDemo()
    }
  }
  canvasWindowInput.addEventListener('pointerdown', onImmediate, true)
  canvasWindowInput.addEventListener('keyup', onImmediate, true)
  canvasWindowInput.addEventListener('wheel', onImmediate, { capture: true, passive: true })
  canvasWindowInput.addEventListener('pointermove', onMove, { capture: true, passive: true })
  detachListeners = () => {
    canvasWindowInput.removeEventListener('pointerdown', onImmediate, true)
    canvasWindowInput.removeEventListener('keyup', onImmediate, true)
    canvasWindowInput.removeEventListener('wheel', onImmediate, true)
    canvasWindowInput.removeEventListener('pointermove', onMove, true)
  }
}

/** 首次选中导入视频时起播一遍拆镜预览；跨会话只播一次，不写入任何项目或拆解数据。 */
export function maybeStartVideoSplitFirstDemo(nodeId: string): boolean {
  const existing = useVideoSplitFirstDemoStore.getState().active
  if (existing?.nodeId === nodeId) return true
  if (hasSeenVideoSplitFirstDemo()) return false
  markVideoSplitFirstDemoSeen()
  clearMotionHandles()
  const reducedMotion = shouldReduceMotion()
  if (reducedMotion) {
    useVideoSplitFirstDemoStore.setState({
      active: { nodeId, visibleCount: VIDEO_SPLIT_DEMO_COUNT, settled: true },
    })
    return true
  }
  const startedAt = performance.now()
  useVideoSplitFirstDemoStore.setState({
    active: { nodeId, visibleCount: 1, settled: false },
  })
  attachMotionSettleListeners(startedAt)
  const tick = (): void => {
    const current = useVideoSplitFirstDemoStore.getState().active
    if (!current || current.nodeId !== nodeId || current.settled) {
      clearMotionHandles()
      return
    }
    const elapsed = performance.now() - startedAt
    const visibleCount = computeVideoSplitVisibleCount(elapsed, false)
    if (elapsed >= VIDEO_SPLIT_DEMO_DURATION_MS) {
      settleVideoSplitFirstDemo()
      return
    }
    if (visibleCount !== current.visibleCount) {
      useVideoSplitFirstDemoStore.setState({ active: { nodeId, visibleCount, settled: false } })
    }
    activeFrameId = requestAnimationFrame(tick)
  }
  activeFrameId = requestAnimationFrame(tick)
  return true
}

/** 订阅某视频节点此刻的首次拆片子示范状态。 */
export function useVideoSplitFirstDemoForNode(nodeId: string, eligible: boolean): VideoSplitFirstDemoView | null {
  return useVideoSplitFirstDemoStore((state) => {
    if (!eligible) return null
    const active = state.active
    return active && active.nodeId === nodeId ? active : null
  })
}

/** @internal 仅单测复位内存态与句柄。 */
export function resetVideoSplitFirstDemoStateForTests(): void {
  clearMotionHandles()
  useVideoSplitFirstDemoStore.setState({ active: null })
}
