import type { CanvasReadSurfaceRegistry } from "./canvasReadSurfaceRegistry";

/** 测试里「打开一个项目」的最短写法：和产品同一个次序——先为打开登记并读盘，再提交。 */
export async function openAndCommit(
  registry: Pick<CanvasReadSurfaceRegistry, "readForOpening" | "commitCanvasRead">,
  owner: Parameters<CanvasReadSurfaceRegistry["commitCanvasRead"]>[0],
  input: Parameters<CanvasReadSurfaceRegistry["commitCanvasRead"]>[1],
  // 纯注册表测试自己解析身份。使用真实运行时的测试必须传入隔离项目的读盘函数。
  readProject: (projectId: string) => Promise<unknown> = async () => ({}),
): ReturnType<CanvasReadSurfaceRegistry["commitCanvasRead"]> {
  // 等实际读取完成，只有登记还没有原件证据，不能提交。
  await registry.readForOpening(owner, input, () => readProject(input.projectId));
  return registry.commitCanvasRead(owner, input);
}
