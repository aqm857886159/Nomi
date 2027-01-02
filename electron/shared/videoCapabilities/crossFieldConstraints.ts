/**
 * Pure capability projections shared by UI and request validation.
 *
 * 「这个方式收不收这些输入」只在这里判（概念 generation.mode-params 的 write_api）：参数 ↔ 参数、参数 ↔ 参考槽
 * （`when: { slotEmpty }`）、槽下限、`requiresAnyOf`、`excludes`、参考合计。面板收窄选项和主进程发送前读的是同一组规则。
 * `excludes` 在校验里仍报 excluded；发送口按方式列表留下更靠前的一侧，把另一侧的键拿掉再发（接口写的是省略，不是整单作废）。
 */
import { classifyAssetValue } from '../../catalog/assetValueScheme';
import { SLOT_ACCEPTS } from '../modelArchetypes/anchorPolicy';
import { modeForInputs, slotCountsForMode, type ModeInput } from '../modelArchetypes/modeForInputs';
import type { ModelArchetype } from '../modelArchetypes/types';
import { hasNumericBounds, isParamValueAllowed, nearestParameterValue } from './paramConstraints';
import { admitParamValue, isFiniteNumber, isWholeNumber } from './paramValue';
import { parametersAfterEdit } from './resolveModelParams';
import type { ArchetypeMode, ArchetypeReferenceSlotKind, ModelArchetypeVariant, ModelParameterControl } from './types';

/** Whether a model variant permits using the given mode id (omitted `allowedModeIds` means all modes). */
export function variantAllowsMode(variant: Pick<ModelArchetypeVariant, 'allowedModeIds'> | null | undefined, modeId: string): boolean {
  return !variant?.allowedModeIds || variant.allowedModeIds.includes(modeId);
}

type Values = Record<string, unknown>;

/** Measurements belong to the selected asset. Missing evidence never erases a measurement. */
export type MeasuredReference = { kind: 'video_ref' | 'audio_ref'; seconds: number };
export type ReferenceDurationEvidence = MeasuredReference | { kind: 'conflict' };

export function mergeReferenceDurations(
  previous: ReferenceDurationEvidence | undefined,
  next: ReferenceDurationEvidence | null,
): ReferenceDurationEvidence | undefined {
  if (!next) return previous;
  if (!previous) return next;
  if (previous.kind === 'conflict' || next.kind === 'conflict'
      || previous.kind !== next.kind) return { kind: 'conflict' };
  const seconds = Math.max(previous.seconds, next.seconds);
  const difference = seconds - Math.min(previous.seconds, next.seconds);
  // Compare at measurement precision. Retain the larger raw value for the provider's limit.
  if (difference + Number.EPSILON * seconds >= 0.1) return { kind: 'conflict' };
  return { kind: previous.kind, seconds };
}

type DurationIssue =
  | { kind: 'referenceTooShort' | 'referenceTooLong' | 'referenceTotalTooLong'; label: string; seconds: number }
  | { kind: 'referenceDurationConflict'; label: string; seconds?: undefined };

/** 只核最终落槽的素材。未知时长不能证明超限，也不能抵消已经超限的部分。 */
export function referenceDurationIssue(
  mode: ArchetypeMode,
  input: Readonly<Values>,
  measured: ReadonlyMap<string, ReferenceDurationEvidence | null>,
): DurationIssue | undefined {
  for (const slot of mode.slots) {
    const limits = slot.durationLimits;
    if (!limits || !slot.inputKey) continue;
    const raw = input[slot.inputKey];
    const urls = Array.isArray(raw) ? raw : [raw];
    let total = 0;
    for (const url of urls) {
      const item = typeof url === 'string' ? measured.get(url) : undefined;
      if (item?.kind === 'conflict') return { kind: 'referenceDurationConflict', label: slot.label };
      if (!item || item.kind !== slot.kind || !isFiniteNumber(item.seconds) || item.seconds <= 0) continue;
      if (limits.minSeconds !== undefined && item.seconds < limits.minSeconds) {
        return { kind: 'referenceTooShort', label: slot.label, seconds: limits.minSeconds };
      }
      if (limits.maxSeconds !== undefined && item.seconds > limits.maxSeconds) {
        return { kind: 'referenceTooLong', label: slot.label, seconds: limits.maxSeconds };
      }
      total += item.seconds;
    }
    const cap = limits.maxTotalSeconds;
    // 允许浮点求和的末位误差，绝不按计费秒数取整或截断。
    if (cap !== undefined && total - cap > Number.EPSILON * cap * urls.length) {
      return { kind: 'referenceTotalTooLong', label: slot.label, seconds: cap };
    }
  }
}

