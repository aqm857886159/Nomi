// 请求参数构建（从 runtime.ts 抽出，评审 M5：可测 + 不喂大 runtime）。
// 把一个 TaskRequest 摊平成模板引擎要的 `{{request.params.*}}` 取值表——含标量、尺寸、时长、
// 以及档案驱动的参考输入（referenceInputParams）。**纯函数、依赖注入级别的纯**，故可零网络单测。
//
// 为什么单独成文件还配测试：duration 这种"数字被 firstString 吞成空串"的坑、omni 参考数组该不该进
// params 的坑，都只在"真实参数构建"里暴露，埋在 2500 行 runtime 里既测不到也容易回归。
import { assertDeclaredCapabilityForTask } from "../shared/modelAvailability";
import { firstString, isJsonRecord, type JsonRecord } from "../jsonUtils";
import { archetypeChoiceInMeta, builtInSizeIsRatioSemantic, resolveModelArchetype, type ArchetypeVariantRequest } from "../shared/modelArchetypes";
import { referenceInputParams } from "./archetypeInput";
import { declaredModeParams, effectiveModeParams, explicitModeIdFromFixedParams, modeWhenUnrecorded } from "../shared/modelArchetypes/modeParams";
import { resolveArchetypeVariant } from "../shared/modelArchetypes/variantResolution";
import { bodyReferencedParamKeys, PARAM_TRANSFORMS } from "./paramTranslate";
import { assertReferenceCapacity, referenceUrlCount, type ReferenceFamily } from "./referenceReachability";
import { referenceFrameKindFor, referenceKeyCapacityDeclarationFor } from "../shared/modelArchetypes/referenceKeys";
import { lowerDeclaredHeadlessReferences, lowerHeadlessReferences } from "../shared/generationLowering/headlessReferences";
import { withLoweredReferences, type LoweredGeneration } from "../shared/generationLowering/lowerGenerationIntent";
import { chatImageParts, jsonImageEditInput } from "./referenceCarrierShapes";
import type { ParameterReferenceSelection } from "./parameterReferenceContract";
import { resolveWireModel, WIRE_MODEL_PARAM } from "../shared/modelArchetypes/wireModelIdentity";
import { serializeReferenceParams } from "./outboundReferenceUrl";
import { hasVideoOperation, referenceValueCount, taskSourceFor, slotsOmittedByExcludes, validateModeConstraints, variantAllowsMode, type ModeInputEvidence, type ReferenceCounts } from "../shared/videoCapabilities/crossFieldConstraints";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import type { ArchetypeMode, ArchetypeReferenceSlotKind, ModelArchetype } from "../shared/modelArchetypes/types";
import { combineForMode, declarationForMode } from "../shared/generationLowering/declarationForMode";
import { originalTemplateSlots } from "./customCallContract";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { SLOT_ACCEPTS } from "../shared/modelArchetypes/anchorPolicy";
import type { CustomCapabilityModeV1 } from "../shared/customCapabilityContract";
import { ModeRouteMissingError, modeInputRefusal } from "./modeInputRefusal";
import { isLayerSplitMode, layerSplitWireReady, LAYER_SPLIT_MODE_ID, LAYER_SPLIT_WIRE_KEY } from "../shared/modelArchetypes/modeForInputs";
import { desktopT } from "../desktopStrings";
import { encodeParamsForWire } from "../shared/videoCapabilities/paramValue";
import { findArchetypeMode } from "../shared/videoCapabilities/sampleMode";
import { carriedReferenceUrlsByFamily, referenceUrlsByFamily, singleImageAlias, withoutOmittedReferenceSlots } from "./taskParamsReferences";


/** taskTemplateParams 实际用到的 TaskRequest 子集（结构化，避免与 runtime 的 TaskRequest 循环依赖）。 */
export type TaskParamsInput = {
  /** 请求的 taskKind：没有显式 modeId 时，线上模型名的 owner 按它找主模式。 */
  kind?: string;
  extras?: Record<string, unknown>;
  width?: number;
  height?: number;
  seed?: number;
  steps?: number;
  cfgScale?: number;
  negativePrompt?: string;
};


/**
 * wire 必填参数兜底（headless/MCP 路）：UI 经 NodeGenerationComposer 按档案填好 size/voice 等（model 不归这里，见 taskTemplateParams）；
 * 但 MCP/CLI 的 generate 不经 UI、也不暴露 params，缺必填参 vendor 直接拒（火山缺 size→400 / apimart 缺
 * model→500 / 豆包缺 voice→「未选择音色」）。把 mapping.create.defaultParams 合并到 extras **之下**
 * （既有值优先）：UI 路已填故零影响，headless 路得到一份能成的请求。纯函数（可单测）。
 */
export function applyWireDefaults(
  extras: Record<string, unknown> | undefined,
  defaultParams: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!defaultParams) return extras;
  return { ...defaultParams, ...(extras || {}) };
}

// 一个比例值（"16:9" / "1 : 1"）。用来判某个 `size` 默认到底是「比例语义」还是「像素语义」。
const RATIO_VALUE_RE = /^\d+\s*:\s*\d+$/;

/**
 * 一个比例形的 `size`（无头调用方或画布「写回多键」铺来的）该不该写进**这条模式**的 `size` 键。
 *
 * 背景：`size` 键名有歧义——apimart-seedream 等把它当**比例**读（wire 默认 "1:1"），而 volcengine-seedream /
 * modelscope / agnes / rh-qwen / rh-sora 把它当**像素**读（默认 "2048x2048" / "1024x1024" / "720x1280"）。
 * 旧的 nomi_generate 参数归一（已删）曾无差别把调用方比例铺进 size 别名，caller-wins 于是会把像素档案的 size 覆写成 "16:9"，
 * 渲染进 wire body 就是废请求（火山 seedream 直接坏）。故在**看得见所选模式真实默认**的这道缝（extras 与
 * mapping/档案默认在此汇合）加闸：size 键是比例语义时才准调用方比例落到 size；是像素语义或压根没有 size →
 * 不落（size 那半留给档案像素默认，调用方比例对这个只会说像素的目标不适用）。
 *
 * **判据从档案 size 控件的选项集 DERIVE**（入口 builtInSizeIsRatioSemantic 发送时现算）：选项集里有真比例档
 * （16:9…）→ 这个 size 键是比例语义，哪怕它的默认值是 "adaptive" 这种比例族自动档（seedance-2.5-apimart t2v
 * 正是此例：size 默认 "adaptive"、body 只读 size，旧的「按默认值字面 /^\d+:\d+$/ 猜」会误判成像素语义、把调用方
 * 16:9 剥掉 → 画幅被吞）。只有档案里查不到该 (archetypeId, taskKind)（如自定义 / 不是内置的档案）才回退到旧的
 * **默认值字面形状**正则兜底。语义无歧义的 aspect_ratio / aspectRatio 别名不受此限，照常保留（模板没引用就自然被丢弃）。
 * **纯 derive，无 vendor 名单。**
 */
