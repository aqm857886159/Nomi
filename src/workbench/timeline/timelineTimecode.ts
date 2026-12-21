

/** 帧 → `0:03.00`。给属性面板的「起点」这类要精确对齐的读数。 */
export function timelineTimecodePrecise(frame: number, fps: number): string {
  const safeFps = fps > 0 ? fps : 30
  const total = Math.max(0, frame) / safeFps
  const minutes = Math.floor(total / 60)
  return `${minutes}:${(total - minutes * 60).toFixed(2).padStart(5, '0')}`
}

/** 帧长 → 秒数字符串（不带单位，调用方自己拼 i18n 的「秒」）。 */
export function timelineSeconds(frames: number, fps: number, digits = 2): string {
  const safeFps = fps > 0 ? fps : 30
  return (Math.abs(frames) / safeFps).toFixed(digits)
}