export type ReferenceCounts = Partial<Record<ArchetypeReferenceSlotKind, number>>;
/**
 * 主进程发送前数到的输入，带「看不看得清」：
 *   · seen：判定手里的请求体就是真要发的那份。`counts` = 发得出去的件数；`unrouted` = 调用方给了、但这条路的请求体
 *     根本没有这一族素材的位置（发出去一定丢）的件数。
 *   · unseen：请求体不是真要发的那份（自定义脚本接管等），只知道调用方交了多少（下限）。判定见到它不产生任何
 *     「缺 / 不够 / 超」类违例——看不清就不拒，交给上游。
 * 画布 / 预览传的普通 ReferenceCounts 等于 seen 且 unrouted 为空。
 */
export type ModeInputEvidence =
  | { readonly route: 'seen'; readonly counts: ReferenceCounts; readonly unrouted: ReferenceCounts }
  | { readonly route: 'unseen'; readonly counts: ReferenceCounts };
type OptionConstraint = NonNullable<ModelParameterControl['optionConstraints']>[number];
const sameValue = (a: unknown, b: unknown): boolean => String(a) === String(b);

/**
 * 一条约束此刻生不生效。参考槽条件只在调用方给了计数时判：不给计数（不知道连了什么）= 不生效，
 * 免得在看不到输入的地方（Agent 预览、计划里的方式）把选项收窄错。
 */
function ruleActive(rule: OptionConstraint, effective: Values, counts: ReferenceCounts | undefined): boolean {
  if ('slotEmpty' in rule.when) return counts !== undefined && (counts[rule.when.slotEmpty] ?? 0) === 0;
  return sameValue(effective[rule.when.key], rule.when.value);
}

function ruleAllows(rule: OptionConstraint, value: unknown): boolean {
  if ('values' in rule) return rule.values.some(item => sameValue(item, value));
  return isFiniteNumber(value) && value >= (rule.min ?? -Infinity) && value <= rule.max;
}

function emptyRange(control: ModelParameterControl): boolean {
  return control.min !== undefined && control.max !== undefined && control.max < control.min;
}

export type ParameterOptionFilter = (key: string, value: unknown) => boolean;

