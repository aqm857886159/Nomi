/**
 * 素材可用帧数的唯一换算入口（预览短音频检测、剪映草稿与时间轴建片共用）。
 * 音频/视频实测时长按四舍五入折算为帧数，避免 Math.floor 偏置与 Math.round 分叉导致误报少帧。
 */
export function availableSourceFrames(durationSeconds: number, fps: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0
  if (!Number.isFinite(fps) || fps <= 0) return 0
  return Math.round(durationSeconds * fps)
}
