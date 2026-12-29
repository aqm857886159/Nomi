export const CANVAS_RUN_PREFIX = "canvas-";

/** 反查：单镜 Run 号 → 渲染层那一次的运行记录号（主进程报「这一镜还有一笔没收尾」时带上它，渲染层按号写自己那条记录）。 */
export function canvasRunRecordIdOf(runId: string): string {
  return runId.startsWith(CANVAS_RUN_PREFIX) ? runId.slice(CANVAS_RUN_PREFIX.length) : runId;
}
