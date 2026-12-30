// 列表卡 / 大详情、指向元素与付费卡的摘要从节点读的几件小事实（画幅、时长）。纯函数，只读节点。
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { nodeAspectRatioValue } from '../../generationCanvas/nodes/aspectRatio'
import { normalizeAspectRatioToWH } from '../../../../electron/shared/aspectRatioValue'
import { admitNumber, isFiniteNumber } from '../../../../electron/shared/videoCapabilities/paramValue'

/** 节点此刻的比例，印成「W:H」（具名档 `landscape_16_9` 印成 16:9）。读的是画布节点形状同一个值（`nodeAspectRatioValue`）。 */
export function readAspect(node: GenerationCanvasNode | undefined): string | null {
  return normalizeAspectRatioToWH(nodeAspectRatioValue(node))
}

export function readDurationSeconds(node: GenerationCanvasNode): number | null {
  // 视频时长经值门读（字符串时长档案存的 "12" 以前在这里读不出来，卡上不显示秒数）。
  const value = node.kind === 'audio' ? node.result?.durationSeconds : admitNumber(node.meta?.duration)
  return isFiniteNumber(value) && value > 0 ? value : null
}

/** 整条片子的长短写成 m:ss（「0:30」「2:41」）。先取整再拆分，59.6 秒不会写成 0:60。 */
export function formatClock(seconds: number): string {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function formatSeconds(seconds: number): string {
  const whole = Math.round(seconds)
  return whole >= 60 ? `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}` : `${whole}s`
}
