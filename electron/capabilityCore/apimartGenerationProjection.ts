import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import type { GenerationProviderRequestInputV1 } from "./generationRuntimeAdapter";
import { bodyReferencedParamKeys, consumedCanonicalKeys } from "../catalog/paramTranslate";
import type { Mapping } from "../catalog/types";
import { productionGenerationPayloadHash } from "../productionRun/productionGenerationAuthorization";
import { ApimartGenerationProviderError } from "./apimartGenerationErrors";
import type { ArchetypeMode, ModelArchetype } from "../shared/videoCapabilities/types";
import { frameModeReferenceRefusal } from "../catalog/modeInputRefusal";
import {
  placeApprovedRunReferences,
  runReferenceGroupHead,
  runReferenceGroupOf,
  runReferenceGroups,
  runReferenceParameterAccepted,
  RunReferenceError,
  type RunReferenceSlot,
  type RunReferenceGroup,
} from "../shared/generationLowering/runReferences";
import { comparableReferenceUrl, comparableReferenceValues } from "../catalog/outboundReferenceUrl";
import { isJsonRecord, readNestedRecord } from "../jsonUtils";
import type { ProviderReferenceValueValidator } from "./generationProviderReferenceValue";
import { tagNomiError } from "../shared/nomiErrorCodes";

type JsonRecord = Record<string, unknown>;



export const PROJECTION_CREDENTIAL = "__nomi_catalog_projection__";

export function assertNoProjectionCredential(body: JsonRecord, vendorKey: string): void {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch {
    throw new ApimartGenerationProviderError(`${vendorKey} catalog request is not serializable`);
  }
  if (serialized?.includes(PROJECTION_CREDENTIAL)) {
    throw new ApimartGenerationProviderError(`${vendorKey} catalog mapping attempted to place credentials in the request body`);
  }
}

/** Stable structural equality used when alias and resolver channels overlap. */
export function sameJson(left: unknown, right: unknown): boolean {
  try {
    return productionGenerationPayloadHash(left) === productionGenerationPayloadHash(right);
  } catch {
    return false;
  }
}

function referenceValuePresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);
}

/** 一个参考位的值：组里第一个有值的写法。 */
function groupValue(parameters: Record<string, unknown>, group: RunReferenceGroup): unknown {
  return group.keys.map((key) => parameters[key]).find((value) => value !== undefined && value !== null && value !== "");
}

/** `member` 所在的参考位（按 shared 声明表分组）。 */
function groupOf(shape: RunReferenceGroup["shape"], member: string): RunReferenceGroup {
  return { keys: runReferenceGroupOf(member) ?? [member], shape };
}

function assertReferenceValue(group: RunReferenceGroup, value: unknown, isDeliverable: ProviderReferenceValueValidator): void {
  if (group.shape === "role-objects") {
    const key = group.keys[0]!;
    if (!Array.isArray(value) || value.length === 0) {
      throw new ApimartGenerationProviderError(`catalog reference URL projection must contain a non-empty ${key} array`);
    }
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new ApimartGenerationProviderError(`catalog reference URL projection contains an invalid ${key} entry`);
      }
      const entry = item as Record<string, unknown>;
      if (Object.keys(entry).some((entryKey) => entryKey !== "url" && entryKey !== "role") || !isDeliverable(entry.url)) {
        throw new ApimartGenerationProviderError(`catalog reference URL projection contains an invalid ${key} URL`);
      }
      if (entry.role !== undefined && (typeof entry.role !== "string" || !entry.role.trim())) {
        throw new ApimartGenerationProviderError(`catalog reference URL projection contains an invalid ${key} role`);
      }
    }
    return;
  }
  if (group.shape === "frame") {
    if (!isDeliverable(value)) throw new ApimartGenerationProviderError("catalog references must be resolved to provider URLs before submission");
    return;
  }
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => !isDeliverable(entry))) {
    throw new ApimartGenerationProviderError("catalog references must be resolved to provider URLs before submission");
  }
}