export function constrainParameterControls(
  controls: readonly ModelParameterControl[], values: Values, counts?: ReferenceCounts, allowed?: ParameterOptionFilter,
  purpose: 'edit' | 'request' = 'edit',
): ModelParameterControl[] {
  const effective = Object.fromEntries(controls.map(control => [control.key, values[control.key] ?? control.defaultValue]));
  return controls.map(control => {
    // 发送已有的「保留原声」却没视频，交给缺槽检查明确拒绝，不能改成自动。数值限制始终按实发参考算。
    const slots = purpose === 'request' && !hasNumericBounds(control) ? undefined : counts;
    const active = control.optionConstraints?.filter(rule => ruleActive(rule, effective, slots));
    const budget = control.sharedSlotBudget;
    const remaining = budget && counts ? budget.max - (counts[budget.slot] ?? 0) : Infinity;
    if (!allowed && !active?.length && remaining === Infinity) return control;
    // Only discrete tiers have choices. Contiguous numbers carry their actual bounds all the way to send.
    if (control.type === 'number' && !control.options.length) {
      let min = control.min ?? -Infinity;
      let max = Math.min(control.max ?? Infinity, remaining);
      for (const rule of active ?? []) {
        if ('values' in rule) continue;
        min = Math.max(min, rule.min ?? -Infinity);
        max = Math.min(max, rule.max);
      }
      if (min === (control.min ?? -Infinity) && max === (control.max ?? Infinity)) return control;
      const narrowed = { ...control, min: Number.isFinite(min) ? min : undefined, max: Number.isFinite(max) ? max : undefined };
      if (emptyRange(narrowed)) return { ...narrowed, defaultValue: undefined };
      if (control.defaultValue === undefined || isParamValueAllowed(narrowed, control.defaultValue)) return narrowed;
      return { ...narrowed, defaultValue: nearestParameterValue(narrowed, control.defaultValue) };
    }
    const options = control.options.filter(option =>
      (!allowed || allowed(control.key, option.value)) &&
      (remaining === Infinity || (isFiniteNumber(option.value) && option.value <= remaining)) &&
      (!active || active.every(rule => ruleAllows(rule, option.value))));
    if (options.length === control.options.length && !active?.length && remaining === Infinity) return control;
    const defaultValue = options.find(option => sameValue(option.value, control.defaultValue))?.value
      ?? nearestParameterValue({ ...control, options }, control.defaultValue) ?? options[0]?.value;
    return { ...control, options, defaultValue };
  });
}

/** 编辑、报价和提交复查都以这次真正可选的档位计算。 */
export function resolveParameterBounds(
  controls: readonly ModelParameterControl[], values: Values, counts?: ReferenceCounts,
  scope: 'all' | 'numeric' | 'dependent' | 'request' | { previousCounts: ReferenceCounts } = 'all', allowed?: ParameterOptionFilter,
) {
  // 上游档位也可能被调整。每轮用新条件重算，但取最近档时始终和原值比较，防止经过窄档后再也回不去。
  const relevant = (control: ModelParameterControl) => {
    if (typeof scope === 'object') {
      // 只有这次手势刚清空的槽才改变相关语义选择。旧稿已缺视频，增删一张图片不能把原声改掉。
      return hasNumericBounds(control) || control.optionConstraints?.some(({ when }) =>
        'slotEmpty' in when && (scope.previousCounts[when.slotEmpty] ?? 0) > 0 && counts !== undefined && (counts[when.slotEmpty] ?? 0) === 0);
    }
    return scope === 'numeric' ? hasNumericBounds(control)
      : scope !== 'dependent' || control.optionConstraints?.length || control.sharedSlotBudget;
  };
  const triggers = new Set(controls.flatMap(control => control.optionConstraints?.flatMap(
    ({ when }) => 'key' in when ? [when.key] : [],
  ) ?? []));
  const resolve = (current: Values) => {
    const choices = constrainParameterControls(controls, current, counts, allowed, scope === 'request' ? 'request' : 'edit');
    const unavailable = choices.find((control, index) => relevant(controls[index]!) && !control.retainUnavailableValue
      && (emptyRange(control) || (controls[index]!.options.length && !control.options.length)))?.key;
    const resolved = parametersAfterEdit(choices.filter((_, index) => relevant(controls[index]!)), values);
    return { ...resolved, unavailable };
  };
  let result = resolve(values);
  if (!triggers.size) return result;
  let current = values;
  // 无环时最多传播到最后一项。声明形成矛盾环时保留原数，不生成不确定的报价。
  for (let depth = 0; ; depth++) {
    const changed = [...triggers].find(key => !Object.is(result.params[key], current[key]));
    if (!changed) return result;
    if (depth === triggers.size) return { params: values, changes: [], unavailable: changed };
    current = result.params;
    result = resolve(current);
  }
}

/** Only conditional selections are corrected; ordinary parameter semantics remain with their owner. */
export function normalizeConditionalParameters(controls: ModelParameterControl[], values: Values, counts?: ReferenceCounts): Values {
  return resolveParameterBounds(controls, values, counts, 'dependent').params;
}