function sizeDefaultIsRatioSemantic(
  archetypeId: string | undefined,
  taskKind: string,
  archetypeDefaults: Record<string, unknown> | undefined,
  mappingDefaults: Record<string, unknown> | undefined,
): boolean {
  // ① 首选：档案 size 控件选项集 derive 出的比例语义标记（覆盖 "adaptive" 这类默认值猜不出的比例族档）。
  const emitted = archetypeId ? builtInSizeIsRatioSemantic(archetypeId, taskKind) : undefined;
  if (typeof emitted === "boolean") return emitted;
  // ② 回退（不是内置档案）：按合并后真正生效的 size 默认值字面形状猜。
  // 有效默认 = 合并后真正生效的那个（mappingDefaults 是更贴近的兜底、后铺，故它有 size 时以它为准）。
  const effective = mappingDefaults && "size" in mappingDefaults
    ? mappingDefaults.size
    : archetypeDefaults?.size;
  return typeof effective === "string" && RATIO_VALUE_RE.test(effective.trim());
}

/** 请求里记着的变体（只认属于这个档案的记录；没写 id 的宿主合同也算），连同模型名交给变体的唯一 owner。 */
export function variantFromRequestExtras(archetype: ModelArchetype, extras: Record<string, unknown> | undefined, modelKey: string | undefined): ArchetypeVariantRequest {
  const selection = isJsonRecord(extras?.archetype) ? extras.archetype : {};
  const id = firstString(selection.id);
  const belongs = !id || id === archetype.id || (archetype.legacyIds ?? []).includes(id);
  return { variantId: belongs ? selection.variantId : undefined, modelId: firstString(extras?.modelKey, modelKey) };
}

/** 这个方式自己的默认值（固定参数 + 控件默认值），只给 size 别名闸的回退判据读。 */
function modeDefaultsOf(selection: Parameters<typeof declaredModeParams>[0]): Record<string, unknown> | undefined {
  const declared = declaredModeParams(selection);
  if (!declared) return undefined;
  const out: Record<string, unknown> = { ...declared.fixedParams };
  for (const control of declared.controls) if (control.defaultValue !== undefined) out[control.key] = control.defaultValue;
  return out;
}

type HeadlessSelection = ParameterReferenceSelection & { readonly taskKind: string };

// 旧请求可能只存了拆层开关。渠道收窄后，不能等方式回落、参数裁掉后才认这件任务。
function requestsLayerSplit(selected: HeadlessSelection, extras: JsonRecord | undefined): boolean {
  if (selected.modeId === LAYER_SPLIT_MODE_ID || archetypeChoiceInMeta(extras).modeId === LAYER_SPLIT_MODE_ID) return true;
  if (selected.taskKind !== "image_edit" || !extras) return false;
  const nested = isJsonRecord(extras.archetypeInput) ? extras.archetypeInput : undefined;
  return [extras[LAYER_SPLIT_WIRE_KEY], nested?.[LAYER_SPLIT_WIRE_KEY]].some((value) =>
    value === true || (typeof value === "string" && PARAM_TRANSFORMS.toBoolean([value]) === true));
}

/** Fail before reading fallback parameters if the same operation is named two different ways. */
function assertConsistentOperation(archetype: ModelArchetype, extras: JsonRecord): void {
  const nested = isJsonRecord(extras.archetypeInput) ? extras.archetypeInput : {};
  for (const candidate of archetype.modes) {
    for (const key of Object.keys(candidate.fixedParams ?? {})) {
      if (extras[key] != null && nested[key] != null && extras[key] !== nested[key]) {
        throw modeInputRefusal(archetype, candidate, {}, { kind: "parameter", key });
      }
    }
  }
}

/** The chosen variant and transport must describe this request, even when the old card lacks a mode ID. */
function resolveHeadlessMode(selected: HeadlessSelection, extras: JsonRecord | undefined) {
  const { taskKind, vendorKey } = selected;
  const declaredArchetype = isJsonRecord(selected.modelMeta) ? selected.modelMeta.archetypeId : undefined;
  const archetypeId = typeof declaredArchetype === "string" && declaredArchetype ? declaredArchetype : undefined;
  // 档案按请求里记着的那一档收窄（入口给的就是收窄好的；方式、管辖键、输入核对都读这一份）。
  const variant = (every: ModelArchetype) => variantFromRequestExtras(every, extras, selected.modelKey);
  const declaredArchetypeForMode = selected.modeId || archetypeId ? resolveModelArchetype({
    modelKey: selected.modelKey, modelAlias: selected.modelAlias, vendorKey, meta: selected.modelMeta,
  }, { variant }) : null;
  // 认档案与声明门同一个入口（按模型名也认）：变体模式限制即使在缺 modeId 且缺目录 archetypeId 时也必须生效。
  const wireArchetype = declaredArchetypeForMode ?? resolveModelArchetype({
    modelKey: selected.modelKey, modelAlias: selected.modelAlias, vendorKey, meta: selected.modelMeta,
  }, { variant });
  // 方式：请求里记着的为准；若当前变体限制了 allowedModeIds，显式禁用方式（含缺 modeId 但带了专属 fixedParams，如 generation_type="reference"）
  // 必须在 modeWhenUnrecorded / 传输方式回落前直接拒发（否则 veo3.1-quality+reference 会静默落成 frame，veo3.1-lite 图片请求会静默落成文生）。
  const resolvedVariant = wireArchetype ? resolveArchetypeVariant(wireArchetype, variant(wireArchetype)) : null;
  const variantIsModeRestricted = Boolean(resolvedVariant?.allowedModeIds);
  const archetype = declaredArchetypeForMode ?? (variantIsModeRestricted ? wireArchetype : null);
  // 共用图生模板的改片/续写不能按首个图生方式发。已记录的方式仍由参数主人覆盖旧的固定参数。
  const videoOperations = archetype?.kind === "video" && archetype.modes.some(hasVideoOperation);
  const explicitModeId = selected.modeId ?? (archetype && (variantIsModeRestricted || videoOperations)
    ? explicitModeIdFromFixedParams(archetype, extras) : undefined);
  if (archetype && videoOperations && !selected.modeId && extras) {
    assertConsistentOperation(archetype, extras);
  }
  if (archetype && explicitModeId && !variantAllowsMode(resolvedVariant, explicitModeId)) {
    throw new ModeRouteMissingError(
      `Mode "${explicitModeId}" is not supported by variant "${resolvedVariant?.modelKey ?? resolvedVariant?.id ?? selected.modelKey}".`,
    );
  }
  const mode = archetype
    ? findArchetypeMode(archetype, explicitModeId)
      ?? (variantIsModeRestricted
        ? archetype.modes.find((candidate) => modeTransportFor(candidate, archetype, vendorKey) === taskKind)
        : (archetypeId ? modeWhenUnrecorded(archetype, taskKind, vendorKey) : undefined))
    : undefined;
  if (archetype && (variantIsModeRestricted || videoOperations) &&
      (!mode || (explicitModeId && mode.id !== explicitModeId) || modeTransportFor(mode, archetype, vendorKey) !== taskKind)) {
    throw new ModeRouteMissingError(
      `Task kind "${taskKind}" is not supported by variant "${resolvedVariant?.modelKey ?? resolvedVariant?.id ?? selected.modelKey}".`,
    );
  }
  const modeSelection = archetype && mode
    ? { archetype, modeId: mode.id, variantId: resolvedVariant?.id }
    : null;
  return { archetypeId, modeSelection, mode, wireArchetype, videoOperations };
}