function assertReferenceAliasConsistency(parameters: Record<string, unknown>, group: RunReferenceGroup): void {
  const values = group.keys
    .map((alias) => parameters[alias])
    .filter(referenceValuePresent);
  if (values.length < 2) return;
  const first = values[0];
  if (values.some((value) => !sameJson(value, first))) {
    throw new ApimartGenerationProviderError("catalog reference URL projection conflicts with canonical parameters");
  }
}

/**
 * 参考位的值形状（按 shared 声明表分组：同一参考位的几种写法必须一致；角色数组每项只有 url / role；
 * 首尾帧是一个 provider URL；列表是非空的 provider URL 数组）。参数和最终请求体都过这一道。
 */
export function assertReferenceParameters(parameters: Record<string, unknown>, isDeliverable: ProviderReferenceValueValidator): void {
  for (const group of runReferenceGroups()) {
    assertReferenceAliasConsistency(parameters, group);
    const value = groupValue(parameters, group);
    if (referenceValuePresent(value)) assertReferenceValue(group, value, isDeliverable);
  }
}

function countOf(value: unknown): number {
  if (!referenceValuePresent(value)) return 0;
  return Array.isArray(value) ? value.length : 1;
}

function referenceChannelCount(parameters: Record<string, unknown>, group: RunReferenceGroup): number {
  return countOf(groupValue(parameters, group));
}

/** 只有档案分槽、且每一笔授权都在自己的位置上，才把图片列表与首尾帧合计。 */
function approvedSplitImageCount(input: GenerationProviderRequestInputV1, mode: ArchetypeMode | null): number {
  const approved = input.referenceUrls;
  if (!approved || !mode?.slots.some(slot => slot.kind === "image_ref")
      || !mode.slots.some(slot => slot.kind === "first_frame" || slot.kind === "last_frame")) return 0;
  const list = groupValue(input.parameters, groupOf("list", "image_urls"));
  if (!Array.isArray(list) || !list.length) return 0;
  const frames = new Set<string>();
  let index = 0;
  for (const ref of input.references) {
    if (!ref.kind) return 0; // 旧合同没有逐项类型，不借别的通道凑数量。
    if (ref.kind !== "image") continue;
    const url = approved[spendReferenceKey(ref)];
    if (!url) return 0;
    if (ref.role === "first_frame" || ref.role === "last_frame") {
      if (frames.has(ref.role) || !mode.slots.some(slot => slot.kind === ref.role)) return 0;
      if (groupValue(input.parameters, groupOf("frame", `${ref.role}_url`)) !== url) return 0;
      frames.add(ref.role);
    } else if (list[index++] !== url) return 0;
  }
  const count = frames.size + index;
  return frames.size > 0 && index === list.length && count <= (mode.attachmentLimits?.maxImages ?? Infinity) ? count : 0;
}

/**
 * Ensure every contract reference has a provider-reachable URL. The
 * ExecutionContract deliberately stores asset identity, not transient URLs;
 * this check is the last boundary before an APIMart request so a missing
 * resolver can never turn an image-to-video request into an empty paid call.
 */
