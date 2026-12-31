/**
 * 执行器已经记过账的失败。一次失败只记一条：IPC 边界（tasks/taskIpcGuard）只补没人记过的「创建即失败」。
 * 只认对象本身，所以记账时给的必须是接下来原样抛出去的那一个。
 */
const recorded = new WeakSet<object>();

export function markFailureRecorded(thrown: unknown): void {
  if (thrown && typeof thrown === "object") recorded.add(thrown);
}

export function failureAlreadyRecorded(thrown: unknown): boolean {
  return typeof thrown === "object" && thrown !== null && recorded.has(thrown);
}