export function remainingReferenceCapacity(mode: Pick<ArchetypeMode, 'slots' | 'maxTotalReferences'>, counts: ReferenceCounts): number {
  if (mode.maxTotalReferences === undefined) return Infinity;
  return Math.max(0, mode.maxTotalReferences - mode.slots.reduce((sum, slot) => sum + (counts[slot.kind] ?? 0), 0));
}

/** 请求参数里某个槽键带了几件参考（数组按项数、非空字符串 / 对象算一件）。 */
export function referenceValueCount(value: unknown): number {
  if (Array.isArray(value)) return value.filter(item => (typeof item === 'string' ? item.trim() !== '' : item !== null && item !== undefined)).length;
  if (typeof value === 'string') return value.trim() ? 1 : 0;
  return value !== null && typeof value === 'object' ? 1 : 0;
}

/**
 * 互斥槽同时有料时，留下方式列表里更靠前、且自己也有料的那一侧，返回要拿掉的槽。
 * 接口写的是「用了这边就省略另一边」，不是整单不发。
 */
export function slotsOmittedByExcludes(
  mode: ArchetypeMode,
  filled: (kind: ArchetypeReferenceSlotKind) => boolean,
): ArchetypeReferenceSlotKind[] {
  const omit: ArchetypeReferenceSlotKind[] = [];
  const omitted = new Set<ArchetypeReferenceSlotKind>();
  for (const slot of mode.slots) {
    if (omitted.has(slot.kind) || !slot.excludes?.length || !filled(slot.kind)) continue;
    for (const other of slot.excludes) {
      if (!filled(other) || omitted.has(other)) continue;
      omitted.add(other);
      omit.push(other);
    }
  }
  return omit;
}

/** 只按槽的 inputKey 数（没给 counts 时的读法；调用方有降级后的逐槽计数就传 counts）。 */
function countsFromInputKeys(mode: ArchetypeMode, values: Values): ReferenceCounts {
  const counts: ReferenceCounts = {};
  for (const slot of mode.slots) {
    const count = slot.inputKey ? referenceValueCount(values[slot.inputKey]) : 0;
    counts[slot.kind] = (counts[slot.kind] ?? 0) + count;
  }
  return counts;
}

export type ModeConstraintViolation =
  | { kind: 'parameter'; key: string }
  | { kind: 'references'; max: number; count?: number }
  | { kind: 'referenceMissing' }
  | { kind: 'slotMissing'; slot: ArchetypeReferenceSlotKind }
  /** 素材给了，但这条路没有这个方式要的那一族素材的位置（渠道走不了这个方式）。 */
  | { kind: 'slotUnrouted'; slot: ArchetypeReferenceSlotKind }
  | { kind: 'companionMissing'; slot: ArchetypeReferenceSlotKind; companions: ArchetypeReferenceSlotKind[] }
  | { kind: 'excluded'; slot: ArchetypeReferenceSlotKind; others: ArchetypeReferenceSlotKind[] }
  | { kind: 'optionNeedsSlot'; key: string; value: string | number | boolean; slot: ArchetypeReferenceSlotKind };

type TaskSource = {
  key: string; alias?: string; prefix?: string; slot: ArchetypeReferenceSlotKind; enabled: boolean;
};

/** Both a visible source-ID control and an API-only task alias replace one media slot. */
export function taskSourceFor(mode: ArchetypeMode): TaskSource | undefined {
  if (mode.attachmentLimits?.sourceTask) return mode.attachmentLimits.sourceTask;
  const slot = mode.slots.find((item) => item.sourceTaskIdParam);
  return slot?.sourceTaskIdParam ? { key: slot.sourceTaskIdParam, slot: slot.kind, enabled: true } : undefined;
}