function assertResolvedReferences(
  input: GenerationProviderRequestInputV1,
  mode: ArchetypeMode | null,
  combineKey: string | null,
  isDeliverable: ProviderReferenceValueValidator,
  nativeSlots: readonly RunReferenceSlot[],
): void {
  const parameters = input.parameters;
  assertReferenceParameters(parameters, isDeliverable);

  if (input.references.length === 0) return;
  // 档案模式声明的合并槽可以是任意键（用户自写契约也能声明），它承载的就是这一整组参考。
  const combined = combineKey && !runReferenceGroupOf(combineKey) ? countOf(parameters[combineKey]) : 0;
  const native = checkedSlotUrls(parameters, nativeSlots, isDeliverable);
  const imageAvailable = Math.max(
    native.image_ref.length,
    referenceChannelCount(parameters, groupOf("list", "image_urls")),
    referenceChannelCount(parameters, groupOf("role-objects", "image_with_roles")),
    referenceChannelCount(parameters, groupOf("frame", "first_frame_url")) + referenceChannelCount(parameters, groupOf("frame", "last_frame_url")),
    combined,
    combineKey ? 0 : approvedSplitImageCount(input, mode),
  );
  const videoAvailable = Math.max(native.source_video.length, referenceChannelCount(parameters, groupOf("list", "video_urls")));
  const audioAvailable = referenceChannelCount(parameters, groupOf("list", "audio_urls"));
  const required = { image: 0, video: 0, audio: 0, unknown: 0 };
  for (const reference of input.references) {
    if (reference.kind === "video") required.video += 1;
    else if (reference.kind === "audio") required.audio += 1;
    else if (reference.kind === "image") required.image += 1;
    else required.unknown += 1;
  }
  if (required.image > imageAvailable || required.video > videoAvailable || required.audio > audioAvailable) {
    throw new ApimartGenerationProviderError("catalog references must be resolved to provider URLs before submission");
  }
  if (required.unknown > 0 && required.unknown > imageAvailable + videoAvailable + audioAvailable) {
    throw new ApimartGenerationProviderError("catalog references must be resolved to provider URLs before submission");
  }
}

export type PlacedRunReferences = GenerationProviderRequestInputV1 & Readonly<{
  /** 仅供核对批准的原素材，不进入模板参数。 */
  nativeSlots: readonly RunReferenceSlot[];
  /** 这一步替合同参考写下的参数键（报「参数不支持」时按参考位称呼它们）。 */
  placedReferenceKeys: readonly string[];
  /** 画布携带键（首尾帧）：不是请求体参数，交给参数层推单图位 / 帧键。 */
  carriedReferenceParameters: Record<string, unknown>;
}>;

/** 只有首尾帧格的方式，收到「首帧 + 普通参考图」：发之前就拒，说清哪张放不下、这个方式收什么、换哪个方式。 */
function assertFrameModeTakesReferences(references: GenerationProviderRequestInputV1["references"], mode: ArchetypeMode, archetype: ModelArchetype | null): void {
  if (!mode.slots.some(({ kind }) => kind === "first_frame") || mode.slots.some(({ kind }) => kind === "image_ref")) return;
  if (!references.some(({ role }) => role === "first_frame")) return;
  const extra = references.flatMap(({ kind, role }, index) => kind === "image" && role !== "first_frame" && role !== "last_frame" ? [index + 1] : []);
  if (!extra.length) return;
  const counts = {
    first_frame: 1,
    last_frame: references.filter(({ role }) => role === "last_frame").length,
    image_ref: extra.length,
  };
  throw new ApimartGenerationProviderError(frameModeReferenceRefusal(archetype, mode, counts, extra));
}

/**
 * 参考素材 → 参数，**一条路**：`input.referenceUrls` 是授权时封存的那份 URL 快照。放哪个键、什么形状不在这里答：
 * 合并槽交给降级函数（`shared/generationLowering`，与画布同一份模式声明），其余说成标准输入键，
 * 之后由 `applyHeadlessParamDefaults` 用同一个降级函数放进 body 真读的键。这里只管封存的 URL 在不在、
 * 和合同里显式写死的值冲不冲突、该拒的明着拒。
 */
