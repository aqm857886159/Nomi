/** 行高三档：行高与关键帧（16:9）尺寸（紧凑 44 · 标准 58 · 大图 92，见 docs/plan/2026-10-18-shot-table-node.md 图 4）。 */
export type ShotTableRowHeight = 'compact' | 'standard' | 'large'

export const SHOT_TABLE_ROW_METRICS: Record<ShotTableRowHeight, { row: number; thumbWidth: number; thumbHeight: number }> = {
  compact: { row: 44, thumbWidth: 52, thumbHeight: 30 },
  standard: { row: 58, thumbWidth: 68, thumbHeight: 38 },
  large: { row: 92, thumbWidth: 140, thumbHeight: 78 },
}

/** 一格画面在这一档行高里多大：竖片按高、横片按宽，不裁成别的比例。 */
export function frameInRow(metrics: { thumbWidth: number; thumbHeight: number }, aspect = metrics.thumbWidth / metrics.thumbHeight): { width: number; height: number } {
  const width = Math.min(metrics.thumbWidth, metrics.thumbHeight * aspect)
  return { width: Math.round(width), height: Math.round(width / aspect) }
}
