// 交付1 · nomi_list_models 的「真话」派生（纯函数，输入 CatalogState → 输出逐模型清单，可零依赖单测）。
//
// 旧 listAvailableModels 只 filter(enabled) 就说「已接入且可用」——不验 key（kie 没配 key 也列为可用，
// 调用它白白浪费一趟往返报「API key missing: kie」）、不说这个模型带不带得动参考。这里补两件真话：
//   ① keyStatus：ok / missing / locked（复用 secrets.apiKeyDecryptStatus 的三态健康度，P1 不另写解密探测）；
//   ② references：按实际调用汇总参考种类。自接脚本只计真实模板可用的声明槽，映射沿用发送前的 bodyReferenceSupport。
// 已发布模型即使没 key 也照列并带状态；adapter staging/failed 新行则不进入生产清单。
import { originalTemplateSlots } from "./customCallContract";
import { desktopT } from "../desktopStrings";
import { type ApiKeyDecryptStatus, type KeyStatusProbe } from "./secrets";
import { bodyReferenceSupport, type BodyReferenceSupport, type ModelModeBody } from "./referenceReachability";
import { type CatalogState, type Mapping, type Model, type ProfileKind } from "./types";
import { customCallPlan } from "../shared/capabilityModeManifest";
import { acceptsMultipleDeclaredImages, SLOT_ACCEPTS } from "../shared/modelArchetypes/anchorPolicy";
import { modelHasPublishedExecution } from "../shared/modelPublication";
import type { ModelAvailability } from "../shared/modelAvailability";
import { createCatalogAvailability } from "./catalogModelAvailability";
import { SINGLE_SHOT_GENERATION_MODULE_ID } from "../shared/generationModuleId";
import type { ReferenceModelContext } from "../shared/modelArchetypes/referenceKeys";
import type { ParameterReferenceSelection } from "../shared/contracts/parameterReferenceContract";

/** 汇总这个模型各方式的参考承载力，并列明哪些任务能带参考。 */
export type ModelReferenceSupport = BodyReferenceSupport & {
  /** 携带参考的 taskKind 模式（如 image_to_video / image_edit）——供拒发建议/选型时点名"用哪个模式"。 */
  referenceModes: ProfileKind[];
};

export type ModelListingEntry = {
  vendor: string;
  vendorName: string;
  modelKey: string;
  /**
   * 生成写工具（nomi_operation_plan）要的 `{moduleId, providerId, modelId}` 三元组里的第一项。
   * 修复前它**不出现在任何读工具的输出里**，外部宿主只能猜（探针猜了 `image`，plan 通过、preview 立刻回
   * `Unknown module: image`）。`providerId` = 本行的 `vendor`、`modelId` = 本行的 `modelKey`，
   * 三项现在都从这一行读得到 —— 写工具接受的东西，读工具认得。
   */
  moduleId: string;
  kind: string;
  label: string;
  /** 这个模型此刻能不能真用：ok=key 在且解得开；missing=没配 key；locked=key 在但当前宿主身份解不开。 */
  keyStatus: ApiKeyDecryptStatus;
  /**
   * 这个模型**此刻能不能真用**——全 App 唯一那条判据（供应商启用 + 模型启用 + 发布资格 + 钥匙解得开）
   * 的结论，和 Nomi 自己界面里的下拉、首页横幅、设置页计数读的是同一个答案。
   */
  usable: boolean;
  /** 一句人话状态（诚实敞口，D4）：可用就报可用；不可用各报缺口 + 该干什么。 */
  statusReason: string;
  /** 这个模型带得动的参考类别与承载方式，未声明且没有模板支持时为空。 */
  references: ModelReferenceSupport;
};

/**
 * 一句人话状态（vendor 名插值，不 hardcode 任何 vendor）。
 *
 * 「可用」这两个字**只由可用性 owner 说了算**：钥匙好端端在那儿、模型却没走完认证（发布资格不成立）
 * 时，旧实现照样答「已接入且可用」——外部助手据此转述给用户，而 Nomi 自己的下拉里一个都选不到
 * （真实验收 P0-10）。所以先问 owner，钥匙三态只负责在「不可用」时说清是不是钥匙那一档。
 */