export function placeRunReferences(
  input: GenerationProviderRequestInputV1,
  createBody: unknown,
  /** 用户选的档案模式（没带 modeId / 没有档案 → null，走按 body 推出的声明）。 */
  mode: ArchetypeMode | null,
  combineKey: string | null,
  isDeliverable: ProviderReferenceValueValidator,
  /** 这个模型的档案：放不下时点名收得下的另一个方式。 */
  archetype: ModelArchetype | null = null,
): PlacedRunReferences {
  if (mode) assertFrameModeTakesReferences(input.references, mode, archetype);
  let parameters = structuredClone(input.parameters);
  let placedReferenceKeys: readonly string[] = [];
  let nativeSlots: readonly RunReferenceSlot[] = [];
  let carried: Record<string, unknown> = {};
  if (input.referenceUrls) {
    const urls = input.referenceUrls;
    const approved = input.references.map((reference) => {
      const url = urls[spendReferenceKey(reference)];
      if (!isDeliverable(url)) throw new ApimartGenerationProviderError("Approved reference URL is unavailable");
      return { url, ...(reference.kind ? { kind: reference.kind } : {}), ...(reference.role ? { role: reference.role } : {}) };
    });
    try {
      ({ parameters, placedKeys: placedReferenceKeys, carried, nativeSlots } = placeApprovedRunReferences(parameters, approved, createBody, mode));
    } catch (error) {
      if (!(error instanceof RunReferenceError)) throw error;
      if (error.reason === "not-in-use") {
        // 机器码 reference-not-in-use，错误卡认码，见 referenceResidueGuard。
        throw new ApimartGenerationProviderError(tagNomiError("reference-not-in-use", `Request rejected before sending: the current mode has no reference slot for role ${error.detail.role ?? "reference"} (${error.detail.kind ?? "image"}). Nothing was sent to the provider.`));
      }
      throw new ApimartGenerationProviderError(error.message);
    }
  }
  assertResolvedReferences({ ...input, parameters: { ...parameters, ...carried } }, mode, combineKey, isDeliverable, nativeSlots);
  return { ...input, parameters, placedReferenceKeys, carriedReferenceParameters: carried, nativeSlots };
}

// Nomi 意图里的标量写法 → 线上标准写法。参考键不在这里：同一参考位的几种写法由 shared 声明表分组，
// 放哪个键交给降级函数。
const SCALAR_CANONICAL_KEYS: Readonly<Record<string, string>> = {
  aspectRatio: "aspect_ratio",
  durationSeconds: "duration",
  videoDuration: "duration",
  videoResolution: "resolution",
  generateAudio: "generate_audio",
  negativePrompt: "negative_prompt",
  returnLastFrame: "return_last_frame",
  generationType: "generation_type",
  sourceTaskId: "source_task_id",
};

/**
 * 合同参数 → 这份 mapping 收的参数：标量写法补上线上标准键；参考参数只认 mapping 读的那个参考位
 * （同一参考位的另一种写法也算，见 `runReferenceParameterAccepted`）；mapping 不收的明着拒，不偷偷丢。
 */
export function normalizeParameters(
  parameters: Record<string, unknown>,
  mapping: Mapping,
  /** 合同参考这一步写下的键：被拒时按参考位的标准写法称呼（调用方没写过它们）。 */
  placedReferenceKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) {
    throw new ApimartGenerationProviderError("catalog generation parameters are invalid");
  }
  const mappingKeys = new Set([
    ...bodyReferencedParamKeys(mapping.create.body),
    ...consumedCanonicalKeys(mapping.create.paramMap),
    ...(mapping.create.paramMap?.drops || []),
    ...Object.keys(mapping.create.defaultParams || {}),
  ]);
  const placed = new Set(placedReferenceKeys);
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parameters)) {
    const referenceGroup = runReferenceGroupOf(key);
    if (value === undefined || (referenceGroup && !referenceValuePresent(value))) continue;
    const canonical = SCALAR_CANONICAL_KEYS[key] || key;
    const declared = referenceGroup
      ? runReferenceParameterAccepted(key, mappingKeys)
      : mappingKeys.has(key) || mappingKeys.has(canonical);
    if (!declared) {
      throw new ApimartGenerationProviderError(`catalog generation parameter is unsupported: ${placed.has(key) ? runReferenceGroupHead(key) : key}`);
    }
    if (Object.prototype.hasOwnProperty.call(normalized, canonical) && !sameJson(normalized[canonical], value)) {
      throw new ApimartGenerationProviderError(`catalog generation parameter aliases conflict: ${key}`);
    }
    normalized[key] = structuredClone(value);
    if (canonical !== key) normalized[canonical] = structuredClone(value);
  }
  return normalized;
}

