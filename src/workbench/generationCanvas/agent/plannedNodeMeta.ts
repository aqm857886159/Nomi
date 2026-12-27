// 把 agent 建议的 modelKey/modeId/params 校验+补全成可写入 node.meta 的对象。
//
// 关键约束（bug① spike）：agent 一旦写了 modelKey，useNodeModelAutoSelect 的 effect1（只在
// modelKey 空时跑）就不会再自动补 vendor/label/默认参数——所以这里必须**自铺全**：
// modelVendor / modelLabel / archetype.{id,modeId} / 该 mode 的默认参数，再用 agent 的合法参数覆盖。
import type { AgentModelEntry } from "./availableModels";
import { stamp } from "../../../../electron/shared/agentCapabilities/seenWrite";
import { parameterReferenceModelIdentity } from "../../../../electron/shared/contracts/parameterReferenceContract";
import { resolveModelParams } from "../../../../electron/shared/videoCapabilities/resolveModelParams";
import {
  canonicalArchetypeVariantId,
  resolveModelArchetype,
  type ArchetypeVariantPick,
  type ModelArchetype,
} from "../../../../electron/shared/modelArchetypes";
import type { ModelParameterControl } from "../../../../electron/shared/videoCapabilities/types";
import { pickImplicitVendorMatch } from "../../../config/modelIdentity";
import { aspectRatioControlKey, aspectRatioControlsOf, aspectRatioParameter, placeAspectRatio } from "../../../../electron/shared/aspectRatioValue";
import { ASPECT_EXPLICIT_META_KEY } from "../nodes/aspectExplicit";
import { ANCHOR_META_KEYS } from "../model/anchorBibleKeys";
import { landedSeconds } from "../../../../electron/shared/storyboard/storyboardShotScope";
import { paramSeconds } from "../../../../electron/shared/videoCapabilities/paramValue";

export type PlannedNodeModelInput = {
  modelKey?: unknown;
  /** Canonical catalog vendor identity selected alongside modelKey. */
  vendor?: unknown;
  /** Backward-compatible wire alias for vendor (normalised before persistence). */
  modelVendor?: unknown;
  modeId?: unknown;
  /** Model-archetype variant identity (for example `fast` or `mini`). */
  variantId?: unknown;
  params?: unknown;
  metadata?: unknown;
  derivedVideoAspectKey?: string;
};

function nonBlankString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/** Resolve the curated archetype again at the write boundary so variant
 * parameter narrowing and the persisted `{ id, modeId, variantId }` namespace
 * use the same source as the canvas composer. */
export function entryArchetype(entry: AgentModelEntry, variant: ArchetypeVariantPick): ModelArchetype | null {
  if (!entry.archetypeId) return null;
  return resolveModelArchetype({
    modelKey: entry.modelId,
    modelAlias: entry.modelAlias,
    vendorKey: entry.vendor,
    meta: { archetypeId: entry.archetypeId },
  }, { variant });
}

/**
 * 模型清单索引：**同时**含 `vendor::modelKey` 与裸 `modelKey` 两种键。
 * 前者是身份唯一键（同名模型来自不同供应商是两个模型）；后者供旧计划/无 vendor 的目录行回落。
 * 裸键由 `pickImplicitVendorMatch` 决定落哪家——与分镜/画布模型框回显旧数据用的是**同一个判定口**
 * （用户顺序 > 官方 > 内置中转 > 自接 > 目录序），所以一条只记了模型名的旧镜头，界面上显示哪家，请求就发去哪家。
 * 以前取「第一次出现」的条目，而目录是新接入的在前：用户一自定义同名模型，裸键就悄悄换成了它（2026-09-21）。
 * 所有落地路径（applyCanvasToolCall / storyboardRowActions / multiShotCanvasLanding）共用本构造器（P1）。
 */