/** Keep older nested media projections intact, but do not let them bring back controls from a different mode. */
function encodeHeadlessExtras(
  extras: JsonRecord | undefined, mappingDefaults: JsonRecord | undefined,
  taskKind: string, { archetypeId, modeSelection, mode, wireArchetype, videoOperations }: ReturnType<typeof resolveHeadlessMode>,
  route: SendRoute, createBody: unknown,
) {
  // extras.size 是比例形（调用方 aspect_ratio 铺来的）、但本模式的 size 是像素语义 → 剥掉，让档案像素默认接管。
  // 只针对「比例形的 caller size」，UI 路自己填的真实像素 size 不受影响（它不匹配 RATIO_VALUE_RE）。
  const guarded = extras && typeof extras.size === "string" && RATIO_VALUE_RE.test(extras.size.trim())
    && !sizeDefaultIsRatioSemantic(archetypeId, taskKind, archetypeId && modeSelection ? modeDefaultsOf(modeSelection) : undefined, mappingDefaults)
    ? (() => { const { size: _dropped, ...rest } = extras; return rest; })()
    : extras;
  // 模板最后铺 archetypeInput。同步剥掉旧方式专属的控件键，保留媒体，不把默认值写回投影。
  let inputs = guarded;
  if (videoOperations && modeSelection && guarded && isJsonRecord(guarded.archetypeInput)) {
    const { dropped } = effectiveModeParams({ ...modeSelection, stored: guarded.archetypeInput });
    if (dropped.length) {
      const projection = { ...guarded.archetypeInput };
      for (const key of dropped) delete projection[key];
      inputs = { ...guarded, archetypeInput: projection };
    }
  }
  const owned = modeSelection ? effectiveModeParams({ ...modeSelection, stored: inputs ?? {} }).params : inputs;
  // 出口编码：门里的参数值是内部类型（RunningHub 时长 12），这里按档案声明的报文写法编回去（"12"）。放在补供应商操作默认值
  // 之前——那些默认本来就是报文写法，一个字节都不动。方式不知道就看全部方式。
  // 图层分离：① 自定义调用脚本只返回裸媒体地址、带不回图层坐标与顺序，在付费前直接拒发；
  // ② 按 mapping body 发、而这份 body 不读开关键 = 发出去只是一次普通改图（花了钱只拿回一张图）→ 发送前拒。
  assertLayerSplitNotScriptRouted(mode, route);
  if (mode && isLayerSplitMode(mode) && !layerSplitWireReady(bodyReferencedParamKeys(createBody))) {
    throw new ModeRouteMissingError(desktopT("modeInput.layerSplitWireMissing"));
  }
  const encoded = encodeParamsForWire(mode ? mode.params : wireArchetype?.modes.flatMap((candidate) => candidate.params) ?? [], owned);
  // Older callers can supply scalar overrides alongside their placed references.
  // Preserve the existing wire encoding of every field except the declared image count.
  const nested = encoded?.archetypeInput;
  const countControl = wireArchetype?.kind === "image" ? mode?.params.find((control) => control.key === "n") : undefined;
  const encodedNested = countControl && isJsonRecord(nested) ? encodeParamsForWire([countControl], nested) : nested;
  const withDefaults = applyWireDefaults(encodedNested === nested ? encoded : { ...encoded, archetypeInput: encodedNested }, mappingDefaults);
  return { withDefaults, encodedNested };
}

/**
 * 发送前的三步（runtime 引擎 A 与 Run provider 同一个函数）：① **这个方式这次发哪些参数**只问方式参数 owner
 * （shared/modelArchetypes/modeParams.effectiveModeParams）：方式与变体读请求里带的（extras.archetype.modeId / variantId，
 * 渲染层已按输入现算过），这里不重算；没有方式记录、且目录行声明了档案的（Agent / MCP 无界面发送）按
 * modeWhenUnrecorded 取主方式。渲染层已过过一遍的请求再过一遍结果不变（幂等）。② mapping 级 defaultParams
 * （既有值优先，仅非档案派生的兜底）；③ **参考键形态投影**（createBody 给了才做，W1d）——把携带的参考投影到
 * body 真读的键（image_urls/first_frame_image…），见 headlessReferenceOverlay（放置交给 shared/generationLowering 的唯一降级函数）。
 *
 * 附一道 `size` 别名闸（见 sizeDefaultIsRatioSemantic）：调用方比例铺进的 `size` 仅当该模式 size 默认是比例形时
 * 才保留，否则剥掉，免得把只说像素的目标（火山 seedream 等）的 size 覆写成 "16:9" 发出废请求。
 *
 * `selected` 是这一次请求选中连接的**完整身份**——与清单、第三闸同一个 helper（modelCatalogListing.modelReferenceSelection）
 * 产出（2026-10-27）。以前这里只收散参数、往投影边界递一个只剩 `{ archetypeId }` 的缩减 meta：自写能力合同
 * （customCapabilityContract）声明的参考上限因此在第一闸读不到，headless 超量参考一路走到发送前才被别处拦或干脆发出去。
 */
