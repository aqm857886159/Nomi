// 恢复事件：从项目日志里读回来、能一字不差接回画布的一笔。
// 日志里还有给人看的记录（Agent、供应商、审片），写之前遮过字。那些内容当成画布重放，图和提示词就坏了
// （0.25.0 / 0.25.1）。所以能重放的单独是一个类型，只有 eventLogRepository 的 readRecoveryTail 造得出来。
declare const recovered: unique symbol

export type CanvasRecoveryEvent = Readonly<{
  [recovered]: true
  seq: number
  type: `canvas.${string}`
  payload: Record<string, unknown>
}>
