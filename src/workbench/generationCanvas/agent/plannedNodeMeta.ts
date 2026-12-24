// 把 agent 建议的 modelKey/modeId/params 校验+补全成可写入 node.meta 的对象。
//
// 关键约束（bug① spike）：agent 一旦写了 modelKey，useNodeModelAutoSelect 的 effect1（只在
// modelKey 空时跑）就不会再自动补 vendor/label/默认参数——所以这里必须**自铺全**：
// modelVendor / modelLabel / archetype.{id,modeId} / 该 mode 的默认参数，再用 agent 的合法参数覆盖。
import type { AgentModelEntry } from "./availableModels";
import { resolveModelParams } from "../../../../electron/shared/videoCapabilities/resolveModelParams";
import {
  canonicalArchetypeVariantId,
  resolveModelArchetype,
  type ArchetypeVariantPick,
  type ModelArchetype,
} from "../../../../electron/shared/modelArchetypes";
import type { ModelParameterControl } from "../../../../electron/shared/videoCapabilities/types";
import { pickImplicitVendorMatch } from "../../../config/modelIdentity";
import { aspectRatioControlKey, aspectRatioControlsOf, placeAspectRatio } from "../../../../electron/shared/aspectRatioValue";
import { ASPECT_EXPLICIT_META_KEY } from "../nodes/aspectExplicit";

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
  derivedVideoAspectKey?: string;
};

function nonBlankString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/** Resolve the curated archetype again at the write boundary so variant
 * parameter narrowing and the persisted `{ id, modeId, variantId }` namespace
 * use the same source as the canvas composer. */
