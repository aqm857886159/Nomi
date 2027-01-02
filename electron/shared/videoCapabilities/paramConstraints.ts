/**
 * Single owner: "what does a model archetype allow for this parameter?"
 *
 * 这份文件是**参数合法性与时长范围的唯一语义 owner**（R14.1 / P1）。在它之前，同一个问题
 * 在仓库里有三个互不认识的答案：
 *   - `recommendation.ts` 有 `numericOptions` / `nearestNumber` 与 duration 的 min-max clamp；
 *   - `planResolver.ts` 又抄了一份 `numericOptionValues` / `nearestEnumValue` / `clampToDurationRange`；
 *   - `electron/shared/canvas/plannedNodeMeta.ts` 的 `isValidParamValue` 用
 *     `String(option.value) === String(value)` 判枚举，而 planResolver 用严格 `===`——
 *     于是 `{"duration": "5"}` 这一个输入在两条路径上得到两个不同的答案（一条静默回落默认、
 *     一条报 `param.value`）。
 *
 * 现在的分工（写清楚谁是 owner，见 `docs/plan/2026-09-07-generation-strategy-resolver.md`）：
 *   - **合法性判定**（值在不在允许集合内、范围内）只有这里一份 → `isParamValueAllowed`；
 *   - **不合法之后怎么办**是各调用方的策略，故意不同、各自注释：
 *       · `plannedNodeMeta` 丢弃并回落档案默认（落节点时不能把非法值写进持久化 meta）；
 *       · `planResolver` 钳值并产出结构化 issue（审阅面要告诉用户「被改成了什么、为什么」）。
 *
 * 纯函数，无 Electron / React / i18n / 文件系统依赖：renderer 与主进程共用同一份判据。
 *
 * 值的**类型**不归这里：`5` 和 `"5"` 是不是同一档，由门口（paramValue.ts 的声明门 + 值门）先规整成一种，这里只判规整后的值。
 */
import { admitNumber, declaredNumericOptions, isFiniteNumber, isWholeNumber } from "./paramValue";
import type { ArchetypeMode, ModelParameterControl } from "./types";

/** 在一组档位里取离 `wanted` 最近的那个（档位非空时才有意义）。 */
export function nearestNumber(wanted: number, values: readonly number[]): number {
  return values.reduce((nearest, value) => {
    const distance = Math.abs(value - wanted);
    const best = Math.abs(nearest - wanted);
    return distance < best || (distance === best && value < nearest) ? value : nearest;
  }, values[0]!);
}

/** 整数档等距时取较小值，和离散档一致，避免多算一秒或一张。 */
export function nearestWhole(value: number): number {
  const low = Math.floor(value);
  return value - low > 0.5 ? low + 1 : low;
}

/** 含自动档或数字串档位的下拉，也要守住数值边界。 */
export function hasNumericBounds(control: ModelParameterControl): boolean {
  return control.type === "number" || (control.type === "select" && control.options.some(option => admitNumber(option.value) !== undefined));
}

/** 只替有数值距离的档位找邻居。保留声明里的类型和小数精度，不把「自动」算成可比较的数字档。 */
export function nearestParameterValue(control: ModelParameterControl, stored: unknown): string | number | undefined {
  const wanted = admitNumber(stored);
  if (wanted === undefined) return undefined;
  if (control.options.length) {
    const tiers = control.options.flatMap(({ value }) => {
      const n = admitNumber(value);
      return n === undefined || n === control.autoValue ? [] : [n];
    });
    if (!tiers.length) return undefined;
    const selected = nearestNumber(wanted, tiers);
    const raw = control.options.find(option => admitNumber(option.value) === selected)?.value;
    return typeof raw === "string" ? raw : selected;
  }
  if (control.type !== "number" || Object.is(wanted, control.autoValue)) return undefined;
  if (control.min !== undefined && control.max !== undefined && control.min > control.max) return undefined;
  const next = control.step === 1 ? nearestWhole(wanted) : wanted;
  return Math.max(control.min ?? -Infinity, Math.min(control.max ?? Infinity, next));
}