// Inline data is measured without materializing a decoded copy. A URL or a previous task
// has no observable byte size here. Validate its count and leave unknown bytes to the provider.
function inlineBytes(value: unknown, pdf: boolean, rawImage = false): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return -1;
  const text = value.trim();
  const inline = /^data:/i.test(text);
  if (!inline && pdf) {
    try {
      const url = new URL(text);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? undefined : -1;
    } catch { return -1; }
  }
  if (!inline && (!rawImage || text.includes(':'))) return undefined;
  const comma = inline ? text.indexOf(',') : -1;
  if (inline && (comma < 1 || !/;base64$/i.test(text.slice(0, comma)))) return -1;
  if (pdf && !/^data:application\/pdf;base64,/i.test(text)) return -1;
  const base64 = text.slice(comma + 1);
  if (!base64 || base64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return inline ? -1 : undefined;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if (padding && base64.length % 4) return -1;
  return Math.floor(base64.length * 3 / 4) - padding;
}

// The same check runs before both the price projection and the upload adapter.
// A project asset can be localized later. Inline bytes are not a direct URL.
function directSourceUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  if (/^https?:\/\//i.test(value)) return true;
  if (classifyAssetValue(value) !== 'nomi-local') return false;
  const url = new URL(value);
  return url.host === 'asset' && !url.username && !url.password && /^\/[^/]+\/[^/]/.test(url.pathname);
}

function attachmentEvidence(
  mode: ArchetypeMode, values: Values, counts: ReferenceCounts, unrouted: ReferenceCounts,
): { extra: number; source?: ArchetypeReferenceSlotKind } | ModeConstraintViolation {
  const limits = mode.attachmentLimits;
  const task = taskSourceFor(mode);
  const invalid = (key: string): ModeConstraintViolation => ({ kind: 'parameter', key });
  let extra = 0;
  let source: ArchetypeReferenceSlotKind | undefined;
  if (task) {
    const primary = values[task.key];
    const alias = task.alias ? values[task.alias] : undefined;
    if (primary != null && alias != null && primary !== alias) return invalid(task.key);
    const id = !task.alias && primary === '' ? undefined : primary ?? alias;
    if (id != null && (typeof id !== 'string' || !id.trim() || id !== id.trim())) return invalid(task.key);
    if (typeof id === 'string') {
      if (!task.enabled || (counts[task.slot] ?? 0) > 0 || (unrouted[task.slot] ?? 0) > 0) return invalid(task.key);
      if (task.prefix && (!id.startsWith(task.prefix) || !/^[A-Za-z0-9_-]+$/.test(id.slice(task.prefix.length)))) return invalid(task.key);
      source = task.slot;
      extra += 1;
    }
  }
  if (!limits) {
    // The direct-link source control accepts URLs only. Attachment profiles handle inline media below.
    if (task) {
      for (const slot of mode.slots) {
        if (!slot.inputKey) continue;
        const raw = values[slot.inputKey];
        const urls = raw == null ? [] : Array.isArray(raw) ? raw : [raw];
        if (urls.some((url) => !directSourceUrl(url))) return invalid(slot.inputKey);
      }
    }
    return { extra, source };
  }
  let knownBytes = 0;
  const fits = (item: unknown, bytes: number, pdf: boolean, rawImage = false): boolean => {
    const size = inlineBytes(item, pdf, rawImage);
    if (size === undefined) return true;
    knownBytes += size;
    return size > 0 && size <= bytes && knownBytes <= limits.maxBytes;
  };
  const docs = limits.documents;
  if (docs && values[docs.key] != null) {
    const items = values[docs.key];
    if (!Array.isArray(items) || !docs.max || items.length > docs.max || items.some(item => !fits(item, docs.maxBytes, true))) return invalid(docs.key);
    extra += items.length;
  }
  let images = 0;
  for (const { key, slot, maxBytes } of limits.files) {
    const spec = mode.slots.find(item => item.kind === slot);
    const value = values[key];
    const items = value == null ? [] : Array.isArray(value) ? value : [value];
    const count = Math.max(items.length, counts[slot] ?? 0);
    if (!spec && count > 0) return invalid(key);
    const image = slot === 'image_ref' || slot === 'first_frame' || slot === 'last_frame';
    if (image) images += count;
    if (items.some(item => !fits(item, maxBytes, false, image))) return invalid(key);
  }
  if (limits.maxImages !== undefined && images > limits.maxImages) {
    return { kind: 'references', max: limits.maxImages, count: images };
  }
  return { extra, source };
}