function statusReasonFor(vendorName: string, availability: ModelAvailability, locale: "en" | "zh-CN" = "zh-CN"): string {
  // 只翻译主人的结论，不另读钥匙再判一遍（D-1117-delete-verification）：旧版先看钥匙 ok 就答「可用」，
  // 声明缺字段的模型因此在这里被说成可用、在 Nomi 里却选不到。
  if (availability.usable) return desktopT("catalog.usable", {}, locale);
  switch (availability.reason) {
    case "model_unpublished":
      return desktopT("catalog.unpublished", { vendorName }, locale);
    case "capability_incomplete":
      return desktopT("catalog.missingFields", { vendorName, fields: (availability.missingFields || []).join(desktopT("common.listSeparator", {}, locale)) || desktopT("catalog.fields", {}, locale) }, locale);
    case "vendor_disabled":
    case "vendor_missing":
      return desktopT("catalog.vendorDisabled", { vendorName }, locale);
    case "model_disabled":
      return desktopT("catalog.modelDisabled", { vendorName }, locale);
    case "model_paused":
      return desktopT("catalog.modelPaused", {}, locale);
    case "connection_required":
      return desktopT("catalog.connectionRequired", { vendorName }, locale);
    case "credential_locked":
      return desktopT("catalog.keyLocked", { vendorName }, locale);
    case "credential_needs_resave":
      return desktopT("catalog.resaveKey", { vendorName }, locale);
    case "credential_missing":
    default:
      return desktopT("catalog.addKey", { vendorName }, locale);
  }
}

/**
 * 这个模型能用到的所有 mapping（精确绑定该 modelKey 的 + generic 无 modelKey 的通用模板）。
 * **单一真相源**：list_models 的参考承载力汇总与 runtime 的拒发建议（modelModeBodies）都用它，不各写一份（P1）。
 */
export function mappingsForModel(mappings: Mapping[], vendorKey: string, modelKey: string, modelAlias: string | null | undefined): Mapping[] {
  return mappings.filter(
    (m) =>
      m.vendorKey === vendorKey &&
      (m.modelKey === undefined || m.modelKey === "" || m.modelKey === modelKey || (modelAlias ? m.modelKey === modelAlias : false)),
  );
}

/** 这个模型**所有启用模式**的 (taskKind, create body)——供 L3 拒发建议判"哪个模式带得动携带的参考"（交付4）。 */
export function modelModeBodies(
  mappings: Mapping[],
  vendorKey: string,
  modelKey: string,
  modelAlias: string | null | undefined,
  modelMeta?: unknown,
): ModelModeBody[] {
  return mappingsForModel(mappings, vendorKey, modelKey, modelAlias)
    .filter((m) => m.enabled)
    .map((m) => ({
      taskKind: m.taskKind,
      body: m.create?.body,
      selection: { vendorKey, modelKey, modelAlias, modelMeta, taskKind: m.taskKind } satisfies ReferenceModelContext,
    }));
}

/**
 * 一个连接的模型身份（headless 第一闸、运行时第三闸与清单承载力同一份口径）：vendor 用这次实际走的那家，别名和 meta 取连接自己的。
 * 给了 taskKind 时类型上就带着它——第一闸（applyHeadlessParamDefaults）按模式取档案默认值，必须有。
 */
export function modelReferenceSelection(
  vendorKey: string,
  model: { modelKey: string; modelAlias?: string | null; meta?: unknown },
  taskKind: string,
  modeId?: string,
): ParameterReferenceSelection & { readonly taskKind: string };
export function modelReferenceSelection(
  vendorKey: string,
  model: { modelKey: string; modelAlias?: string | null; meta?: unknown },
  taskKind?: string,
  modeId?: string,
): ParameterReferenceSelection;
export function modelReferenceSelection(
  vendorKey: string,
  model: { modelKey: string; modelAlias?: string | null; meta?: unknown },
  taskKind?: string,
  modeId?: string,
): ParameterReferenceSelection {
  return {
    vendorKey,
    modelKey: model.modelKey,
    modelAlias: model.modelAlias,
    modelMeta: model.meta,
    ...(modeId ? { modeId } : {}),
    ...(taskKind !== undefined ? { taskKind } : {}),
  };
}

// 没有记录代表没有原样模板限制。空数组表示无参考输入，null 表示缺必需槽，整个方式不可用。
type TemplateLimits = Map<string, NonNullable<ReturnType<typeof originalTemplateSlots>> | null>;