export function prepareHeadlessTaskParams(
  extras: Record<string, unknown> | undefined,
  selected: HeadlessSelection,
  mappingDefaults: Record<string, unknown> | undefined,
  /** 这条 mapping 的 create body（给了才做参考键形态投影，W1d）。不给 = 只做①②缺参兜底，行为不变。 */
  createBody?: unknown,
  /** 这次真实派发走哪条路（发送口用 sendRouteFor 定一次）。缺省 = 就按这份 createBody 发。 */
  route: SendRoute = MAPPING_BODY_ROUTE,
): { extras: Record<string, unknown> | undefined; checkedVideoMode?: ArchetypeMode; maxPromptCharacters?: number } {
  assertDeclaredCapabilityForTask(selected.modelMeta, selected.taskKind);
  const { taskKind, vendorKey } = selected;
  const selection = resolveHeadlessMode(selected, extras);
  const { mode, modeSelection } = selection;
  if (selection.wireArchetype && !isLayerSplitMode(mode) && requestsLayerSplit(selected, extras)) {
    throw new ModeRouteMissingError(desktopT("modeInput.layerSplitWireMissing"));
  }
  const { withDefaults, encodedNested } = encodeHeadlessExtras(extras, mappingDefaults, taskKind, selection, route, createBody);
  // 内部角色只由下方核量生成，直接调用和嵌套投影都不能提供或覆盖。
  if (route.sends === "script" && (withDefaults?.$nomiReferenceRoles !== undefined ||
    (isJsonRecord(encodedNested) && encodedNested.$nomiReferenceRoles !== undefined))) {
    const subject = route.declared?.slots.map((slot) => slot.label).join(" / ") || taskKind;
    throw new PreSendError("reference-unsendable", desktopT("modeInput.routeMissing", { mode: route.declared?.vendorTerm ?? taskKind, slot: subject }), { subject });
  }
  // 手填方式由脚本直接读取 params。即使没有旧模板也要核对声明，不能让旧模板裁掉或改写脚本的输入。
  if (route.sends === "script" && route.declared) {
    if (!modeSelection || modeSelection.modeId !== route.declared.id) {
      throw new ModeRouteMissingError(desktopT("modeInput.routeMissing", {
        mode: route.declared.vendorTerm, slot: route.declared.slots.map((slot) => slot.label).join(" / "),
      }));
    }
    const { params, counts } = declaredScriptInputs(route.declared, withDefaults ?? {}, route.templateSlots);
    assertModeAcceptsInputs(modeSelection, params, { route: "seen", counts, unrouted: {} });
    return { extras: params };
  }
  // ③ 参考键形态投影（既有值优先 → 渲染层已填 archetypeInput 时 no-op）。在缺参兜底之后做，看到的是合并后的 extras。
  if (typeof createBody === "undefined") return { extras: withDefaults };
  const { source, projected } = headlessReferenceLowering(withDefaults, createBody, selected);
  const lowered = projected.placedKeys.length ? withLoweredReferences(source || {}, projected) : source;
  // ④ 这个方式收不收这一次的参数和输入（缺必需输入 / 依赖的槽没有 / 选项要的槽没有 / 参数组合 / 参考合计）：
  // 两个发送口都经这里，判在降级之后——数的是真要发出去的那几个键。规则只在 crossFieldConstraints 一处。
  // 互斥槽同时有料时，先按方式列表留下更靠前的一侧，再校验。接口要求省略另一边，不是整单拒发。
  if (!modeSelection || !mode) return { extras: lowered };
  const evidence = modeInputEvidence(mode, lowered ?? {}, createBody, selected, route);
  const omitted = slotsOmittedByExcludes(mode, (kind) => (evidence.counts[kind] ?? 0) > 0);
  const accepted = omitted.length ? withoutOmittedReferenceSlots(mode, lowered ?? {}, omitted) : lowered;
  assertModeAcceptsInputs(modeSelection, accepted ?? {}, omitted.length
    ? modeInputEvidence(mode, accepted ?? {}, createBody, selected, route)
    : evidence);
  // 只把本次过完约束的模式交给发送护栏。不得从请求自报的 extras 读取这份依据。
  const checkedVideoMode = route.sends === "mapping-body" && taskKind === "image_to_video"
    && modeSelection.archetype.kind === "video" && modeTransportFor(mode, modeSelection.archetype, vendorKey) === taskKind
    ? mode : undefined;
  return { extras: accepted, checkedVideoMode, maxPromptCharacters: mode.maxPromptCharacters };
}

/** @internal 只给测试用。保留只读取参数的断言入口，发送和计价都用 prepareHeadlessTaskParams。 */
export function applyHeadlessParamDefaults(...args: Parameters<typeof prepareHeadlessTaskParams>): Record<string, unknown> | undefined {
  return prepareHeadlessTaskParams(...args).extras;
}

/**
 * 这次请求真实派发走哪条路。只在发送口定一次（runtime.ts 解析出自定义调用脚本之后），发送前核输入（第④步）和
 * 老护栏 imageEditGuardError 读同一个结果：
 *   · mapping-body：按这条 mapping 的 create body 发，判定看得清这份 body 读哪几族素材。
 *   · script：自定义调用脚本接管，脚本自己读 params（referenceImages 等），目录里留着的 mapping body 不是派发那份——
 *     手填方式按声明检查，旧脚本没有声明，仍不能用失效的旧 body 把给了图的请求数成 0。
 */
export type SendRoute = { readonly sends: "mapping-body" } | {
  readonly sends: "script";
  readonly declared?: CustomCapabilityModeV1;
  readonly templateSlots?: readonly ArchetypeReferenceSlotKind[];
};
const MAPPING_BODY_ROUTE: SendRoute = { sends: "mapping-body" };
export function sendRouteFor(customCallScript: string | undefined, declared?: CustomCapabilityModeV1): SendRoute {
  if (!customCallScript) return MAPPING_BODY_ROUTE;
  return declared ? { sends: "script", declared, templateSlots: originalTemplateSlots(customCallScript) } : { sends: "script" };
}
/** 自定义调用脚本不承载结构化图层契约：发送预检与脚本执行器共用同一道拒发闸（P1）。 */
export function assertLayerSplitNotScriptRouted(
  mode: Pick<ArchetypeMode, "layerSplit"> | null | undefined,
  route: SendRoute,
): void {
  if (mode && isLayerSplitMode(mode) && route.sends === "script") {
    throw new ModeRouteMissingError(desktopT("modeInput.layerSplitCustomScriptUnsupported"));
  }
}
/** 这条路真要发出去的 create body（脚本接管 = 没有）。 */
export function dispatchedCreateBody(route: SendRoute, createBody: unknown): unknown {
  return route.sends === "script" ? undefined : createBody;
}

// 角色随核量结果走，不能进入配方指纹、报价或项目溯源。只在脚本本地化时放入内部参数袋。
const scriptRoles = Symbol("declaredScriptRoles");
export function scriptTransportExtras(extras?: JsonRecord & { [scriptRoles]?: JsonRecord }): JsonRecord | undefined {
  const roles = extras?.[scriptRoles];
  return roles ? { ...extras, $nomiReferenceRoles: roles } : extras;
}