/** The same template can carry different fixed operations. Only count direct slots, never merged role arrays. */
export function hasVideoOperation(mode: ArchetypeMode): boolean {
  return Boolean(mode.attachmentLimits || (!mode.combineSlotsInto && mode.fixedParams && mode.slots.some((slot) => slot.kind === 'video_ref')));
}

function validateModeControls(
  mode: ArchetypeMode,
  values: Values,
  counts?: ReferenceCounts,
): ModeConstraintViolation | null {
  const checkControls = Boolean(mode.validateParameters || mode.attachmentLimits || taskSourceFor(mode));
  for (const control of constrainParameterControls(mode.params, values, counts)) {
    if ((checkControls || (!control.retainUnavailableValue && hasNumericBounds(control))) && values[control.key] != null) {
      const choice = admitParamValue(control, values[control.key]);
      if (!(typeof choice === 'string' || typeof choice === 'number' || typeof choice === 'boolean') ||
          !isParamValueAllowed(control, choice) || (control.type === 'text' && typeof choice !== 'string') ||
          (checkControls && control.step === 1 && choice !== control.autoValue && !isWholeNumber(choice))) return { kind: 'parameter', key: control.key };
    }
    if (emptyRange(control) || (control.type === 'number' && values[control.key] === null && control.key === 'n')) return { kind: 'parameter', key: control.key };
    if (control.type === 'number' && !control.options.length) continue;
    const outputCount = control.key === 'n' && control.type === 'select';
    if (!control.optionConstraints?.length && !control.sharedSlotBudget && !outputCount) continue;
    const value = values[control.key] === undefined ? control.defaultValue : values[control.key];
    if (!control.options.some(option => sameValue(option.value, value))) return { kind: 'parameter', key: control.key };
  }
  return null;
}

/**
 * 这个方式收不收这一次的参数和输入。顺序：缺必需输入 → 依赖的槽没有 → 选项要的槽没有 → 参数组合 → 参考合计。
 * `counts` 给了就按它判槽（主进程传带「看不看得清」的 ModeInputEvidence）；不给就按槽的 inputKey 从 values 里数。
 * 看不清（unseen）时只判参数组合：其余几条都要「确知发出去的请求里有几件」才判得了。
 */
