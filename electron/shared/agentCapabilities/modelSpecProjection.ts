// 「模型说明书」的**唯一投影**：薄名单一档、单模型详情一档，两个模型面共用这一份。
//
// 为什么要它（2026-09-21 用户拍板：「MCP 不能重造一套，而是复用」「分级披露，里外都要做」）：
// 在这之前，应用内 Agent 的 `list_models` 返回完整 `AgentModelEntry`（modes/params/slots），
// 而对外 MCP 面的 `nomi_read{target:"models"}` 只有 vendor/modelKey/kind/label —— **没有参数名**。
// 验收实测：外部面 8 个 run **0 个**走到建草稿，模型拿不到参数名时连计划都提不出来。
// 同一件事，两个入口差了一个数量级。
//
// 分级的形状不是自创：MCP 2026-07-28 规范本身**没有**「工具结果内部再分级」的机制
// （https://modelcontextprotocol.io/specification/2026-07-28/server/tools ，2026-09-21 读全文），
// 分级披露是**规范之上的设计模式**——Solo.io 的 agentgateway 把上游工具表换成
// `get_tool` / `invoke_tool` 两个元工具「so clients see only a lightweight index」
// （https://www.solo.io/blog/mcp-progressive-disclosure ，同日读全文）。
// 本仓早有同形状的先例：`skills.list`（元数据，不含正文）/ `skills.read`（正文），
// `dispatcher.ts` 那行注释原话就是「渐进披露，不含正文」。模型目录照抄它，不发明第三种。
//
// 为什么薄的那一档必须真薄：108 个模型的完整说明书是十万字量级，塞进每一回合就是把
// 上下文烧光、把工具写对率拖垮。薄名单只留**选型需要的最少字段**，选定之后再查那一个。
import { acceptsMultipleDeclaredImages } from "../modelArchetypes/anchorPolicy";
import type { AgentModelEntry, AgentModelVariant } from "./availableModels";
import { missingDeclaredCapabilityFields } from "../customCapabilityContract";
import { EVERY_VARIANT, resolveArchetypeVariant, resolveModelArchetype } from "../modelArchetypes";
import { modelHandleOf } from "./modelHandle";
import type { VariantWithInputs } from "../modelArchetypes/entry";
import type { ArchetypeReferenceSlot, ModelParameterControl } from "../videoCapabilities/types";

/** A listed model without a media profile keeps its identity, with no invented settings. */
export function agentModelEntry(row: {
  vendor: string | null; modelKey: string; modelAlias?: string | null; label: string; kind?: AgentModelEntry["kind"];
  meta?: NonNullable<Parameters<typeof resolveModelArchetype>[0]>["meta"];
}): AgentModelEntry | undefined {
  const archetype = missingDeclaredCapabilityFields(row.meta).length ? null : resolveModelArchetype({
    modelKey: row.modelKey,
    modelAlias: row.modelAlias ?? null,
    vendorKey: row.vendor,
    meta: row.meta,
  }, { variant: EVERY_VARIANT });
  const kind = archetype?.kind ?? row.kind;
  if (!kind) return undefined;
  return {
    modelId: row.modelKey,
    modelAlias: row.modelAlias ?? null,
    vendor: row.vendor,
    label: row.label,
    kind,
    ...(archetype ? { archetypeId: archetype.id } : {}),
    defaultModeId: archetype?.defaultModeId ?? (kind === "text" ? "chat" : ""),
    modes: archetype
      ? archetype.modes.map((mode) => ({
          modeId: mode.id,
          vendorTerm: mode.vendorTerm,
          intent: mode.intent,
          hint: mode.hint,
          ...(mode.consumesAnchors ? { consumesAnchors: mode.consumesAnchors } : {}),
          params: mode.params,
          slots: mode.slots.map((slot) => ({
            kind: slot.kind,
            label: slot.label,
            ...(slot.max !== undefined ? { max: slot.max } : slot.asArray ? { asArray: true } : {}),
            ...(slot.characterIndexed ? { characterIndexed: true as const } : {}),
          })),
        }))
      : kind === "text" ? [{ modeId: "chat", vendorTerm: "chat", intent: "generate or rewrite text", hint: "", params: [], slots: [] }] : [],
    ...(archetype?.variants?.length
      ? {
          variants: archetype.variants.map((variant) => ({
            id: variant.id,
            label: variant.label,
            ...(variant.modelKey ? { modelKey: variant.modelKey } : {}),
          })),
          ...(archetype.defaultVariantId ? { defaultVariantId: archetype.defaultVariantId } : {}),
        }
      : {}),
  };
}