export function buildModelEntryIndex(entries: readonly AgentModelEntry[], orderedVendorKeys: readonly string[] = []): Map<string, AgentModelEntry> {
  const index = new Map<string, AgentModelEntry>();
  const byModelId = new Map<string, AgentModelEntry[]>();
  for (const entry of entries) {
    if (entry.vendor) index.set(`${entry.vendor}::${entry.modelId}`, entry);
    const bucket = byModelId.get(entry.modelId);
    if (bucket) bucket.push(entry);
    else byModelId.set(entry.modelId, [entry]);
  }
  for (const [modelId, bucket] of byModelId) {
    const implicit = pickImplicitVendorMatch(bucket, (row) => row.vendor, orderedVendorKeys);
    if (implicit) index.set(modelId, implicit);
  }
  return index;
}

export const MODEL_IDENTITY_META_KEYS: readonly string[] = ['modelKey', 'modelAlias', 'modelLabel', 'archetype', 'modelVendor', 'vendor',
  'imageModel', 'imageModelVendor', 'videoModel', 'videoModelVendor', 'modelAuto', 'modelFromDefault'];

// Show only the addressable choice. The queue must also detect changes to picker metadata.
export function nodeModelSelection(meta: Record<string, unknown> = {}) {
  const { modelKey: modelId, vendorKey: providerId } = parameterReferenceModelIdentity(meta);
  const { modeId, variantId, modeChosenBy } = (meta.archetype ?? {}) as Record<string, unknown>;
  return {
    model: { providerId, modelId, modeId: nonBlankString(modeId) || undefined, variantId: nonBlankString(variantId) || undefined },
    automaticMode: modeChosenBy !== 'human',
    modelStamp: stamp(MODEL_IDENTITY_META_KEYS.map(key => meta[key]))!,
  };
}

// Replace a prior choice on the caller's private copy. An own property with an
// undefined value would make the live node impossible to restore after delete.
export function replacePlannedModel(meta: Record<string, unknown>, planned: Record<string, unknown>) {
  for (const key of MODEL_IDENTITY_META_KEYS) delete meta[key];
  Object.assign(meta, planned);
}

/** 首次放上画布和后续改稿都按同一目标档案保留合法的显式参数。 */
export function resolvePlannedParams(controls: readonly ModelParameterControl[], previousParams: Record<string, unknown>) {
  return resolveModelParams({
    controls, intent: {}, previousParams,
    policy: { author: 'Agent', invalid: '静默丢换默认' },
  });
}

/**
 * 这份选择落在清单里的哪个模型、哪一档、哪个方式，这个模型一共有哪几个方式。清单里没有 → undefined。
 * 落卡（`buildPlannedNodeMeta`）和「助手写来的方式、参数这个模型认不认」（`planModelNames`）都从这里问：
 * 两处各查一遍，就会出现「收下了，落卡时又换成默认」。
 */
export function plannedModelSurface(
  planned: { modelKey: string; modelVendor?: string; modeId?: unknown; variantId?: unknown },
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
) {
  const { modelKey, modelVendor } = planned;
  // 记了供应商只认那一家（或没记供应商的旧目录行）；裸名回落只给没记供应商的旧计划。
  const bare = entryByKey.get(modelKey);
  const entry = modelVendor
    ? entryByKey.get(`${modelVendor}::${modelKey}`) ?? (bare && (!bare.vendor || bare.vendor === modelVendor) ? bare : undefined)
    : bare;
  if (!entry) return undefined;
  // 参数面永远是这个节点真跑的那一档（入口按唯一 owner 落档）。
  const archetype = entryArchetype(entry, (every) => ({ variantId: canonicalArchetypeVariantId(every, planned.variantId), modelId: modelKey }));
  const wantModeId = nonBlankString(planned.modeId);
  // Normalize the renderer-facing and agent-facing mode shapes before the
  // common parameter pass. This keeps the write boundary independent of which
  // catalog projection supplied the entry.
  const archetypeMode =
    archetype?.modes.find((candidate) => candidate.id === wantModeId) ??
    archetype?.modes.find((candidate) => candidate.id === entry.defaultModeId);
  const entryMode =
    entry.modes.find((candidate) => candidate.modeId === wantModeId) ??
    entry.modes.find((candidate) => candidate.modeId === entry.defaultModeId) ??
    entry.modes[0];
  return {
    entry,
    archetype,
    modeIds: archetype ? archetype.modes.map((mode) => mode.id) : entry.modes.map((mode) => mode.modeId),
    mode: archetypeMode ? { modeId: archetypeMode.id, params: archetypeMode.params } : entryMode,
  };
}

