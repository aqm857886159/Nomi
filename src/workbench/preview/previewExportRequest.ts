import type { ExportProgressStatus } from '../export/exportApi'
import { computeTimelineDuration } from '../timeline/timelineMath'
import type { TimelineState } from '../timeline/timelineTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import React from 'react'

/**
 * 顶栏「导出 MP4」↔ 预览播放器之间的**唯一**通路（合同 §2.2）。
 *
 * 导出的实现（ffmpeg 参数、进度、中止句柄）住在 TimelinePreview 里，它拿着 stage 尺寸与播放器句柄；
 * 按钮却按合同固定在应用顶栏。这里同时承担两个方向，两边都从这里取，杜绝字符串各写一遍：
 * - 下行：顶栏那张小卡里选好要哪几种画幅 → 一条条导（`requestPreviewExport`）；导出中再点同一颗胶囊 → 取消，剩下的不再开始（`requestPreviewExportCancel`）。
 * - 上行：预览的导出阶段/进度/取消收尾态 → 顶栏（`publishPreviewExportState` / `usePreviewExportState`）。
 */
export const PREVIEW_EXPORT_EVENT = 'nomi-preview-export'
/** 快捷键 → 顶栏把小卡打开。 */
export const PREVIEW_EXPORT_CARD_EVENT = 'nomi-preview-export-card'
const PREVIEW_EXPORT_CANCEL_EVENT = 'nomi-preview-export-cancel'

export function canExportPreviewTimeline(timeline: Pick<TimelineState, 'tracks' | 'textClips'>): boolean {
  return computeTimelineDuration(timeline) > 0
}

/**
 * 从导出契约 derive，只并上 UI 局部的 idle/error 两个标志——
 * 不再维护第二份四态联合（语义词表：canonical owner 是 exportApi 的 ExportProgressStatus）。
 */
export type PreviewExportStatus = ExportProgressStatus | 'idle' | 'error' | 'sending'

export type PreviewExportState = {
  readonly status: PreviewExportStatus
  /** 0–1，几条一起算。 */
  readonly progress: number
  /** 一次导几条时，正在导第几条（从 1 数）。 */
  readonly part?: { readonly index: number; readonly count: number }
  /** 已点击取消、正在等主进程终止编码子进程与清理半成品：短暂禁用按钮防连点重入。 */
  readonly cancelling?: boolean
}

export const PREVIEW_EXPORT_IDLE: PreviewExportState = { status: 'idle', progress: 0, cancelling: false }

/** 忙 = 有一个导出在做（MP4 的两个阶段，或正在送剪映）。同时只许有一个。判据只此一处，顶栏与预览共用（此前只有 TimelinePreview 私有一份）。 */
export function isPreviewExportBusy(status: PreviewExportStatus): boolean {
  return status === 'preparing' || status === 'converting' || status === 'sending'
}

/** 顶栏导出动作的阶段说明。 */
const PREVIEW_EXPORT_STAGE_KEYS = {
  preparing: 'timelinePreview.exportStage.preparing',
  converting: 'timelinePreview.exportStage.converting',
} as const

export function previewExportStageKey(
  status: PreviewExportStatus,
): (typeof PREVIEW_EXPORT_STAGE_KEYS)[keyof typeof PREVIEW_EXPORT_STAGE_KEYS] | null {
  return status === 'preparing' || status === 'converting'
    ? PREVIEW_EXPORT_STAGE_KEYS[status]
    : null
}

let previewExportState: PreviewExportState = PREVIEW_EXPORT_IDLE
const listeners = new Set<() => void>()

function subscribePreviewExportState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPreviewExportState(): PreviewExportState {
  return previewExportState
}

export function publishPreviewExportState(next: PreviewExportState): void {
  if (
    next.status === previewExportState.status
    && next.progress === previewExportState.progress
    && next.part?.index === previewExportState.part?.index
    && Boolean(next.cancelling) === Boolean(previewExportState.cancelling)
  ) {
    return
  }
  previewExportState = next
  for (const listener of [...listeners]) listener()
}

/** 测试与「离开预览页」用：把上行状态清回 idle。 @internal 只给测试用 */
export function resetPreviewExportState(): void {
  publishPreviewExportState(PREVIEW_EXPORT_IDLE)
}

export function usePreviewExportState(): PreviewExportState {
  return React.useSyncExternalStore(subscribePreviewExportState, getPreviewExportState, getPreviewExportState)
}

export function registerPreviewExportCancelHandler(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const listener = () => {
    handler()
  }
  window.addEventListener(PREVIEW_EXPORT_CANCEL_EVENT, listener)
  return () => {
    window.removeEventListener(PREVIEW_EXPORT_CANCEL_EVENT, listener)
  }
}

export function requestPreviewExport(aspects: readonly PreviewAspectRatio[]): void {
  window.dispatchEvent(new CustomEvent(PREVIEW_EXPORT_EVENT, { detail: aspects }))
}

export function openPreviewExportCard(): void {
  window.dispatchEvent(new Event(PREVIEW_EXPORT_CARD_EVENT))
}

/** 快捷键 ⇧⌘F → 预览画面全屏。同步派发，浏览器认得出是用户按的。 */
export const PREVIEW_FULLSCREEN_EVENT = 'nomi-preview-fullscreen'
export function requestPreviewFullscreen(): void {
  window.dispatchEvent(new Event(PREVIEW_FULLSCREEN_EVENT))
}

/** 时间轴上双击字幕、第一屏点「改这行字」→ 预览画面里打开那一条改字。预览还没画出来就先记着，它一出来就取走。 */
export const PREVIEW_TEXT_EDIT_EVENT = 'nomi-preview-text-edit'
let askedTextClip = ''
export function requestPreviewTextEdit(textClipId: string): void {
  askedTextClip = textClipId
  window.dispatchEvent(new Event(PREVIEW_TEXT_EDIT_EVENT))
}
export function takePreviewTextEdit(): string {
  const id = askedTextClip
  askedTextClip = ''
  return id
}

export function requestPreviewExportCancel(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(PREVIEW_EXPORT_CANCEL_EVENT))
}