/** 一个参数的合法取值范围：枚举档位（`enum` 非空）或连续区间。 */
export type ParamRange = { min: number; max: number; enum?: number[] };

/** For each reachable sum above the shortest clips, record the fewest clips
 * needed to add those seconds. Fill the other slots with the shortest tier. */
export function tieredDurations(seconds: number, minimum: number, limit: number, tiers: readonly number[]): number[] {
  const shortest = Math.min(...tiers);
  const increments = tiers.filter(t => t > shortest).map(t => t - shortest);
  let best = { count: minimum, extra: 0, total: Infinity };
  const upgrades: number[] = [];
  const lastStep: number[] = [];
  // Once we pass the target, at most one more tier increment is needed.
  const maxExtra = Math.max(0, seconds - minimum * shortest) + Math.max(0, ...increments);
  for (let extra = 0; extra <= maxExtra; extra++) {
    upgrades[extra] = extra === 0 ? 0 : Infinity;
    for (const step of increments) {
      if (step <= extra && upgrades[extra - step] + 1 < upgrades[extra]) {
        upgrades[extra] = upgrades[extra - step] + 1;
        lastStep[extra] = step;
      }
    }
    if (upgrades[extra] > limit) continue;
    const count = Math.max(minimum, upgrades[extra], Math.ceil((seconds - extra) / shortest));
    const total = count * shortest + extra;
    if (count <= limit && (total < best.total || (total === best.total && count < best.count))) {
      best = { count, extra, total };
      if (total === seconds && count === minimum) break;
    }
  }
  const durations = Array<number>(best.count).fill(shortest);
  for (let i = 0, extra = best.extra; extra > 0; i++) {
    const step = lastStep[extra];
    durations[i] += step;
    extra -= step;
  }
  return durations;
}

export function durationAllowed(value: number, range: ParamRange): boolean {
  return Number.isFinite(value)
    && value > 0
    && value >= range.min
    && value <= range.max
    && (!range.enum || range.enum.includes(value));
}

/** Cover the requested performance time using supported generation durations. */
export function allocateDuration(total: number, range: ParamRange, single = false): number[] {
  const { min, max, enum: tiers } = range;
  if (!Number.isFinite(total) || total <= 0 || !(min > 0 && max >= min)) return [];
  if (tiers && (!tiers.length || !tiers.every(t => Number.isSafeInteger(t) && t > 0))) return [];

  const seconds = Math.ceil(total);
  const count = Math.ceil(seconds / max);
  if (single && count > 1) return [];

  const pieces = tiers
    ? tieredDurations(seconds, count, single ? 1 : Math.ceil(seconds / min), tiers)
    : Array.from({ length: count }, (_, i) =>
        Math.max(min, Math.min(max, seconds - i * max - (count - i - 1) * min)));

  return pieces.every(piece => durationAllowed(piece, range))
    && pieces.reduce((sum, piece) => sum + piece, 0) >= total
    ? pieces
    : [];
}

/** 读出某个数值参数的合法范围。读不到（无此参数 / 既无档位也无 min-max）= null。 */
export function numericRangeOf(control: ModelParameterControl | undefined): ParamRange | null {
  if (!control) return null;
  const options = declaredNumericOptions(control);
  if (options.length > 0) return { min: Math.min(...options), max: Math.max(...options), enum: options };
  if (typeof control.min === "number" && typeof control.max === "number") return { min: control.min, max: control.max };
  return null;
}

/** 模式的 duration 合法范围（档案数值是唯一真相源；模式没有 duration 参数 = null）。 */
export function modeDurationRange(mode: ArchetypeMode): ParamRange | null {
  return numericRangeOf(mode.params.find((item) => item.key === "duration"));
}

/**
 * 「自动」档按最长时长估：这组方式里键为 `key` 的数字控件，声明的 `autoValue` 正是 `value`（时长 -1 或字符串 "auto"）时，
 * 返回它们 `max` 里最大的那个——估价按它给上限「≤」。不是自动档、或没声明 max → undefined。
 */