/**
 * 写来的参数落在这个方式上是什么样：比例翻到真实控件键、秒数落到最近的一档，其余规整政策统一交给共享主人。
 * `written` = 翻好键的原话，`changes` = 其中这个方式不认、换掉了的。落卡和「写来的这个模型认不认」同样都问这里。
 */
export function landedModeParams(controls: readonly ModelParameterControl[], authored: Record<string, unknown>) {
  const ratioControls = aspectRatioControlsOf(controls);
  const seconds = paramSeconds({ duration: authored.duration });
  const placed = placeAspectRatio(seconds ? { ...authored, duration: landedSeconds(controls, seconds) } : authored, ratioControls);
  return {
    ...resolvePlannedParams(controls, placed.parameters),
    written: placed.parameters,
    // 哪个控件是这个模式的比例控件按控件的选项判（与 placeAspectRatio 同一个判据），不按键名：
    // Agnes Video 2.5 的 `size` 是清晰度（720P / 960P / 2K），比例在 `aspect_ratio`。
    ratioKey: aspectRatioControlKey(ratioControls),
    ratioFits: placed.outcome !== 'unsupported',
  };
}

export function buildPlannedNodeMeta(
  planned: PlannedNodeModelInput,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
): Record<string, unknown> | undefined {
  const modelKey = nonBlankString(planned.modelKey);
  // 全函数只有这一处返回 undefined：真的没选过。选过的身份下面一定写出，清单查不到也照写。
  if (!modelKey) {
    // 未选模型的分镜也有画幅。仅传显示比例，其余参数要等模型提供控件定义。
    const { metadata, params } = planned;
    if (!metadata || typeof metadata !== "object" || !("shotId" in metadata) || !params || typeof params !== "object") return undefined;
    const ratio = aspectRatioParameter(params as Record<string, unknown>, "display");
    return ratio ? { aspect_ratio: ratio } : undefined;
  }
  const vendor = nonBlankString(planned.vendor);
  const modelVendor = nonBlankString(planned.modelVendor);
  // The two spellings are aliases on the wire, not two independent routing choices.
  if (vendor && modelVendor && vendor !== modelVendor) throw new Error(`Contradictory model vendors: ${vendor} / ${modelVendor}`);
  const requestedVendor = vendor || modelVendor;
  const surface = plannedModelSurface({ modelKey, modelVendor: requestedVendor, modeId: planned.modeId, variantId: planned.variantId }, entryByKey);
  const entry = surface?.entry;
  const persistedVendor = requestedVendor || entry?.vendor;
  const identity: Record<string, unknown> = {
    modelKey,
    modelAlias: entry?.modelAlias || modelKey,
    ...(entry?.label && { modelLabel: entry.label }),
    ...(persistedVendor && { modelVendor: persistedVendor, vendor: persistedVendor }),
  };
  if (!surface) return identity;
  const { archetype, mode } = surface;

  // Persist only an explicit, valid variant (an invalid one is ignored). The
  // parameter surface, however, is always the surface of the variant this node
  // will actually run on — the one owner (`resolveArchetypeVariant`) answers
  // that for the canvas, the spend card and host dispatch alike. Before
  // 2026-09-26 an omitted variant kept the unspecialized (standard) surface
  // while the node ran on the default (fast) variant.
  const variantId = archetype ? canonicalArchetypeVariantId(archetype, planned.variantId) : "";

  // Chat and unprofiled models have no media archetype. Do not invent one.
  const meta: Record<string, unknown> = {
    ...identity,
    ...(archetype
      ? {
          archetype: {
            id: archetype.id,
            modeId: mode?.modeId ?? archetype.defaultModeId,
            ...(variantId ? { variantId } : {}),
          },
        }
      : {}),
  };
  if (!mode) return meta;

  const authored = planned.params && typeof planned.params === "object" && !Array.isArray(planned.params)
    ? (planned.params as Record<string, unknown>)
    : {};
  const { params, changes, written, ratioKey } = landedModeParams(mode.params, authored);
  Object.assign(meta, params);
  // 合法比例是明确选择；非法值回默认不能获得这个标记。
  if (ratioKey && ratioKey !== planned.derivedVideoAspectKey && written[ratioKey] !== undefined && !changes.some(change => change.key === ratioKey)) {
    meta[ASPECT_EXPLICIT_META_KEY] = true;
  }
  return meta;
}

