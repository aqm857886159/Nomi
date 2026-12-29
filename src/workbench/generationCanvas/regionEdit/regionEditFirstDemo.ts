// 「图上框一块第一次」（引导清单图 32）：第一次手动点开「改一块」且草稿为空时，
// 在图上与写字框里演一遍「拖框 + 写字」，手一动就停（pointermove / pointerdown / keydown / wheel）。
//
// 源头无错设计：演示态只住在本模块纯展示 store，绝不写入 RegionEditDraft、绝不进入 boxedAreas、
// 绝不点亮发送钮或触发任何发单/扣费。
import React from 'react'
import { create } from 'zustand'
import { shouldReduceMotion } from '../../../design/motion'
import { hasSeenRegionEditFirstDemo, markRegionEditFirstDemoSeen } from '../../onboarding/onboardingState'
import { declareStoreLifetime } from '../../project/storeLifetime'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { RegionRect } from './regionEdit'
import { regionDraftKey, regionDraftOf } from './regionEditSession'

export type RegionEditDemoSnapshot = Readonly<{
  rect: RegionRect
  cursor: Readonly<{ x: number; y: number }>
  typedChars: number
}>

type ActiveRegionDemo = Readonly<{
  nodeId: string
  draftKey: string
  reducedMotion: boolean
  promptLength: number
  snapshot: RegionEditDemoSnapshot
}>

type RegionEditFirstDemoState = {
  active: ActiveRegionDemo | null
}

/** 演示最终框（贴合图 32 构图：右下偏中，宽 50%、高 41%）。 */
export const REGION_DEMO_FINAL_RECT: RegionRect = Object.freeze({
  x: 0.4,
  y: 0.36,
  width: 0.5,
  height: 0.41,
})

export const REGION_DEMO_DRAG_MS = 1300
export const REGION_DEMO_TYPE_END_MS = 2600
export const REGION_DEMO_TOTAL_MS = 3800
export const REGION_DEMO_REDUCED_MOTION_MS = 2600
const POINTER_SETTLE_MS = 120
const POINTER_MOVE_STOP_PX = 6

export const useRegionEditFirstDemoStore = create<RegionEditFirstDemoState>(() => ({ active: null }))

declareStoreLifetime({
  store: 'useRegionEditFirstDemoStore',
  fields: { active: 'project' },
  releaseProject: () => stopRegionEditFirstDemo(),
})

let activeFrameId: number | null = null
let activeTimeoutId: ReturnType<typeof setTimeout> | null = null
let detachListeners: (() => void) | null = null

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return 1 - (1 - clamped) ** 3
}

/** 纯函数：按已播毫秒数算当前演示帧；播完返回 null。 */
export function computeRegionEditDemoSnapshot(
  elapsedMs: number,
  promptLength: number,
  reducedMotion: boolean,
): RegionEditDemoSnapshot | null {
  const safeLen = Math.max(0, promptLength)
  if (reducedMotion) {
    if (elapsedMs >= REGION_DEMO_REDUCED_MOTION_MS) return null
    return {
      rect: REGION_DEMO_FINAL_RECT,
      cursor: {
        x: REGION_DEMO_FINAL_RECT.x + REGION_DEMO_FINAL_RECT.width,
        y: REGION_DEMO_FINAL_RECT.y + REGION_DEMO_FINAL_RECT.height,
      },
      typedChars: safeLen,
    }
  }
  if (elapsedMs >= REGION_DEMO_TOTAL_MS) return null
  const dragRatio = easeOutCubic(Math.max(0.06, Math.min(1, elapsedMs / REGION_DEMO_DRAG_MS)))
  const width = REGION_DEMO_FINAL_RECT.width * dragRatio
  const height = REGION_DEMO_FINAL_RECT.height * dragRatio
  const rect: RegionRect = {
    x: REGION_DEMO_FINAL_RECT.x,
    y: REGION_DEMO_FINAL_RECT.y,
    width,
    height,
  }
  const cursor = { x: rect.x + rect.width, y: rect.y + rect.height }
  const typeSpan = Math.max(1, REGION_DEMO_TYPE_END_MS - REGION_DEMO_DRAG_MS)
  const typedChars = elapsedMs <= REGION_DEMO_DRAG_MS
    ? 0
    : Math.min(safeLen, Math.ceil(((elapsedMs - REGION_DEMO_DRAG_MS) / typeSpan) * safeLen))
  return { rect, cursor, typedChars }
}

function clearPlayback(): void {
  if (activeFrameId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(activeFrameId)
  }
  activeFrameId = null
  if (activeTimeoutId !== null) {
    clearTimeout(activeTimeoutId)
  }
  activeTimeoutId = null
  if (detachListeners) {
    detachListeners()
    detachListeners = null
  }
}