/** 手填脚本只核一次实际交给它的素材。标准字段、显式槽键、合并键是同一组素材的不同写法。 */
function declaredScriptInputs(
  mode: CustomCapabilityModeV1,
  values: JsonRecord,
  templateSlots?: readonly ArchetypeReferenceSlotKind[],
): { params: JsonRecord; counts: ReferenceCounts } {
  const refuse = (kind: ArchetypeReferenceSlotKind): never => {
    const subject = desktopT(`modeInput.slotKind.${kind}`);
    throw new PreSendError("reference-unsendable", desktopT("modeInput.routeMissing", { mode: mode.vendorTerm, slot: subject }), { subject });
  };
  const sources = isJsonRecord(values.archetypeInput) ? [values, values.archetypeInput] : [values];
  const byKind = new Map<ArchetypeReferenceSlotKind, string[]>();
  const record = (kind: ArchetypeReferenceSlotKind, raw: unknown) => {
    const urls = (Array.isArray(raw) ? raw : [raw]).flatMap((value) => typeof value === "string" && value.trim() ? [value.trim()] : []);
    if (Array.isArray(raw) && urls.length !== raw.length) refuse(kind);
    if (!urls.length) return;
    if (!mode.slots.some((slot) => slot.kind === kind)) refuse(kind);
    const previous = byKind.get(kind);
    if (previous && (previous.length !== urls.length || previous.some((url, index) => url !== urls[index]))) refuse(kind);
    byKind.set(kind, urls);
  };
  const combined = combineForMode(mode);
  // 先按声明认领整组，不能按槽过滤以后才核量。每项只有一个主人，同一角色可有多件。
  const roles = new Map<string, ArchetypeReferenceSlotKind>();
  if (combined && !combined.flat) {
    for (const { role, kind } of combined.roleSlots) {
      if (roles.has(role)) refuse(kind);
      roles.set(role, kind);
    }
  }
  for (const source of sources) {
    const read = (kind: ArchetypeReferenceSlotKind, ...keys: string[]) => {
      for (const key of keys) if (key !== combined?.key) record(kind, source[key]);
    };
    read("first_frame", "firstFrameUrl", "first_frame_url");
    read("last_frame", "lastFrameUrl", "last_frame_url");
    read("source_video", "sourceVideoUrl", "source_video_url");
    read("image_ref", "referenceImages", "referenceImageUrls", "reference_images", "reference_image_urls");
    read("video_ref", "referenceVideoUrls", "reference_video_urls");
    read("audio_ref", "referenceAudioUrls", "reference_audio_urls");
    if (!combined) continue;
    const entries = source[combined.key];
    if (entries == null) continue;
    const subject = combined.roleSlots[0]!.kind;
    if (!Array.isArray(entries)) return refuse(subject);
    if (combined.flat) {
      if (combined.roleSlots.length === 1) record(subject, entries);
      continue;
    }
    const group = new Map<ArchetypeReferenceSlotKind, string[]>();
    for (const entry of entries) {
      if (!isJsonRecord(entry) || typeof entry.role !== "string") return refuse(subject);
      const kind = roles.get(entry.role);
      if (!kind || typeof entry.url !== "string" || !entry.url.trim()) return refuse(kind ?? subject);
      const urls = group.get(kind) ?? [];
      urls.push(entry.url);
      group.set(kind, urls);
    }
    for (const [kind, urls] of group) record(kind, urls);
  }
  const counts: ReferenceCounts = {};
  const lowered = lowerDeclaredHeadlessReferences(mode, ({ kind, target }) => {
    if (target.select === "declared") {
      for (const source of sources) record(kind, source[target.key]);
    }
    const urls = byKind.get(kind) ?? [];
    counts[kind] = urls.length;
    return urls;
  });
  for (const problem of lowered.problems) {
    if (problem.code === "reference_over_capacity") assertReferenceCapacity(SLOT_ACCEPTS[problem.kind][0]!, problem.max, problem.count);
  }
  // 带角色的每组已逐类核过顺序和地址，还须防整类缺失。扁平数组则要逐项重现。
  if (combined) {
    const actual = lowered.snapshot()[combined.key];
    for (const source of sources) {
      const raw = source[combined.key];
      if (raw == null) continue;
      const matches = combined.flat
        ? JSON.stringify(raw) === JSON.stringify(actual ?? [])
        : referenceValueCount(raw) === referenceValueCount(actual);
      if (!matches) refuse(mode.slots[0]!.kind);
    }
  }
  for (const kind of byKind.keys()) if (templateSlots && !templateSlots.includes(kind)) refuse(kind);
  // 与原参数一起做地址替换、序列化和回执重放。$ 不在声明键的字符集，脚本只看到 references。
  const images = byKind.get("image_ref");
  const params = withLoweredReferences({
    ...values,
    ...(images ? { referenceImages: images, referenceImageUrls: images } : {}),
    ...(byKind.has("video_ref") ? { referenceVideoUrls: byKind.get("video_ref") } : {}),
    ...(byKind.has("audio_ref") ? { referenceAudioUrls: byKind.get("audio_ref") } : {}),
    ...(byKind.has("first_frame") ? { firstFrameUrl: byKind.get("first_frame")![0] } : {}),
    ...(byKind.has("last_frame") ? { lastFrameUrl: byKind.get("last_frame")![0] } : {}),
    ...(byKind.has("source_video") ? { source_video_url: byKind.get("source_video")![0] } : {}),
  }, lowered);
  Object.defineProperty(params, scriptRoles, { value: Object.fromEntries(byKind) });
  return { params, counts };
}

type CatalogInputEvidence = ModeInputEvidence & {
  template?: { keys: readonly string[]; aliases: ReadonlySet<string> };
};

/** 标准列表只是已落好槽的参考或其子集时，不能再把整组算给每个首尾帧。 */
function projectedReferenceSlot(
  mode: ArchetypeMode, family: ReferenceFamily, list: unknown, read: (key: string) => unknown,
): ArchetypeReferenceSlotKind | null {
  if (!mode.attachmentLimits || !Array.isArray(list) || !list.length) return null;
  const slot = mode.slots.find((item) => item.kind === `${family}_ref`);
  if (!slot?.inputKey || slot.max === undefined || list.length > slot.max) return null;
  const placed = read(slot.inputKey);
  if (!Array.isArray(placed) || list.length > placed.length || new Set(list).size !== list.length) return null;
  return list.every((value) => typeof value === "string" && placed.includes(value)) ? slot.kind : null;
}