export function validateModeConstraints(
  mode: ArchetypeMode,
  values: Values,
  input: ReferenceCounts | ModeInputEvidence = countsFromInputKeys(mode, values),
): ModeConstraintViolation | null {
  const evidence: ModeInputEvidence = 'route' in input && (input.route === 'seen' || input.route === 'unseen')
    ? input as ModeInputEvidence
    : { route: 'seen', counts: input as ReferenceCounts, unrouted: {} };
  const counts = { ...evidence.counts };
  const filled = (kind: ArchetypeReferenceSlotKind): boolean => (counts[kind] ?? 0) > 0;
  let extra = 0;
  if (evidence.route === 'seen') {
    // A caller can provide counts, explicit wire fields, or both. Never double-count a projected URL.
    if (mode.minReferences || hasVideoOperation(mode) || taskSourceFor(mode)) {
      for (const slot of mode.slots) {
        const raw = slot.inputKey ? values[slot.inputKey] : undefined;
        const count = Math.max(counts[slot.kind] ?? 0, referenceValueCount(raw));
        if (slot.max !== undefined && count > slot.max) return { kind: 'references', max: slot.max, count };
        if (count) counts[slot.kind] = count;
      }
    }
    const attachments = attachmentEvidence(mode, values, counts, evidence.unrouted);
    if ('kind' in attachments) return attachments;
    extra = attachments.extra;
    if (mode.minReferences && extra + mode.slots.reduce((n, slot) => n + (counts[slot.kind] ?? 0), 0) < mode.minReferences) {
      return { kind: 'referenceMissing' };
    }
    for (const slot of mode.slots) {
      if ((counts[slot.kind] ?? 0) + Number(slot.kind === attachments.source) >= slot.min) continue;
      return (evidence.unrouted[slot.kind] ?? 0) >= 1 ? { kind: 'slotUnrouted', slot: slot.kind } : { kind: 'slotMissing', slot: slot.kind };
    }
    for (const slot of mode.slots) {
      if (slot.requiresAnyOf?.length && filled(slot.kind) && !slot.requiresAnyOf.some(filled)) {
        return { kind: 'companionMissing', slot: slot.kind, companions: [...slot.requiresAnyOf] };
      }
      const excluded = slot.excludes?.filter(filled) ?? [];
      if (slot.excludes?.length && filled(slot.kind) && excluded.length) {
        return { kind: 'excluded', slot: slot.kind, others: excluded };
      }
    }
    for (const control of mode.params) {
      for (const rule of control.optionConstraints ?? []) {
        if (!('slotEmpty' in rule.when) || filled(rule.when.slotEmpty)) continue;
        const value = values[control.key] ?? control.defaultValue;
        if (value === undefined || ruleAllows(rule, value)) continue;
        return { kind: 'optionNeedsSlot', key: control.key, value: value as string | number | boolean, slot: rule.when.slotEmpty };
      }
    }
  }
  const invalidControl = validateModeControls(mode, values, evidence.route === 'seen' ? counts : undefined);
  if (invalidControl) return invalidControl;
  if (evidence.route === 'seen' && mode.maxTotalReferences !== undefined) {
    const total = mode.slots.reduce((sum, slot) => sum + (counts[slot.kind] ?? 0), extra);
    if (total > mode.maxTotalReferences) return { kind: 'references', max: mode.maxTotalReferences, ...(extra ? { count: total } : {}) };
  }
  return null;
}

/** 请求里带着角色的槽：尾帧只占尾帧槽，首帧在允许的方式下也可以作为图片参考。 */
const ROLE_SLOTS: ReadonlySet<ArchetypeReferenceSlotKind> = new Set(['first_frame', 'last_frame']);

/**
 * 拒收后的出路：这次请求里的输入，同一个模型按「按输入现算方式」（modeForInputs，唯一 owner）能整份收下的那个方式。
 * 只在算出一个别的方式、且它收得下全部输入时点名；算不出就不说（拒收句前半句照旧）。
 * 口径「点名即可用」：点了名，同一份请求只换方式号再发就发得出去（量具：taskParams.modeInputRoutes.test.ts「点名即可用」全目录性质测试）。
 */
export function modeThatFitsInputs(archetype: ModelArchetype, current: ArchetypeMode, counts: ReferenceCounts): ArchetypeMode | undefined {
  const inputs: ModeInput[] = [];
  for (const [kind, count] of Object.entries(counts) as Array<[ArchetypeReferenceSlotKind, number]>) {
    // 明写了角色的输入（首帧 / 尾帧）只按它自己的槽算；没有角色的参考素材可以落到收同种素材的别的槽。
    const asset = SLOT_ACCEPTS[kind][0]!;
    const slots = ROLE_SLOTS.has(kind)
      ? (kind === 'first_frame' ? [kind, 'image_ref' as const] : [kind])
      : [kind, ...(Object.keys(SLOT_ACCEPTS) as ArchetypeReferenceSlotKind[]).filter((other) => other !== kind && SLOT_ACCEPTS[other].includes(asset))];
    for (let index = 0; index < count; index += 1) inputs.push({ slots, asset });
  }
  if (!inputs.length) return undefined;
  const fit = modeForInputs(archetype, inputs, null);
  if (fit.status !== 'ok' || fit.taken !== inputs.length || fit.mode.id === current.id) return undefined;
  // 槽位放得下仍可能缺配套素材。用推荐方式实际分配的角色复核，避免点名后再次被同一规则拒收。
  if (validateModeConstraints(fit.mode, {}, slotCountsForMode(fit.mode, inputs))) return undefined;
  return fit.mode;
}
