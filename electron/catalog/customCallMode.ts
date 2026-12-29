import { isJsonRecord, nowIso, trim } from "../jsonUtils";
import { customCallPlan, type ResolvedCustomCallExecution } from "../shared/capabilityModeManifest";
import type { TaskRequest } from "../runtime";
import type { Mapping, Model } from "./types";

export type { ResolvedCustomCallExecution } from "../shared/capabilityModeManifest";

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function validModeStorageKey(value: string): boolean {
  return Boolean(value) && value !== "__proto__" && value !== "prototype" && value !== "constructor";
}

/**
 * customCall 的增量合并规则：undefined 保留全部，null 删除全部；对象里 script / modes 都是局部 patch。
 * 这样编辑一个模式不会误删通用 fallback 或其他模式，重拉模型（完全不带 customCall）也不会清用户数据。
 */
export function normalizeCustomCall(
  raw: unknown,
  existing: Model["customCall"] | undefined,
  updatedAt = nowIso(),
): Model["customCall"] | undefined {
  if (raw === null) return undefined;
  if (raw === undefined || !isJsonRecord(raw)) return existing;

  let script = existing?.script;
  if (hasOwn(raw, "script")) script = trim(raw.script) || undefined;

  let modes: NonNullable<Model["customCall"]>["modes"] = existing?.modes
    ? Object.fromEntries(Object.entries(existing.modes))
    : {};
  if (hasOwn(raw, "modes")) {
    if (raw.modes === null) {
      modes = {};
    } else if (isJsonRecord(raw.modes)) {
      for (const [rawModeId, entry] of Object.entries(raw.modes)) {
        const modeId = rawModeId.trim();
        if (!validModeStorageKey(modeId)) continue;
        const modeScript = isJsonRecord(entry) ? trim(entry.script) : "";
        if (!modeScript) delete modes[modeId];
        else modes[modeId] = { script: modeScript, updatedAt };
      }
    }
  }

  if (!script && Object.keys(modes).length === 0) return undefined;
  return {
    ...(script ? { script } : {}),
    ...(Object.keys(modes).length > 0 ? { modes } : {}),
    updatedAt,
  };
}

/** 只接受声明中匹配的方式，不能借用同一种任务下另一个方式的调用。 */
export function resolveCustomCallExecution(
  model: Model,
  request: TaskRequest,
  mapping: Mapping | null,
): ResolvedCustomCallExecution | null {
  const plan = customCallPlan(model);
  if (!plan) return null;
  const taskKind = mapping?.taskKind || request.kind;
  const selected = request.extras?.archetype;
  const archetypeId = isJsonRecord(selected) ? trim(selected.id) : "";
  const modeId = isJsonRecord(selected) ? trim(selected.modeId) : trim(request.extras?.modeId);
  if (archetypeId && archetypeId !== plan.manifest?.archetypeId) return null;
  const chosen = modeId || (!archetypeId && plan.manifest?.defaultModeId);
  const call = chosen ? plan.modes.get(chosen) : undefined;
  if (call?.taskKind === taskKind) return call;
  return !archetypeId && !modeId && plan.legacy?.taskKind === taskKind ? plan.legacy : null;
}
