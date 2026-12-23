/**
 * 截帧菜单与新卡标题共用的时间码（`0:07.2`，精确到 0.1 秒）。
 *
 * 「说的 = 做的」靠一件事：菜单显示的是 `roundFrameSeconds(播放头)`，截出来的也是同一个数——
 * 显示和动作读同一个值，不是各自再取一次播放头（播放中取两次一定对不上）。
 */
export function roundFrameSeconds(seconds: number): number {
  return Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 10) / 10
}

/** `decimals`：要分得清前后两帧时给 2（一段最后一帧四舍五入到 0.1 秒，会和下一段的开头写成同一个时间）。 */
export function frameTimecode(seconds: number, decimals: 1 | 2 = 1): string {
  const unit = 10 ** decimals
  const ticks = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * unit)
  const whole = Math.floor(ticks / unit)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${String(ticks % unit).padStart(decimals, '0')}`
}