function collectProviderUrls(value: unknown, isDeliverable: ProviderReferenceValueValidator, out: string[] = []): string[] {
  if (typeof value === "string") {
    if (isDeliverable(value)) out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectProviderUrls(item, isDeliverable, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectProviderUrls(item, isDeliverable, out);
  }
  return out;
}

/** 只核对当前声明写入的那一格，不拿其他字段里的同名地址补足。保留顺序和重复项。 */
function checkedSlotUrls(parameters: JsonRecord, slots: readonly RunReferenceSlot[], isDeliverable: ProviderReferenceValueValidator) {
  const checked: Record<RunReferenceSlot["kind"], string[]> = { image_ref: [], source_video: [] };
  for (const slot of slots) {
    const urls = collectProviderUrls(parameters[slot.key], isDeliverable);
    if (urls.length !== slot.urls.length || urls.some((url, index) => url !== slot.urls[index])) {
      throw new ApimartGenerationProviderError("catalog reference URL projection conflicts with approved references");
    }
    checked[slot.kind].push(...urls);
  }
  return checked;
}

/**
 * 这份参数里已经落位的**全部**参考 URL（跨所有参考通道）。
 * 空参考护栏（`imageEditGuardError`）读的是 headless extras 的标准键，而 Run 路的参考
 * 此刻可能已经落在 body 键上（`image_urls` / `image_with_roles` / `first_frame_image`…，按 shared 声明表分组），
 * 所以要把它们捞回来喂给那把共享的尺子——而不是在 Run 路另写一份「带没带参考」的判据。
 */
export function resolvedReferenceUrls(parameters: Record<string, unknown>, isDeliverable: ProviderReferenceValueValidator, nativeSlots: readonly RunReferenceSlot[] = []): string[] {
  const urls = Object.values(checkedSlotUrls(parameters, nativeSlots, isDeliverable)).flat();
  for (const group of runReferenceGroups()) collectProviderUrls(groupValue(parameters, group), isDeliverable, urls);
  return [...new Set(urls)];
}

/** A resolved reference must survive the catalog renderer. */
export function assertReferencesReachBody(
  input: GenerationProviderRequestInputV1,
  parameters: Record<string, unknown>,
  body: JsonRecord,
  isDeliverable: ProviderReferenceValueValidator,
  nativeSlots: readonly RunReferenceSlot[] = [],
): void {
  if (input.references.length === 0) return;
  const parameterUrls = Object.values(checkedSlotUrls(parameters, nativeSlots, isDeliverable)).flat();
  for (const slot of nativeSlots) {
    const expected = parameters[slot.key];
    const first = Array.isArray(expected) ? expected[0] : undefined;
    const field = readNestedRecord(body, slot.path);
    // 混合内容按编码产物里的媒体类型取全组。按角色筛会漏掉多塞的一张首帧。
    const actual = isJsonRecord(first) && Array.isArray(field)
      ? field.filter((item) => isJsonRecord(item) && item.type === first.type)
      : field;
    if (!sameJson(comparableReferenceValues(actual), comparableReferenceValues(expected))) {
      throw new ApimartGenerationProviderError("catalog mapping dropped a resolved reference");
    }
  }
  for (const group of runReferenceGroups()) collectProviderUrls(groupValue(parameters, group), isDeliverable, parameterUrls);
  if (parameterUrls.length < input.references.length) {
    throw new ApimartGenerationProviderError("catalog references must be resolved to provider URLs before submission");
  }
  // 请求体里的参考是参数层序列化后的写法：两边按同一个序列化比，带空格的已批准参考不被当成「被丢了」。
  const bodyUrls = new Set(collectProviderUrls(body, isDeliverable).map(comparableReferenceUrl));
  for (const url of new Set(parameterUrls)) {
    if (!bodyUrls.has(comparableReferenceUrl(url))) {
      throw new ApimartGenerationProviderError("catalog mapping dropped a resolved reference");
    }
  }
}