/**
 * 降级后的请求里，这个方式每个槽各带了几件（按绑定数：自己的键数项数，合并键按角色数；扁平合并分不清就整袋都算给它，宁可不拒），
 * 未声明的脚本只交下限。手填脚本看登记的槽，真实模板看能读到的键，模板没有位置的件数记进 unrouted。
 */
function modeInputEvidence(
  mode: ArchetypeMode,
  values: Record<string, unknown>,
  createBody: unknown,
  selected: ParameterReferenceSelection,
  route: SendRoute,
): CatalogInputEvidence {
  const placedByCanvas = isJsonRecord(values.archetypeInput) ? values.archetypeInput : {};
  const read = (key: string): unknown => {
    const top = values[key];
    return referenceValueCount(top) > 0 ? top : placedByCanvas[key];
  };
  const countBy = (declaration: ReturnType<typeof declarationForMode>): ReferenceCounts => {
    const counts: ReferenceCounts = {};
    for (const binding of declaration.bindings) {
      const target = binding.target;
      let count = 0;
      if (target.select === "declared") count = referenceValueCount(read(target.key));
      else if (target.select === "combined") {
        const value = read(target.key);
        const items = Array.isArray(value) ? value : [];
        count = binding.encoding.shape === "role-objects"
          ? items.filter((item) => isJsonRecord(item) && item.role === target.role).length
          : referenceValueCount(value);
      }
      counts[binding.kind] = (counts[binding.kind] ?? 0) + count;
    }
    return counts;
  };
  // 两份绑定都数、每种取大：按这条 body 的绑定（Run 路降级落的键），和按方式声明的绑定（画布拿不到 body，按方式声明放进
  // archetypeInput；body 不读合并键的渠道，模板照样从那里取——Runway Veo 首尾帧的 promptImage 就取自 image_urls）。
  const bodyDeclaration = declarationForMode(mode, createBody);
  const modeDeclaration = declarationForMode(mode);
  const byBody = countBy(bodyDeclaration);
  const byMode = countBy(modeDeclaration);
  const counts: ReferenceCounts = { ...byBody };
  for (const [kind, count] of Object.entries(byMode) as Array<[ArchetypeReferenceSlotKind, number]>) counts[kind] = Math.max(counts[kind] ?? 0, count);
  // body 读、但两份声明都没绑的参考键：调用方直接写在 body 键上的，或没有方式可读时「按 body 推声明」的降级按素材族挑的键
  // （headless / MCP 给标准输入键：Wan 首帧方式的图落 image_urls、Runway 的图落 image_url）。它们照样发出去。
  // 键自己说了是首帧 / 尾帧、这个方式又有那个槽 → 只算给那个槽；别的分不清是哪个槽 → 算给这个方式里收这一族素材的每个槽，宁可不拒。
  const credit = (family: ReferenceFamily, frame: ArchetypeReferenceSlotKind | null, count: number, into: ReferenceCounts = counts) => {
    if (count === 0) return;
    const slots = frame && mode.slots.some((slot) => slot.kind === frame)
      ? [frame]
      : mode.slots.filter((slot) => SLOT_ACCEPTS[slot.kind].includes(family)).map((slot) => slot.kind);
    for (const kind of slots) into[kind] = Math.max(into[kind] ?? 0, count);
  };
  const bodyKeys = bodyReferencedParamKeys(createBody);
  const declaredKeys = new Set([...bodyDeclaration.bindings, ...modeDeclaration.bindings]
    .flatMap(({ target }) => ("key" in target ? [target.key] : [...target.keys])));
  const bodyFamilies = new Set<ReferenceFamily>();
  const templateAliases = new Set<string>();
  for (const key of bodyKeys) {
    const family = referenceKeyCapacityDeclarationFor(key, selected)?.family;
    if (!family) continue;
    bodyFamilies.add(family);
    if (mode.slots.some((slot) => !slot.inputKey && SLOT_ACCEPTS[slot.kind].includes(family))) templateAliases.add(key);
    if (!declaredKeys.has(key)) credit(family, referenceFrameKindFor(key) ?? null, referenceValueCount(read(key)));
  }
  // 标准输入键（firstFrameUrl / referenceImages …）：调用方交进来的素材本身，在被各家键名改写之前。有的 body 不读具体键、
  // 由模板参数层从它们派生载体（火山 Seedance 的 volcengine_*_content 就从首帧 / 参考图造）。body 读得到这一族素材，就按标准键
  // 带的件数算，同样宁可不拒；body 根本没有这一族的位 → 带了也发不出去，记进 unrouted（判定说「这家走不了这个方式」，不说「没给」）。
  // 脚本接管：body 不是派发那份，问它读不读这一族没有意义——标准键照数（下限），整份标成看不清。
  const standard = referenceInputParams(values, selected);
  const STANDARD: ReadonlyArray<readonly [string, ReferenceFamily, ArchetypeReferenceSlotKind | null]> = [
    ["first_frame_url", "image", "first_frame"], ["last_frame_url", "image", "last_frame"],
    ["reference_images", "image", null], ["reference_image_urls", "image", null],
    ["reference_video_urls", "video", null], ["reference_audio_urls", "audio", null],
  ];
  const unrouted: ReferenceCounts = {};
  for (const [key, family, frame] of STANDARD) {
    const routed = route.sends === "script" || bodyFamilies.has(family);
    const slot = frame ?? projectedReferenceSlot(mode, family, standard[key], read);
    credit(family, slot, referenceValueCount(standard[key]), routed ? counts : unrouted);
  }
  return route.sends === "script" ? { route: "unseen", counts } : { route: "seen", counts, unrouted, template: { keys: bodyKeys, aliases: templateAliases } };
}