function referenceSupportForModel(modelMappings: Mapping[], model: Model, limits: TemplateLimits): ModelReferenceSupport {
  const context = modelReferenceSelection(model.vendorKey, model);
  const out: ModelReferenceSupport = { image: false, video: false, audio: false, multiImage: false, referenceModes: [] };
  const modes = new Set<ProfileKind>();
  const plan = customCallPlan(model);
  const declared = plan?.manifest?.declared ?? [];
  for (const mode of declared) {
    const call = plan?.modes.get(mode.id);
    if (!call) continue;
    const allowed = originalTemplateSlots(call.script);
    if (allowed && mode.slots.some((slot) => slot.min > 0 && !allowed.includes(slot.kind))) {
      limits.set(mode.id, null);
      continue;
    }
    if (allowed) limits.set(mode.id, allowed);
    const slots = allowed ? mode.slots.filter((slot) => allowed.includes(slot.kind)) : mode.slots;
    if (!slots.length) continue;
    for (const slot of slots) out[SLOT_ACCEPTS[slot.kind][0]!] = true;
    out.multiImage ||= acceptsMultipleDeclaredImages(slots);
    modes.add(call.taskKind);
  }
  for (const mapping of modelMappings) {
    if (!mapping.enabled) continue;
    const matching = declared.filter((mode) => plan?.manifest?.modes[mode.id] === mapping.taskKind && (!mapping.modeId || mode.id === mapping.modeId));
    if (matching.length && matching.every((mode) => plan?.modes.has(mode.id))) continue;
    const support = bodyReferenceSupport(mapping.create?.body, { ...context, taskKind: mapping.taskKind });
    out.image ||= support.image;
    out.video ||= support.video;
    out.audio ||= support.audio;
    out.multiImage ||= support.multiImage;
    if (support.image || support.video || support.audio) modes.add(mapping.taskKind);
  }
  // 稳定排序（输出确定性，便于快照/断言）。
  out.referenceModes = [...modes].sort();
  return out;
}

/**
 * 逐模型生产清单（enabled 且 adapter 已发布；legacy 无 adapter metadata 的存量行保持兼容）。
 * 纯函数：输入完整 CatalogState，不读盘不解密以外的副作用（解密由 secrets 注入的 safeStorage 完成）。
 *
 * **解密探测按 vendorKey 记忆化（本次调用内）**：keyStatus 只取决于 vendorKey（同 vendor 的所有模型共享同一条
 * key 记录与 authType），旧实现却**逐模型**调 apiKeyDecryptStatus——单 vendor N 个模型就是 N 次 safeStorage
 * 钥匙串 IPC，且 locked vendor 每个模型都吐一行重复解密失败日志（N 行一模一样）。改为每 vendor 探一次
 * 存进小 Map，同 vendor 后续模型直接命中，钥匙串往返与错误日志都降到「每 vendor 一次」。
 *
 * @param deps.keyStatusProbe 解密探测缝（house DI，默认真 apiKeyDecryptStatus）；测试注入 spy 断言「每 vendor 只探一次」。
 */
type ListingDeps = { keyStatusProbe?: KeyStatusProbe; locale?: "en" | "zh-CN" };
type ListingProjector<T> = (row: ModelListingEntry, model: Model, limits: TemplateLimits) => T;

/** 目录和助手共用一次方式判定。原始模型和模板限制仅供主进程投影。 */
export function deriveModelListing(state: CatalogState, deps?: ListingDeps): ModelListingEntry[];
export function deriveModelListing<T>(state: CatalogState, deps: ListingDeps, project: ListingProjector<T>): T[];
export function deriveModelListing<T>(
  state: CatalogState,
  deps: ListingDeps = {},
  project?: ListingProjector<T>,
): (T | ModelListingEntry)[] {
  const vendorByKey = new Map(state.vendors.map((v) => [v.key, v] as const));
  // 钥匙的 per-vendor 记忆化住在可用性派生器里（同一份 memo 同时答「能不能用」和「钥匙什么态」）。
  // 这里再建第二份 Map 就是第二次 safeStorage 往返 + 第二行重复的解密失败日志。
  const availability = createCatalogAvailability(state, deps.keyStatusProbe);
  return state.models
    .filter((model) => modelHasPublishedExecution(model, { mappings: state.mappings }))
    .map((model) => {
      const vendor = vendorByKey.get(model.vendorKey);
      const vendorName = vendor?.name || model.vendorKey;
      const modelAvailability = availability.of(model);
      const keyStatus = availability.credentialStatusFor(model.vendorKey);
      const modelMappings = mappingsForModel(state.mappings, model.vendorKey, model.modelKey, model.modelAlias);
      const limits: TemplateLimits = new Map();
      const row: ModelListingEntry = {
        vendor: model.vendorKey,
        vendorName,
        modelKey: model.modelKey,
        moduleId: SINGLE_SHOT_GENERATION_MODULE_ID,
        kind: model.kind,
        label: model.labelZh || model.modelKey,
        keyStatus,
        usable: modelAvailability.usable,
        statusReason: statusReasonFor(vendorName, modelAvailability, deps.locale),
        references: referenceSupportForModel(modelMappings, model, limits),
      };
      return project ? project(row, model, limits) : row;
    });
}
