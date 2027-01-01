// 列表卡 / 大详情、指向元素与付费卡的摘要从节点读的几件小事实（画幅、时长）。纯函数，只读节点。
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { nodeAspectRatioValue } from '../../generationCanvas/nodes/aspectRatio'
import { normalizeAspectRatioToWH } from '../../../../electron/shared/aspectRatioValue'
import { admitNumber, isFiniteNumber, paramSeconds } from '../../../../electron/shared/videoCapabilities/paramValue'

/** 节点此刻的比例，印成「W:H」（具名档 `landscape_16_9` 印成 16:9）。读的是画布节点形状同一个值（`nodeAspectRatioValue`）。 */
export function readAspect(node: GenerationCanvasNode | undefined): string | null {
  return normalizeAspectRatioToWH(nodeAspectRatioValue(node))
}

/** 这一次要它出几秒，只读参数。花钱前说的是这个数；没定或「自动」= null。 */
export function requestedDurationSeconds(node: GenerationCanvasNode): number | null {
  const requested = paramSeconds(node.meta)
  return requested !== undefined && requested > 0 ? requested : null
}

/** 这个节点上的片子多长：出过的读真实长度，没出过才读参数。 */
export function readDurationSeconds(node: GenerationCanvasNode): number | null {
  const result = node.result?.durationSeconds
  if (isFiniteNumber(result) && result > 0) return result
  const measured = admitNumber(node.meta?.videoDuration)
  if (measured !== undefined && measured > 0) return measured
  return requestedDurationSeconds(node)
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