/** 这个模型此刻能不能用——与 Nomi 自己界面里的下拉读的是同一个答案。 */
export type ModelAvailabilityFacts = {
  /** ok / missing / locked / needs_resave。 */
  keyStatus: string;
  usable: boolean;
  /** 一句人话：可用就报可用，不可用各报缺口 + 该干什么。 */
  statusReason: string;
};

/**
 * 薄名单一行里两面共享的事实：**只够选型**。
 * 没有 params、没有 slots、没有每个 mode 的说明——那些在详情那一档。
 */
type ModelSpecFacts = Partial<ModelAvailabilityFacts> & {
  label: string;
  kind: AgentModelEntry["kind"];
  /** 有哪些模式（只给 id，够模型判断「这个模型有没有图生视频」）。 */
  modeIds: string[];
  /** 有哪些变体（只给 id）。不投就是「可被拒、不可发现」。 */
  variantIds?: string[];
  /** 能力位：这个模型**任一模式**吃不吃图/视频/音频参考。连边与选型都靠它先筛一轮。 */
  accepts: { image: boolean; video: boolean; audio: boolean; multiImage: boolean };
};
export type ModelSpecRow = { model: string } & ModelSpecFacts;

type ReferenceLimitsByMode = Record<string, {
  maxTotalReferences?: number;
  slots: Pick<ArchetypeReferenceSlot, "kind" | "max" | "requiresAnyOf">[];
}>;

/** 单模型详情：薄名单那一行 + 全部模式、参数、参考槽、变体。 */
export type ModelSpecDetail = ModelSpecRow & {
  archetypeId?: string;
  modelAlias: string | null;
  defaultModeId: string;
  defaultVariantId?: string;
  modes: AgentModelEntry["modes"];
  /** Mode parameters are for the default variant. Apply these differences for a named variant. */
  variants?: Array<AgentModelVariant & {
    modeIds?: string[];
    referenceLimitsByMode?: ReferenceLimitsByMode;
    parameterOverridesByMode?: Record<string, Record<string, ModelParameterControl | null>>;
  }>;
};

const IMAGE_SLOTS = new Set(["image_ref", "first_frame", "last_frame"]);

/** 这个模型任一模式吃哪些参考——从档案声明的槽 derive，不另立一份判据。 */
function acceptsOf(entry: AgentModelEntry): ModelSpecFacts["accepts"] {
  const slots = entry.modes.flatMap((mode) => mode.slots);
  const kinds = new Set(slots.map((slot) => slot.kind));
  return {
    image: [...kinds].some((kind) => IMAGE_SLOTS.has(kind)),
    video: kinds.has("video_ref") || kinds.has("source_video"),
    audio: kinds.has("audio_ref"),
    // 能不能一次吃多张图：看声明的槽容量，不另立判据。
    multiImage: entry.archetypeId?.startsWith("custom-capability:")
      ? entry.modes.some((mode) => acceptsMultipleDeclaredImages(mode.slots))
      : slots.some((slot) => IMAGE_SLOTS.has(slot.kind) && (slot.max === undefined ? slot.asArray === true : slot.max > 1)),
  };
}

/**
 * `availability` 可缺省：应用内那一面的清单是渲染层按「此刻可用」筛过再推上来的，
 * 少数装配路径（测试夹具、还没接目录的宿主）拿不到那三样。**缺就不写**，不编一个 `usable: true`
 * ——「不知道」和「可用」是两件事。生产两面都由目录注入，故两面都有。
 */
export function modelSpecRow(entry: AgentModelEntry, availability?: ModelAvailabilityFacts): ModelSpecRow {
  return {
    model: modelHandleOf(entry),
    label: entry.label,
    kind: entry.kind,
    modeIds: entry.modes.map((mode) => mode.modeId),
    ...(entry.variants?.length ? { variantIds: entry.variants.map((variant) => variant.id) } : {}),
    accepts: acceptsOf(entry),
    ...availability,
  };
}

/** A variant may remove a control (null), add one, or narrow its allowed values. */
function changedParameters(base: ModelParameterControl[], selected: ModelParameterControl[]): Record<string, ModelParameterControl | null> {
  const changes: Record<string, ModelParameterControl | null> = {};
  for (const control of selected) {
    const previous = base.find((item) => item.key === control.key);
    if (previous !== control && JSON.stringify(previous) !== JSON.stringify(control)) changes[control.key] = control;
  }
  for (const control of base) {
    if (!selected.some((item) => item.key === control.key)) changes[control.key] = null;
  }
  return changes;
}