function entryArchetype(entry: AgentModelEntry, variant: ArchetypeVariantPick): ModelArchetype | null {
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

export function buildPlannedNodeMeta(
  planned: PlannedNodeModelInput,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
): Record<string, unknown> | undefined {
  const modelKey = typeof planned.modelKey === "string" ? planned.modelKey.trim() : "";
  if (!modelKey) return undefined;
  // 身份唯一键是 (vendor, modelKey)——先按带 vendor 的键查，查不到才回落裸 key（旧计划/无 vendor 目录行）。
  // 只按裸 key 查会在两家供应商提供同名模型时拿到「索引里最后写入的那家」，
  // 与用户所选无关（2026-09-03 真实付费走查实测：选 APIMart 却发去 code-newcli-com）。
  const declaredVendor = nonBlankString(planned.vendor) || nonBlankString(planned.modelVendor);
  const entry = (declaredVendor ? entryByKey.get(`${declaredVendor}::${modelKey}`) : undefined)
    ?? entryByKey.get(modelKey);
  // 模型不在可用清单 → 不写模型 meta，回退原自动选（避开 effect3 供应商断开自愈覆盖）。
  if (!entry) return undefined;

  // A proposal may carry both the model key and an explicit vendor selected in
  // the approval card. Never combine a catalog entry from one vendor with a
  // caller-declared identity from another; that would make the visible choice
  // differ from the request that reaches the provider. The model list is the
  // authority, while a vendor-less entry may still accept an explicit vendor
  // for legacy/custom catalog rows.
  const vendor = nonBlankString(planned.vendor);
  const modelVendor = nonBlankString(planned.modelVendor);
  // The two spellings are aliases on the wire, not two independent routing
  // choices. Reject a contradictory direct renderer call just as the shared
  // capability schema does for the Host transport.
  if (vendor && modelVendor && vendor !== modelVendor) return undefined;
  const requestedVendor = vendor || modelVendor;
  if (requestedVendor && entry.vendor && requestedVendor !== entry.vendor) return undefined;
  const persistedVendor = requestedVendor || entry.vendor || "";

  // 存档只记显式、有效的那一档；参数面永远是这个节点真跑的那一档（入口按唯一 owner 落档）。
  const archetype = entryArchetype(entry, (every) => ({ variantId: canonicalArchetypeVariantId(every, planned.variantId), modelId: modelKey }));
  // Persist only an explicit, valid variant (an invalid one is ignored). The
  // parameter surface, however, is always the surface of the variant this node
  // will actually run on — the one owner (`resolveArchetypeVariant`) answers
  // that for the canvas, the spend card and host dispatch alike. Before
  // 2026-09-26 an omitted variant kept the unspecialized (standard) surface
  // while the node ran on the default (fast) variant.
  const variantId = archetype ? canonicalArchetypeVariantId(archetype, planned.variantId) : "";
  const effectiveArchetype = archetype;

  const wantModeId = typeof planned.modeId === "string" ? planned.modeId.trim() : "";
  // Normalize the renderer-facing and agent-facing mode shapes before the
  // common parameter pass. This keeps the write boundary independent of which
  // catalog projection supplied the entry.
  const archetypeMode =
    effectiveArchetype?.modes.find((candidate) => candidate.id === wantModeId) ??
    effectiveArchetype?.modes.find((candidate) => candidate.id === entry.defaultModeId);
  const entryMode =
    entry.modes.find((candidate) => candidate.modeId === wantModeId) ??
    entry.modes.find((candidate) => candidate.modeId === entry.defaultModeId) ??
    entry.modes[0];
  const mode = archetypeMode
    ? { modeId: archetypeMode.id, params: archetypeMode.params }
    : entryMode;

  const meta: Record<string, unknown> = {
    modelKey,
    modelLabel: entry.label,
    // Chat models are catalog-defined and intentionally have no media
    // archetype. Do not invent one: the explicit model identity itself is the
    // contract that keeps text generation from silently falling back.
    ...(effectiveArchetype
      ? {
          archetype: {
            id: effectiveArchetype.id,
            modeId: mode?.modeId ?? effectiveArchetype.defaultModeId,
            ...(variantId ? { variantId } : {}),
          },
        }
      : {}),
  };
  if (persistedVendor) {
    // Canvas generation nodes have historically exposed both keys to the
    // runner. They are aliases of one value, written together so the selected
    // provider survives reloads and evidence capture.
    meta.modelVendor = persistedVendor;
    meta.vendor = persistedVendor;
  }
  if (!mode) return meta;

  // 比例翻到真实控件键，规整政策统一交给共享主人。
  const ratioControls = aspectRatioControlsOf(mode.params);
  const rawParams = placeAspectRatio(
    planned.params && typeof planned.params === "object" && !Array.isArray(planned.params)
      ? (planned.params as Record<string, unknown>)
      : {},
    ratioControls,
  ).parameters;
  // 哪个控件是这个模式的比例控件按控件的选项判（与 placeAspectRatio 同一个判据），不按键名：
  // Agnes Video 2.5 的 `size` 是清晰度（720P / 1080P / 1K / 2K），比例在 `aspect_ratio`。
  const ratioKey = aspectRatioControlKey(ratioControls);
  const resolved = resolveModelParams({
    controls: mode.params, intent: {}, previousParams: rawParams,
    policy: { author: 'Agent', invalid: '静默丢换默认' },
  });
  Object.assign(meta, resolved.params);
  // 合法比例是明确选择；非法值回默认不能获得这个标记。
  if (ratioKey && ratioKey !== planned.derivedVideoAspectKey && rawParams[ratioKey] !== undefined && !resolved.changes.some(change => change.key === ratioKey)) {
    meta[ASPECT_EXPLICIT_META_KEY] = true;
  }
  return meta;
}

// 比例「明确选过」标记是节点状态，不是要批准 / 发出的参数。
const RESERVED_META_KEYS = new Set(["modelKey", "modelLabel", "archetype", "modelVendor", "vendor", ASPECT_EXPLICIT_META_KEY]);

/**
 * 把一个 planned node 的 modelKey/modeId/params 解析成「执行后会真正写入的值」——与
 * buildPlannedNodeMeta 同源（执行端也用它）。在**批准时**对计划这样解析一遍，就能让
 * 「你批准的」≡「实际执行的」，从根上消灭对账「执行与批准有出入」（参数被档案回退/模型被换/
 * 非法值被丢这一整类，每次换个字段冒出来）。
 *
 * - 模型合法：modelKey/modeId 对齐解析结果，params 替换成「mode 默认 + 合法覆盖」的最终值
 *   （如 agent 给 Hailuo duration:5 非法 → 这里就变成默认 6，与执行一致）。
 * - 模型不可用/未配：剥掉 modelKey/modeId/params（执行会回退自动选、不写模型 meta，二者一致）。
 */
export function resolvePlannedNodeArgs(
  node: Record<string, unknown>,
  entryByKey: ReadonlyMap<string, AgentModelEntry>,
): Record<string, unknown> {
  if (typeof node.modelKey !== "string" || !node.modelKey.trim()) return node;
  const meta = buildPlannedNodeMeta(node as PlannedNodeModelInput, entryByKey);
  if (!meta) {
    const {
      modelKey: _mk,
      modeId: _md,
      params: _p,
      vendor: _vendor,
      modelVendor: _modelVendor,
      variantId: _variantId,
      ...rest
    } = node;
    return rest;
  }
  const params: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!RESERVED_META_KEYS.has(key)) params[key] = value;
  }
  const archetype = meta.archetype as { modeId?: string } | undefined;
  return {
    ...node,
    modelKey: meta.modelKey,
    ...(archetype?.modeId ? { modeId: archetype.modeId } : {}),
    params,
  };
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