/**
 * 计划里的一个节点 → 画布节点 `meta` 的**整份**（模型那一段 + 方案带来的结构化出处 + 身份标记）。
 * 参考卡身份（分镜方案的角色 / 场景 / 道具锚）→ `referenceSheet`，编号分配处据此跳过；首帧图身份同机制 → `storyboardKeyframe`。
 * static / dynamic 特征键名走 anchorBibleKeys 单一常量（防 GUI / headless 漂移），身份轴对照与交付显示都读它。
 * 方案的出处 / 镜头语言走 `metadata` 原样透传（计划字段不能只活在提示词里）；身份标记对自己的保留键说了算。
 */
export function plannedNodeMetaOf(
  node: PlannedNodeModelInput & Record<string, unknown>,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
): Record<string, unknown> | undefined {
  const planned = buildPlannedNodeMeta(node, entryByKey);
  const staticFeatures = nonBlankString(node.staticFeatures);
  const dynamicFeatures = nonBlankString(node.dynamicFeatures);
  const identityMarks = {
    ...(node.referenceSheet === true ? { referenceSheet: true } : {}),
    ...(node.storyboardKeyframe === true ? { storyboardKeyframe: true } : {}),
    ...(staticFeatures ? { [ANCHOR_META_KEYS.staticFeatures]: staticFeatures } : {}),
    ...(dynamicFeatures ? { [ANCHOR_META_KEYS.dynamicFeatures]: dynamicFeatures } : {}),
  };
  const provenance = node.metadata && typeof node.metadata === "object" && !Array.isArray(node.metadata)
    ? node.metadata as Record<string, unknown>
    : undefined;
  return provenance || Object.keys(identityMarks).length ? { ...planned, ...provenance, ...identityMarks } : planned;
}

/**
 * 切换模式时的参数规整（与 `buildPlannedNodeMeta` 共用唯一主人 `resolveModelParams`）：
 * 保留目标模式合法参数、夹紧越界数值、回退非法枚举、丢弃旧模式专属未知键；
 * 若入参使用语义键 `aspect_ratio` 且目标比例控件键名不同（如 `size` / `ratio`），在合法落位后保留语义键。
 */
export function reconcileModeSwitchParams(
  controls: readonly ModelParameterControl[],
  currentParams: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  if (!currentParams || Object.keys(currentParams).length === 0) return undefined;
  if (!controls.length) return { ...currentParams };
  const ratioControls = aspectRatioControlsOf(controls);
  const placement = placeAspectRatio({ ...currentParams }, ratioControls);
  const { params } = resolveModelParams({
    controls,
    intent: {},
    previousParams: placement.parameters,
    policy: { author: '发送复查', invalid: '钳+说明', durationRange: null },
  });
  const ratioKey = aspectRatioControlKey(ratioControls);
  if ('aspect_ratio' in currentParams && ratioKey && ratioKey !== 'aspect_ratio' && ratioKey in params) {
    const mapped = params[ratioKey];
    if (
      placement.outcome === 'placed' &&
      Object.is(mapped, placement.parameters[ratioKey]) &&
      typeof currentParams.aspect_ratio === 'string'
    ) {
      delete params[ratioKey];
      params.aspect_ratio = currentParams.aspect_ratio;
    }
  }
  return Object.keys(params).length > 0 ? params : undefined;
}
