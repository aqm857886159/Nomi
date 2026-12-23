import type { CanvasReadSurfaceRegistry } from "./canvasReadSurfaceRegistry";

/** 测试里「打开一个项目」的最短写法：和产品同一个次序——先为打开登记并读盘，再提交。 */
export function openAndCommit(
  registry: Pick<CanvasReadSurfaceRegistry, "readForOpening" | "commitCanvasRead">,
  owner: Parameters<CanvasReadSurfaceRegistry["commitCanvasRead"]>[0],
  input: Parameters<CanvasReadSurfaceRegistry["commitCanvasRead"]>[1],
): ReturnType<CanvasReadSurfaceRegistry["commitCanvasRead"]> {
  // 登记在 readForOpening 的第一拍里完成；读盘本身的成败不是这些测试的题目（见 canvasReadSurfaceRegistry.test.ts）。
  void registry.readForOpening(owner, input, async () => ({})).catch(() => undefined);
  return registry.commitCanvasRead(owner, input);
}