function assertModeAcceptsInputs(
  selection: { archetype: ModelArchetype; modeId: string; variantId?: string },
  values: Record<string, unknown>,
  evidence: CatalogInputEvidence,
): void {
  // selection.archetype 是入口按 selection.variantId 那一档收窄好的，不再收一遍。
  const { archetype } = selection;
  const mode = findArchetypeMode(archetype, selection.modeId);
  if (!mode) return;
  // The template overlays archetypeInput last. Validate the same effective scalars.
  const effective = isJsonRecord(values.archetypeInput) ? { ...values, ...values.archetypeInput } : values;
  if (evidence.route === "seen" && archetype.kind === "video" && archetype.modes.some(hasVideoOperation)) {
    // 同一模板会读多个方式的槽。拒绝显式夹带别的方式的媒体，不能只数本方式接得下的那几件。
    const accepted = new Set(mode.slots.map((slot) => slot.inputKey));
    if (mode.combineSlotsInto) accepted.add(mode.combineSlotsInto.key);
    // 模板别名只认该模板真正读取的键。手填脚本只认自己声明的槽。
    for (const key of evidence.template?.aliases ?? []) accepted.add(key);
    const reject = (key: string): never => {
      throw modeInputRefusal(archetype, mode, evidence.counts, { kind: "parameter", key });
    };
    for (const candidate of archetype.modes) {
      for (const { inputKey } of candidate.slots) {
        if (inputKey && !accepted.has(inputKey) && referenceValueCount(effective[inputKey])) reject(inputKey);
      }
    }
    const task = taskSourceFor(mode);
    if (task) {
      const nested = isJsonRecord(values.archetypeInput) ? values.archetypeInput : {};
      for (const key of [task.key, task.alias]) {
        if (!key || values[key] == null) continue;
        if (Object.prototype.hasOwnProperty.call(nested, key) && nested[key] !== values[key]) reject(key);
      }
      if ((effective[task.key] || (task.alias && effective[task.alias])) && !evidence.template?.keys.includes(task.key)) {
        reject(task.key);
      }
    }
  }
  const violation = validateModeConstraints(mode, effective, evidence);
  if (!violation) return;
  throw modeInputRefusal(archetype, mode, evidence.counts, violation);
}

export function taskTemplateParams(request: TaskParamsInput, selected?: ParameterReferenceSelection): JsonRecord {
  // 出站参考链接只在这里序列化（outboundReferenceUrl）：下面派生的 image_url / reference_images /
  // chat_image_parts / json_edit_* 都取自序列化后的值，模板只是搬值，发出去的字段叫什么都不影响。
  const extras = serializeReferenceParams(request.extras || {});
  const size = request.width && request.height ? `${request.width}x${request.height}` : firstString(extras.size, extras.aspectRatio);
  // duration 可能是数字（节点「5s」标量参数存的就是 number 5）——firstString 只认字符串会把它吞成 ""，
  // 导致 body 的 duration 为空（实测）。数字原样保留，字符串走 trim。
  // 缺省：请求已过方式参数 owner（带 archetype.modeId）时，时长在不在由那个方式决定——缺就整键不发；
  // 不归档案管的请求（自建中转、ComfyUI…）照旧缺省 ""（老中转的报文被升级测试逐字钉住）。
  const durationRaw = extras.duration ?? extras.durationSeconds ?? extras.videoDuration;
  const durationText = typeof durationRaw === "number" ? durationRaw : firstString(durationRaw);
  const duration = durationText === "" && passedModeParamsOwner(extras) ? undefined : durationText;
  // Numeric controls can arrive from persisted node params as strings. Keep the
  // wire type stable for strict providers (APIMart TTS rejects speed="1.5").
  // Invalid non-empty values remain visible to the provider instead of being
  // silently replaced with a default.
  const speed = numericWireParam(extras.speed);
  const refInput = referenceInputParams(extras, selected);
  const jsonEditInput = jsonImageEditInput(refInput.reference_images);
  // **要发出去的 model 串**只问唯一 owner（electron/shared/modelArchetypes/wireModelIdentity.resolveWireModel）：
  // 这条 op 声明了收档案所选的线上名（只有内置目录登记表盖章）→ 变体 > 模式 modelEnum > 连接名；
  // 否则一律连接名（modelAlias || modelKey，与 `{{model.modelKey}}` 同一个表达式）。
  // 它在下面**最后**写进 params.model：extras.model、archetypeInput.model、headless 默认、Agent 参数
  // 都盖不掉——2026-10-16 两位用户的自建中转就是被 `...refInput` 里的档案名（kie 拆分 id）盖掉了连接名。
  // 键必须始终在场：模板对整 token 的 undefined 是整键丢弃，没有 model 的请求中转必 400。
  const wireModel = resolveWireModel({
    operation: selected?.operation,
    connection: {
      vendorKey: selected?.vendorKey ?? "",
      modelKey: firstString(selected?.modelKey, extras.modelKey),
      modelAlias: selected?.modelAlias,
      modelMeta: selected?.modelMeta,
    },
    extras,
    taskKind: request.kind,
  });
  const params: JsonRecord = {
    ...extras,
    // An unset size must stay undefined so exact template fields are omitted.
    // Sending the empty alias (the persisted value for the gpt-image-2
    // `Auto` aspect-ratio choice) makes OpenAI-compatible endpoints reject the
    // request with `Invalid size ""` instead of applying their default.
    size: size || undefined,
    // n 强制数字（OpenAI images 要 int；UI number 参数可能存成字符串 "1"，整 token 会原样发 → 严格端点 400）。
    n: Number(extras.n) || 1,
    width: request.width,
    height: request.height,
    seed: request.seed ?? numericWireParam(extras.seed),
    steps: request.steps ?? numericWireParam(extras.steps),
    cfgScale: request.cfgScale,
    cfg_scale: request.cfgScale ?? numericWireParam(extras.cfg_scale),
    negative_prompt: request.negativePrompt ?? extras.negative_prompt,
    duration,
    ...(speed !== undefined ? { speed } : {}),
    // 空→undefined（不是 ""）：body 的 `image: "{{request.params.image_url}}"` 整 token 渲染时，
    // undefined 会被丢弃、"" 却会当空字段发出去（纯文生图/文生视频误带 image:"" 会被部分中转拒）。
    image_url: singleImageAlias(extras, refInput, selected),
    // 参考输入（单图首/尾帧 + 多参考数组）—— 构建逻辑在 electron/catalog/archetypeInput（M5）。
    ...refInput,
    // chat/completions 多模态图生图（通用中转 gemini/nano-banana 系）：参考图 → content 里的 image_url 项数组。
    // 声明式模板展不开变长数组，故在此把 reference_images 建成 parts 数组；op body 用整 token 引用，
    // renderTemplateValue 会把它摊平进 content（见 requestPipeline flatMap）。空数组 → content 只剩 text 项。
    chat_image_parts: chatImageParts(refInput.reference_images),
    // JSON image-edits 协议（xAI Imagine 等）：单图必须是 image，多图必须是 images；模板层只负责
    // 丢 undefined，条件造型在这里一次完成。官方最多 3 张，超出的参考图不误发给严格端点。
    json_edit_image: jsonEditInput.image,
    json_edit_images: jsonEditInput.images,
    // xAI 单图编辑固定沿用输入图比例；只有多图编辑才允许显式 aspect_ratio。
    json_edit_aspect_ratio: jsonEditInput.images ? firstString(extras.aspect_ratio, extras.aspectRatio) || undefined : undefined,
    max_tokens: extras.maxTokens ?? extras.max_tokens,
    // 通用中转视频的 `metadata`（供应商自定义参数袋）——**整个对象在这里构造，不在模板里逐键写**。
    // 理由是模板层的一个真实边界：它丢得掉值为 undefined 的**键**，却丢不掉因此变空的**父对象**，
    // 逐键写法在用户什么都没填时会发出 `"metadata":{}`（实测），凭空给严格端点多一个空对象。
    // 没有任何内容 → 整个键 undefined → 模板把 metadata 一起丢掉，wire 与加这个字段之前逐字节一致。
    relay_metadata: relayVideoMetadata(request.negativePrompt ?? extras.negative_prompt),
  };
  // 最后一步、且只此一处：extras / archetypeInput / headless 默认里带来的 model 都不是输入。
  if (wireModel) params[WIRE_MODEL_PARAM] = wireModel;
  else delete params[WIRE_MODEL_PARAM];
  return params;
}

