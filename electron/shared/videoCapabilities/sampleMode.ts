// 样片两步流程（先出低清样片、满意再拿样片号出成片）的通用部分：由父档案推出样片档案、出高清方式、约价改写。
// 只认父档案的 `sampleMode` 声明，不写任何供应商名、型号名；具体哪个模型有样片模式，由它自己的档案声明。
import { isLocalTaskJobId } from "../contracts/localTaskJobId";
import type { ArchetypeMode, ArchetypeSampleSpec, ModelArchetype, ModelParameterControl } from "./types";

/** 出高清这一步的方式 id（不在 `modes` 里，方式菜单不列它）。 */
export const SAMPLE_FINAL_MODE_ID = "sample-final";

function narrowResolution(params: ModelParameterControl[], spec: ArchetypeSampleSpec, where: string): ModelParameterControl[] {
  return params.map((param) => {
    if (param.key !== "resolution") return param;
    const options = param.options.filter((option) => String(option.value) === spec.draftResolution);
    if (options.length !== 1) throw new Error(`${where}: resolution options lack the sample tier ${spec.draftResolution}`);
    return { ...param, options: options.map((option) => ({ ...option })), defaultValue: spec.draftResolution };
  });
}

/** 成片默认档。选择范围来自同一规格，重试优先使用当次实际发出的档位。 */
export function sampleFinalResolution(spec: ArchetypeSampleSpec): string {
  return spec.finalResolutions[0];
}

/** 样片任务号来自提交回执。地址、空值和本机作业号都不能代替供应商任务号。 */
export function validSampleTaskId(value: unknown): value is string {
  return typeof value === "string" && !!value && !/[\s/\\]/.test(value) && !/^(?:data|blob|file|nomi-local):/i.test(value) && !isLocalTaskJobId(value);
}
/** 项目内统一用 draft_task_id。兼读服务商回执形状，冲突或空值不能当成普通生成。 */
export function sampleSourceTaskId(extras?: Record<string, unknown> | null): string | null | undefined {
  const input = extras?.archetypeInput;
  const nested = input && typeof input === "object" ? input as Record<string, unknown> : undefined;
  const ids = [extras?.draft_task_id, extras?.draft_from_task_id, nested?.draft_task_id, nested?.draft_from_task_id]
    .filter((id) => id !== undefined && id !== null);
  if (!ids.length) return undefined;
  const id = ids[0];
  return validSampleTaskId(id) && ids.every((value) => value === id) ? id : null;
}

function finalMode(spec: ArchetypeSampleSpec): ArchetypeMode {
  return {
    id: SAMPLE_FINAL_MODE_ID,
    intent: "single",
    vendorTerm: "出高清",
    hint: "用样片号出成片，不重发提示词和参考",
    promptRequired: false,
    transportTaskKind: "text_to_video",
    slots: [],
    params: [
      { key: "draft_task_id", label: "样片任务号", type: "text", options: [] },
      { key: "resolution", label: "清晰度", type: "select", options: spec.finalResolutions.map((value) => ({ value, label: value })), defaultValue: sampleFinalResolution(spec) },
    ],
  };
}

/**
 * 由父档案推出样片档案：方式、参考槽、其它参数全跟父档案（同一份对象推出来，父改子跟）；
 * 只把清晰度收窄成样片档，再挂上样片规格和出高清方式。不许另抄一份完整档案（两份并行的真相）。
 */
export function deriveSampleArchetype(parent: ModelArchetype, input: {
  id: string;
  label: string;
  identifierPatterns: string[];
  /** 同一家里父模型的目录行，发样片按它约价。 */
  billedAs: { modelKey: string };
}): ModelArchetype {
  const spec = parent.sampleMode;
  if (!spec) throw new Error(`${parent.id} declares no sample spec (sampleMode)`);
  if (!spec.finalResolutions.length) throw new Error(`${parent.id}: sample spec has no final resolutions`);
  const { sampleMode: _parentOnly, legacyIds: _ownIds, ...shared } = parent;
  return {
    ...shared,
    id: input.id,
    label: input.label,
    identifierPatterns: input.identifierPatterns,
    modes: parent.modes.map((mode) => ({
      ...mode,
      params: narrowResolution(mode.params, spec, `${parent.id}/${mode.id}`),
      ...(mode.vendorParams
        ? { vendorParams: Object.fromEntries(Object.entries(mode.vendorParams).map(([vendor, params]) => [vendor, narrowResolution(params, spec, `${parent.id}/${mode.id}@${vendor}`)])) }
        : {}),
    })),
    sampleOf: { parentId: parent.id, spec, final: finalMode(spec), billedAs: { ...input.billedAs } },
  };
}

/** 档案里按 id 找方式：`modes` 之外，样片档案还认出高清方式。 */
export function findArchetypeMode<M extends ArchetypeMode>(archetype: { modes: readonly M[]; sampleOf?: { final: ArchetypeMode } }, modeId: string | null | undefined): M | undefined {
  if (!modeId) return undefined;
  const found = archetype.modes.find((mode) => mode.id === modeId);
  if (found) return found;
  return archetype.sampleOf && archetype.sampleOf.final.id === modeId ? (archetype.sampleOf.final as M) : undefined;
}

type BillableRequest = { kind: string; prompt?: string; extras?: Record<string, unknown> | null };

/**
 * 发样片按父行的样片档计费。无界面请求可能没填清晰度，不能让父行的普通默认档接管。
 * 出高清不走这里：约价用真实成片请求体，按各模型的计费规则处理。
 * 不是样片档案的请求原样返回 null（调用方照常约价）。
 */
export function sampleBillingRequest<T extends BillableRequest>(request: T, archetype: ModelArchetype | null | undefined): T | null {
  const sample = archetype?.sampleOf;
  const extras = request.extras;
  if (!sample || !extras) return null;
  const selection = extras.archetype && typeof extras.archetype === "object" ? (extras.archetype as Record<string, unknown>) : {};
  if (selection.id !== undefined && selection.id !== archetype.id) return null;
  if (selection.modeId === sample.final.id || extras.modeId === sample.final.id) return null;
  const input = extras.archetypeInput;
  const hasInput = input !== null && typeof input === "object";
  if (sampleSourceTaskId(extras) !== undefined) return null;
  const modeId = typeof selection.modeId === "string" && selection.modeId ? selection.modeId : extras.modeId;
  const resolution = sample.spec.draftResolution;
  return {
    ...request,
    extras: {
      ...extras,
      modelKey: sample.billedAs.modelKey,
      modelAlias: sample.billedAs.modelKey,
      resolution,
      // 目录价读顶层清晰度，报文模板优先读 archetypeInput，两处都要用样片档。
      ...(hasInput && !Array.isArray(input) && "resolution" in input ? { archetypeInput: { ...input, resolution } } : {}),
      archetype: { ...selection, id: sample.parentId, modeId },
    },
  };
}