/** 立刻停掉当前演示（不吞掉用户正在做的这次点击/拖动/按键）。 */
export function stopRegionEditFirstDemo(): void {
  clearPlayback()
  if (useRegionEditFirstDemoStore.getState().active !== null) {
    useRegionEditFirstDemoStore.setState({ active: null })
  }
}

function attachFirstInputCancel(startedPerf: number): () => void {
  if (typeof window === 'undefined') return () => undefined
  let baseline: { x: number; y: number } | null = null
  const stopNow = () => stopRegionEditFirstDemo()
  const onMove = (event: PointerEvent | MouseEvent) => {
    if (performance.now() - startedPerf < POINTER_SETTLE_MS) return
    if (!baseline) {
      baseline = { x: event.clientX, y: event.clientY }
      return
    }
    if (Math.hypot(event.clientX - baseline.x, event.clientY - baseline.y) > POINTER_MOVE_STOP_PX) {
      stopRegionEditFirstDemo()
    }
  }
  const capturePassive: AddEventListenerOptions = { capture: true, passive: true }
  window.addEventListener('pointerdown', stopNow, capturePassive)
  window.addEventListener('mousedown', stopNow, capturePassive)
  window.addEventListener('keydown', stopNow, capturePassive)
  window.addEventListener('wheel', stopNow, capturePassive)
  window.addEventListener('pointermove', onMove, capturePassive)
  window.addEventListener('mousemove', onMove, capturePassive)
  return () => {
    window.removeEventListener('pointerdown', stopNow, capturePassive)
    window.removeEventListener('mousedown', stopNow, capturePassive)
    window.removeEventListener('keydown', stopNow, capturePassive)
    window.removeEventListener('wheel', stopNow, capturePassive)
    window.removeEventListener('pointermove', onMove, capturePassive)
    window.removeEventListener('mousemove', onMove, capturePassive)
  }
}

function sameSnapshot(a: RegionEditDemoSnapshot, b: RegionEditDemoSnapshot): boolean {
  return a.typedChars === b.typedChars
    && Math.abs(a.rect.width - b.rect.width) < 0.001
    && Math.abs(a.rect.height - b.rect.height) < 0.001
}

/**
 * 仅由用户手动点「改图 → 改一块」调用（Agent 预填链路不调）：
 * 第一次打开且当前草稿为空时演一遍，并立刻记下已看过，后续不再重复演。
 */
export function startRegionEditFirstDemoIfEligible(
  node: Pick<GenerationCanvasNode, 'id' | 'result'>,
  promptLength: number,
): boolean {
  if (hasSeenRegionEditFirstDemo()) return false
  const draft = regionDraftOf(node)
  if (draft.rect || draft.text.trim().length > 0) return false

  stopRegionEditFirstDemo()
  markRegionEditFirstDemoSeen()

  const reducedMotion = shouldReduceMotion()
  const initial = computeRegionEditDemoSnapshot(0, promptLength, reducedMotion)
  if (!initial) return false

  const draftKey = regionDraftKey(node)
  const startedPerf = typeof performance !== 'undefined' ? performance.now() : Date.now()
  useRegionEditFirstDemoStore.setState({
    active: {
      nodeId: node.id,
      draftKey,
      reducedMotion,
      promptLength,
      snapshot: initial,
    },
  })
  detachListeners = attachFirstInputCancel(startedPerf)

  if (reducedMotion || typeof requestAnimationFrame !== 'function') {
    activeTimeoutId = setTimeout(() => stopRegionEditFirstDemo(), REGION_DEMO_REDUCED_MOTION_MS)
    return true
  }

  const tick = () => {
    const current = useRegionEditFirstDemoStore.getState().active
    if (!current || current.nodeId !== node.id || current.draftKey !== draftKey) {
      clearPlayback()
      return
    }
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedPerf
    const next = computeRegionEditDemoSnapshot(elapsed, promptLength, false)
    if (!next) {
      stopRegionEditFirstDemo()
      return
    }
    if (!sameSnapshot(current.snapshot, next)) {
      useRegionEditFirstDemoStore.setState({
        active: { ...current, snapshot: next },
      })
    }
    activeFrameId = requestAnimationFrame(tick)
  }
  activeFrameId = requestAnimationFrame(tick)
  return true
}

/** 读取当前节点正在播的演示帧；一旦不再满足空草稿绘制态（用户框了、写了、离开或开始跑），自动停掉演示。 */
export function useRegionEditFirstDemoForNode(
  nodeId: string,
  draftKey: string,
  eligible: boolean,
): RegionEditDemoSnapshot | null {
  const active = useRegionEditFirstDemoStore((state) => state.active)
  const matches = Boolean(active && active.nodeId === nodeId && active.draftKey === draftKey)
  React.useEffect(() => {
    if (matches && !eligible) stopRegionEditFirstDemo()
  }, [eligible, matches])
  return matches && eligible && active ? active.snapshot : null
}