/** 这份 extras 过没过方式参数 owner：带着这次的方式记录（archetype.modeId）就算。 */
function passedModeParamsOwner(extras: JsonRecord): boolean {
  return isJsonRecord(extras.archetype) && firstString(extras.archetype.modeId) !== "";
}

/**
 * 通用中转视频 `metadata` 袋（R5 核 doc.newapi.pro/api/kling-jimeng/ 2026-09-03，原文：
 * 「供应商特定/自定义参数（如 negative_prompt, style, quality_level 等）」）。
 *
 * 只放**文档点名**的键。这是有意的克制：metadata 是自由袋，往里塞我们自己想当然的键名
 * （generate_audio 之类）不会报错、也不会生效，只会变成一种更难发现的静默丢弃——
 * 看起来发出去了，实际上没有哪个供应商认得。没有文档依据的参数宁可如实标成「送不到」。
 */
function relayVideoMetadata(negativePrompt: unknown): JsonRecord | undefined {
  const negative = firstString(negativePrompt);
  return negative ? { negative_prompt: negative } : undefined;
}

function numericWireParam(value: unknown): number | string | undefined {
  if (value === null || typeof value === "undefined") return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value !== "string") return value == null ? undefined : String(value);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : trimmed;
}


/**
 * headless / MCP 的参考读法（W1d 起的「body 读哪个键就放哪个键」）：读出这次携带了哪些参考、哪张明确是首 / 尾帧、
 * 哪些键已经有值，然后交给**唯一的降级函数**放（`shared/generationLowering/headlessReferences.ts` 按 body 推声明，
 * `lowerGenerationIntent` 放）。这里不挑键、不定形状、不写值——S3（2026-11-08）把这里原来的第三份拼法收走了。
 *
 * 先跑一圈「显式值的张数上限」：引擎 B 与 MCP 显式参数把参考直接写进 body 键（image_urls…），不经携带字段，
 * 也要在出网前按模型声明数清（2026-10-27）。
 *
 * @returns 仅**新放**的键（overlay）的冻结快照；无可放 → 空对象。只读：给测试、说明与盘点看；
 * 要并进请求参数走 `applyHeadlessParamDefaults`（它拿的是解析产物本身，经 `withLoweredReferences` 并入）。
 * @internal 只给测试用
 */
export function headlessReferenceOverlay(
  extras: Record<string, unknown> | undefined,
  createBody: unknown,
  selected?: ParameterReferenceSelection,
): Readonly<Record<string, unknown>> {
  return headlessReferenceLowering(extras, createBody, selected).projected.snapshot();
}

/** headless 参考的解析产物（`headlessReferenceOverlay` 的读法 + 唯一的降级函数）；超量在这里出网前拒。 */
function headlessReferenceLowering(
  extras: Record<string, unknown> | undefined,
  createBody: unknown,
  selected?: ParameterReferenceSelection,
): { source: JsonRecord | undefined; projected: LoweredGeneration } {
  let src = extras || {};
  const bodyKeys = bodyReferencedParamKeys(createBody);
  let archetypeInput = isJsonRecord(src.archetypeInput) ? src.archetypeInput : {};
  const hasNonEmpty = (value: unknown): boolean =>
    value !== null && typeof value !== "undefined" && (
      (typeof value === "string" && value.trim() !== "") ||
      (Array.isArray(value) && value.length > 0) ||
      (typeof value !== "string" && !Array.isArray(value))
    );
  const carried = carriedReferenceUrlsByFamily(src, selected);
  for (const key of bodyKeys) {
    const detail = referenceKeyCapacityDeclarationFor(key, selected);
    if (!detail || detail.max === undefined) continue;
    assertReferenceCapacity(detail.family, detail.max, referenceUrlCount(src[key]));
    if (detail.asArray && detail.max === 1) {
      // 旧稿或直接调用也能填嵌套槽。单槽自身按元素核量，跨层同一张图只计一次。
      assertReferenceCapacity(detail.family, detail.max, referenceUrlCount(archetypeInput[key]));
      const direct = referenceUrlsByFamily({ [key]: src[key] });
      assertReferenceCapacity(detail.family, detail.max, new Set([...carried[detail.family], ...direct[detail.family]]).size);
      // 已放进槽的值不经过后面的补位。两层都要守住单元素数组，嵌套空值不能盖掉有效来源。
      if (typeof src[key] === "string" && hasNonEmpty(src[key])) src = { ...src, [key]: [src[key]] };
      if (Object.hasOwn(archetypeInput, key) && (!hasNonEmpty(archetypeInput[key]) || typeof archetypeInput[key] === "string")) {
        const value = archetypeInput[key];
        archetypeInput = { ...archetypeInput };
        if (hasNonEmpty(value)) archetypeInput[key] = [value];
        else delete archetypeInput[key];
        src = { ...src, archetypeInput };
      }
    }
  }

  const normalized = referenceInputParams(src, selected);
  const frameUrl = (key: string): string | undefined =>
    typeof normalized[key] === "string" && (normalized[key] as string).trim() ? (normalized[key] as string).trim() : undefined;
  const firstFrame = frameUrl("first_frame_url");
  const lastFrame = frameUrl("last_frame_url");
  const lowered = lowerHeadlessReferences(createBody, {
    carried,
    placed: referenceUrlsByFamily({
      ...Object.fromEntries(bodyKeys.map(key => [key, src[key]])),
      ...archetypeInput,
    }),
    frames: { ...(firstFrame ? { first_frame: firstFrame } : {}), ...(lastFrame ? { last_frame: lastFrame } : {}) },
    occupied: (key) => hasNonEmpty(src[key]) || hasNonEmpty(archetypeInput[key]),
    standardAggregateCarried: Array.isArray(src.referenceImages),
  }, selected);
  const problem = lowered.problems[0];
  if (problem) assertReferenceCapacity(problem.family, problem.max, problem.count);
  return { source: extras ? src : undefined, projected: lowered.lowered };
}
