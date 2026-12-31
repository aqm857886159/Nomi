import { BoundedCache } from "../shared/boundedCache";
import type { CachedTask } from "../taskTypes";
/** Shared async-generation cache owner; a live entry represents work still awaiting a terminal result. */
export type TaskScope = { projectId?: string; vendor?: string };
export function taskKey(id: string, scope: TaskScope) {
  return JSON.stringify([id, scope.projectId ?? "", scope.vendor ?? ""]);
}

export class TaskIndex<T> {
  private readonly entries: BoundedCache<string, T>;
  constructor(maxEntries: number, ttlMs: number) {
    this.entries = new BoundedCache({ maxEntries, ttlMs });
  }
  get size() { return this.entries.size; }
  clear() { this.entries.clear(); }
  set(id: string, value: T, scope: TaskScope) { this.entries.set(taskKey(id, scope), value); }
  matching(id: string, scope: TaskScope) {
    if (scope.projectId && scope.vendor) {
      const key = taskKey(id, scope);
      return this.entries.has(key) ? [key] : [];
    }
    const keys: string[] = [];
    for (const [key] of this.entries.entries()) {
      const [remote, project, vendor] = JSON.parse(key);
      if (remote === id && (!scope.projectId || project === scope.projectId) && (!scope.vendor || vendor === scope.vendor)) keys.push(key);
    }
    return keys;
  }
  get(id: string, scope: TaskScope = {}) {
    const keys = this.matching(id, scope);
    return keys.length === 1 ? this.entries.get(keys[0]) : undefined;
  }
  delete(id: string, scope?: TaskScope) {
    if (scope) return this.entries.delete(taskKey(id, scope));
    const keys = this.matching(id, {});
    return keys.length === 1 && this.entries.delete(keys[0]);
  }
}
class TaskCache extends TaskIndex<CachedTask> {
  override set(id: string, value: CachedTask) { super.set(id, value, value); }
}
export const taskCache = new TaskCache(200, 60 * 60 * 1000);
export function hasInFlightTasks(): boolean { return taskCache.size > 0; }