/** Thin lists and renderer callers keep their original entries. Specialize only the requested model. */
function variantDetails(entry: AgentModelEntry): Pick<ModelSpecDetail, "modes" | "variants" | "defaultVariantId"> {
  const unmodified = { modes: entry.modes, ...(entry.variants?.length ? { variants: entry.variants } : {}),
    ...(entry.defaultVariantId ? { defaultVariantId: entry.defaultVariantId } : {}) };
  if (!entry.variants?.length || !entry.archetypeId) return unmodified;
  // 每一档的参数都问唯一入口（以前这里自己串「按 id 找 → 供应商 → 档」）。名单层给的方式是全部档的并集，这一刀不变。
  const model = { modelKey: entry.modelId, modelAlias: entry.modelAlias, vendorKey: entry.vendor, meta: { archetypeId: entry.archetypeId } };
  const archetypeFor = (variant: { variantId: string | undefined; modelId: string | undefined }) => {
    const archetype = resolveModelArchetype(model, { variant });
    // User-declared models without a registered archetype own their supplied controls (an unknown id must not fall back to name matching).
    return archetype?.id === entry.archetypeId ? archetype : null;
  };
  const defaultArchetype = archetypeFor({ variantId: undefined, modelId: entry.modelId });
  if (!defaultArchetype) return unmodified;
  const defaultVariantId = resolveArchetypeVariant(defaultArchetype, { modelId: entry.modelId })?.id;
  const modes = entry.modes.map((mode) => {
    const params = defaultArchetype.modes.find((item) => item.id === mode.modeId)?.params;
    return params ? { ...mode, params } : mode;
  });
  const inputModes = new Set(defaultArchetype.variants?.flatMap((v: VariantWithInputs) => Object.keys(v.modeInputs ?? {})));
  const variants = entry.variants.map((variant) => {
    const isDefault = variant.id === defaultVariantId;
    if (isDefault && !inputModes.size) return variant;
    const selected = isDefault ? defaultArchetype : archetypeFor({ variantId: variant.id, modelId: undefined });
    if (!selected) return variant;
    const byMode: Record<string, Record<string, ModelParameterControl | null>> = {};
    const selectedModeIds = selected.modes.map((item) => item.id);
    const restrictsModes = modes.some((mode) => !selectedModeIds.includes(mode.modeId));
    const limits: ReferenceLimitsByMode = {};
    for (const mode of modes) {
      const active = selected.modes.find((item) => item.id === mode.modeId);
      if (active && inputModes.has(mode.modeId)) {
        const base = defaultArchetype.modes.find((item) => item.id === mode.modeId);
        if (isDefault || active.slots !== base?.slots || active.maxTotalReferences !== base?.maxTotalReferences) {
          limits[mode.modeId] = {
            maxTotalReferences: active.maxTotalReferences,
            slots: active.slots.map(({ kind, max, requiresAnyOf }) => ({ kind, max, requiresAnyOf })),
          };
        }
      }
      const params = active?.params;
      if (!params || params === mode.params) continue;
      const changes = changedParameters(mode.params, params);
      if (Object.keys(changes).length) byMode[mode.modeId] = changes;
    }
    return {
      ...variant,
      ...(restrictsModes ? { modeIds: modes.filter((mode) => selectedModeIds.includes(mode.modeId)).map((mode) => mode.modeId) } : {}),
      ...(Object.keys(limits).length ? { referenceLimitsByMode: limits } : {}),
      ...(Object.keys(byMode).length ? { parameterOverridesByMode: byMode } : {}),
    };
  });
  return { modes, variants, defaultVariantId };
}

export function modelSpecDetail(entry: AgentModelEntry, availability?: ModelAvailabilityFacts): ModelSpecDetail {
  return {
    ...modelSpecRow(entry, availability),
    ...(entry.archetypeId ? { archetypeId: entry.archetypeId } : {}),
    modelAlias: entry.modelAlias,
    defaultModeId: entry.defaultModeId,
    ...variantDetails(entry),
  };
}

// 写下的模型名 → 哪一个说明书：不在这里认。2026-11-17 起名字只在 `modelHandle.ts` 的名字主人认
// （`resolveModelIdentity`），外部读详情（`modelSpecRead.requireModelSpecDetail`）直接问它、按原码包装。
// 以前这里的 `resolveModelEntry` 是第三个认名字的地方：大小写 / 别名认，近似写法不认，和起草那条路各说各的。