export function autoTierCeiling(modes: readonly Pick<ArchetypeMode, "params">[], key: string, value: unknown): number | undefined {
  const wanted = value === "auto" ? value : admitNumber(value);
  if (wanted === undefined) return undefined;
  const ceilings = modes.flatMap((mode) => mode.params)
    .filter((control) => control.key === key && control.type === "number" && Object.is(control.autoValue, wanted))
    .map((control) => control.max)
    .filter(isFiniteNumber);
  return ceilings.length > 0 ? Math.max(...ceilings) : undefined;
}

/**
 * 参考视频未测出时长时，从档案的参考视频 / 源视频槽读出最长能收的总秒数上限（用于 `-input` 档给「最多约 X」）。
 * 优先取 `maxTotalSeconds`；仅声明单段 `maxSeconds` 时按条数（至少 1 条，不超过槽 `max`）算上限。档案没写上限 → undefined。
 */
export function referenceVideoDurationCeiling(
  modes: readonly Pick<ArchetypeMode, "id" | "slots" | "fixedParams">[],
  options?: { modeId?: string; clipCount?: number; omniTaskType?: string },
): number | undefined {
  const modeId = options?.modeId;
  const matching = modeId
    ? modes.filter((mode) => mode.id === modeId)
    : options?.omniTaskType
      ? modes.filter((mode) => mode.fixedParams?.omni_reference_task_type === options.omniTaskType)
      : modes;
  const pool = matching.length > 0 ? matching : modes;
  const clips = Math.max(1, options?.clipCount ?? 1);
  const ceilings: number[] = [];
  for (const mode of pool) {
    for (const slot of mode.slots) {
      if (slot.kind !== "video_ref" && slot.kind !== "source_video") continue;
      const limits = slot.durationLimits;
      if (!limits) continue;
      if (isFiniteNumber(limits.maxTotalSeconds) && limits.maxTotalSeconds > 0) {
        ceilings.push(limits.maxTotalSeconds);
      } else if (isFiniteNumber(limits.maxSeconds) && limits.maxSeconds > 0) {
        const boundedCount = slot.max !== undefined ? Math.min(clips, slot.max) : clips;
        ceilings.push(limits.maxSeconds * Math.max(1, boundedCount));
      }
    }
  }
  return ceilings.length > 0 ? Math.max(...ceilings) : undefined;
}

/** 把想要的数值钳进合法集合：枚举取最近档，区间取四舍五入后 clamp。 */
export function clampToRange(wanted: number, range: ParamRange): { value: number; changed: boolean } {
  const raw = Number.isFinite(wanted) ? wanted : range.min;
  const rounded = nearestWhole(raw);
  const value = range.enum ? nearestNumber(raw, range.enum) : Math.min(range.max, Math.max(range.min, rounded));
  return { value, changed: Math.abs(value - raw) > 1e-9 };
}

/**
 * 唯一的「这个值合法吗」判据。**值先过门**（`admitParamValue`）再问这里：同一档位从 agent 的 JSON、IPC 信封、持久化 meta
 * 进来可能是 `5` 也可能是 `"5"`，门口已经规整成控件声明的那一种，所以这里按值严格比（`Object.is`）。
 * 以前这里按字符串形比，等于在门里再写一个解析器：判「合法」的是 `"8"`，后面按 typeof 分流的地方却把它当成别的东西。
 */
export function isParamValueAllowed(control: ModelParameterControl, value: string | number | boolean): boolean {
  if (control.options.length > 0) return control.options.some((option) => Object.is(option.value, value));
  if (control.type === "number") {
    if (control.autoValue !== undefined && Object.is(value, control.autoValue)) return true;
    if (!isFiniteNumber(value)) return false;
    if (control.step === 1 && !isWholeNumber(value)) return false;
    if (control.min !== undefined && value < control.min) return false;
    if (control.max !== undefined && value > control.max) return false;
    return true;
  }
  if (control.type === "boolean") return typeof value === "boolean";
  return true;
}
