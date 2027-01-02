import type { AdmissionRejectionCode } from "../shared/observability/errorTaxonomy";
import crypto from "node:crypto";

import type { ResolvedModule } from "./moduleRegistry";
import type { ParameterField } from "./moduleManifest";
import { generationPlanningHintType } from "./generationPlanningParameters";
import { admitParamValue, isFiniteNumber, SECONDS_KEYS } from "../shared/videoCapabilities/paramValue";
import { ASPECT_RATIO_SEMANTIC_KEY, shapeControlKey } from "../shared/aspectRatioValue";
import { draftFieldForMisplacedParameter } from "../shared/agentCapabilities/draftFieldAliases";
import { hasMentions, numberPromptReferences, projectPromptForSend } from "../shared/storyboard/promptMentions";
import { closestKey as nearestKeyOf } from "../shared/agentLane/toolInputIssues";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { generationProblemFrom, type GenerationProblem, type GenerationProblemInput } from "../shared/generationProblem";

const EXECUTION_CONTRACT_SCHEMA_VERSION = 1 as const;

export type PlanAssetReference = {
  assetId: string;
  contentHash: string;
  version: number;
  kind?: "image" | "video" | "audio";
  role?: "character" | "first_frame" | "last_frame" | "reference" | "audio";
};

export type PlanCandidate = {
  candidateId: string;
  revision: number;
  moduleId: string;
  providerId: string;
  modelId: string;
  variantId?: string;
  /** Stable source-archetype mode id (for example `firstlast` or `omni`).
   * The transport `mode` remains the catalog task kind; keeping both prevents
   * several modes that share one task kind from being silently conflated. */
  modeId?: string;
  mode: string;
  prompt: string;
  parameters: Record<string, unknown>;
  references: PlanAssetReference[];
  /** Draft provenance only. A frame change can replace this default, never an authored option. */
  derivedVideoAspectKey?: string | null;
  /** Draft provenance only: the host picked this model for a new install that named none. Naming one clears it. */
  modelAuto?: true | null;
  sealedContractHash?: string;
};

/**
 * 参数值层被拒的**机器可读那一面**（人话那一面是 `Error.message`）。
 *
 * 为什么要它：这条错误的第一读者是模型，不是人。MCP 2026-07-28 把「input validation errors
 * (e.g., date in wrong format, value out of range)」归进 tool execution errors，并要求客户端
 * *"provide tool execution errors to language models to enable self-correction"*——
 * 能自纠的前提是错误里说得出**合法键**与**合法取值**。旧实现两样都没有：未知键直接丢，
 * 值不合法只回一句「不符合当前模型的声明」。
 */

export type ParameterRejection = {
  code: AdmissionRejectionCode;
  /** `parameters.<key>` 或 `variantId`——模型下一次该改哪一处。 */
  path: string;
  /** 这个模型此刻接受的全部参数键（字典序，稳定）。 */
  allowedKeys?: string[];
  /** 与写错那个键最接近的合法键；没有足够接近的就不给（不许猜一个凑数）。 */
  closestKey?: string;
  expectedType?: ParameterField["type"];
  allowedValues?: Array<string | number | boolean>;
  min?: number;
  max?: number;
  /** 该模型声明过的变体 id；空数组 = 这个模型没有变体，不是「随便填」。 */
  allowedVariantIds?: string[];
  /** 写错位置的字段：这个键其实是起草（draft）的顶层字段，该放到那个字段（`draftFieldAliases.ts`）。 */
  useField?: string;
};

export type ExecutionContractV1 = {
  schemaVersion: typeof EXECUTION_CONTRACT_SCHEMA_VERSION;
  candidateId: string;
  candidateRevision: number;
  moduleId: string;
  moduleVersion: string;
  providerId: string;
  modelId: string;
  variantId?: string;
  modeId?: string;
  mode: string;
  prompt: string;
  parameters: Record<string, unknown>;
  references: PlanAssetReference[];
  contractHash: string;
  warnings: string[];
};

/**
 * 把拒绝摊平成**语言中立、机器可读**的一层（键名、取值、范围——没有一个字是散文）。
 *
 * 为什么必须摊平：工具错误的渲染层 `buildToolErrorOutcome` 读的是 `error.details`，
 * 它是那条通路上唯一会被原样送到模型眼前的结构化字段。2026-09-22 验收查到
 * `rejection` 全仓零消费者——机器可读那一半从未离开进程，到模型那儿的只有一句中文散文。
 * 人话（zh/en 两版）由错误码表出，事实由这里出，两者分工不混。
 */
function rejectionDetails(rejection: ParameterRejection): Record<string, string | number> {
  return {
    at: rejection.path,
    ...(rejection.allowedKeys?.length ? { allowedKeys: rejection.allowedKeys.join(",") } : {}),
    ...(rejection.closestKey ? { closestKey: rejection.closestKey } : {}),
    ...(rejection.expectedType ? { expectedType: rejection.expectedType } : {}),
    ...(rejection.allowedValues?.length ? { allowedValues: rejection.allowedValues.map(String).join(",") } : {}),
    ...(rejection.min !== undefined ? { min: rejection.min } : {}),
    ...(rejection.max !== undefined ? { max: rejection.max } : {}),
    ...(rejection.allowedVariantIds ? { allowedVariantIds: rejection.allowedVariantIds.join(",") || "(none)" } : {}),
    ...(rejection.useField ? { useField: rejection.useField } : {}),
  };
}

export class ContractCompilationError extends Error {
  /**
   * 带 rejection 时就是那条具体的码（`unknown_parameter` 等），否则是笼统的 `contract_invalid`。
   * 具体码才让模型知道该改什么；`buildToolErrorOutcome` 按它查 zh/en 文案与恢复动作。
   */
  readonly code: AdmissionRejectionCode | "contract_invalid";
  /** Present whenever the rejection is about a value the caller sent (see `ParameterRejection`). */
  readonly rejection?: ParameterRejection;
  /** 语言中立的事实，由传输层原样送到模型眼前。 */
  readonly details?: Record<string, string | number>;
  /**
   * 闭合原因（`generationProblem.ts`）：比例 / 时长 / 参考超量这些有专门码的拒收在抛出时就定。
   * 不给时传输层按 `parameter_not_allowed` + `rejection.path` 补上——起草期的拒收没有一条不带原因出去。
   */
  readonly problem?: GenerationProblem;

  constructor(message: string, rejection?: ParameterRejection, problem?: GenerationProblemInput) {
    super(message);
    this.name = "ContractCompilationError";
    this.code = rejection?.code ?? "contract_invalid";
    if (rejection) {
      this.rejection = rejection;
      this.details = rejectionDetails(rejection);
    }
    if (problem) this.problem = generationProblemFrom(problem);
  }
}

class NewDraftRequiredError extends Error {
  readonly code = "new_draft_required" as const;

  constructor() {
    super("new_draft_required: the sealed generation must remain unchanged; edit a new draft");
    this.name = "NewDraftRequiredError";
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new ContractCompilationError("Contract values must contain finite numbers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(",")}}`;
  }
  throw new ContractCompilationError("Contract values must be JSON serializable");
}

function hashContract(value: Omit<ExecutionContractV1, "contractHash" | "warnings">): string {
  return crypto.createHash("sha256").update(stableJson(value)).digest("hex");
}

function parameterMatches(type: string, value: unknown): boolean {
  switch (type) {
    case "string":
    case "enum": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    case "boolean": return typeof value === "boolean";
    case "object": return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    case "array": return Array.isArray(value);
    // 线缆模板证明得了「这个键发得出去」，证明不了取值域——形状由供应商裁决，我们不替它编。
    case "any": return true;
    default: return false;
  }
}

// 「你是不是想写这个」的近似键：唯一 owner 在 `shared/agentLane/toolInputIssues.ts`（2026-11-07 起入参失败三个来源共用一把尺子）。
// 原来这里的「编辑距离 ≤ 键长 1/3」原样搬过去了，那边多认两种：只差大小写 / 下划线、前后缀。

const displayValue = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));

const NO_EXTRA_OPTIONS_LABEL = "(none — this model takes no extra options)";

/** 数值字段可另声明一个自动档。旧下拉列表仍然只按 enum 判。 */
export function matchesNumericAuto(field: ParameterField | undefined, value: unknown): boolean {
  return field?.autoValue !== undefined && (field.type === "integer" || field.type === "number") && Object.is(value, field.autoValue);
}

function formatParameterFieldSpec(field: ParameterField): string {
  if (matchesNumericAuto(field, field.autoValue)) {
    const { autoValue, ...numeric } = field;
    return `${formatParameterFieldSpec(numeric)}|${JSON.stringify(autoValue)}`;
  }
  if (field.enum && field.enum.length > 0) {
    return field.enum.map((value) => (typeof value === "string" ? JSON.stringify(value) : String(value))).join("|");
  }
  if (field.type === "integer" || field.type === "number") {
    if (field.min !== undefined && field.max !== undefined) return `${field.type}(${field.min}..${field.max})`;
    if (field.min !== undefined) return `${field.type}(>=${field.min})`;
    if (field.max !== undefined) return `${field.type}(<=${field.max})`;
  }
  return field.type;
}

/** Deterministic single-source summary of extra `options` accepted by a resolved model+mode. */
export function formatAllowedModelOptions(parameterSchema: Readonly<Record<string, ParameterField>>): string {
  const entries = Object.entries(parameterSchema);
  const ratioKey = shapeControlKey(entries.map(([key, field]) => ({
    key,
    options: (field.enum ?? []).map((value) => ({ value })),
    defaultValue: field.default,
  })));
  const formatted = entries
    .filter(([key, field]) => {
      if (SECONDS_KEYS.some((name) => name === key) || key === "durationSec") return false;
      if (generationPlanningHintType(key)) return false;
      if (key === ratioKey) return false;
      if (!field.enum?.length && (key === ASPECT_RATIO_SEMANTIC_KEY || key === "aspect_ratio")) return false;
      return true;
    })
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, field]) => `${key}: ${formatParameterFieldSpec(field)}`);
  return formatted.length > 0 ? formatted.join(", ") : NO_EXTRA_OPTIONS_LABEL;
}


/**
 * 参数值层的**唯一**准入边界（两个模型面、三个调用点共用这一处）。
 *
 * 旧实现对未知键只做 `droppedFields.push(...)` 然后继续——而 `droppedFields` 全仓没有生产读者，
 * 于是「模型点名的参数」和「真正发给供应商的参数」可以不一样，**没有任何地方会红**：
 * 外部宿主猜错一个键名，计划照样成功，用户拿到的是按默认值跑出来的片子。
 * 现在五种填错方式一律当场拒，并在 `ParameterRejection` 里带上模型下一次写对所需的全部事实。
 */
function compileParameters(candidate: PlanCandidate, module: ResolvedModule, allowedVariantIds?: readonly string[]): { parameters: Record<string, unknown>; warnings: string[] } {
  const parameters: Record<string, unknown> = {};
  const warnings: string[] = [];
  const allowedKeys = Object.keys(module.parameterSchema).sort();
  const model = `${module.providerId}/${module.modelId}`;
  const allowedOptionsSuffix = () => ` Allowed options: ${formatAllowedModelOptions(module.parameterSchema)}.`;
  // 写成 null / undefined 的键：大模型惯用 null 表示「不设」（2026-10-18 真走查：deepseek-v4-pro 写了 `seed: null`，
  // 起草放行、点「生成」才在这里被 `typeof null === "object"` 拒掉）。**只放宽空值这一件事**：
  // 空值 = 没填，不进合同、留一条 warning 供追查；必填参数写空 = 缺必填（下面那一趟点名）。
  // 声明过的参数先过值门（paramValue.ts）：`"10"` 与 10 对要数字的字段是同一个值、按声明的类型进合同；
  // `"05"`、`"5s"`、`"false"` 冒充布尔照旧按类型拒（门不认它们，不当 0、不当默认）。
  const unsetKeys = new Set<string>();
  for (const [key, value] of Object.entries(candidate.parameters)) {
    const field = module.parameterSchema[key];
    // 键认不认识都一样：空值不带任何意图，丢掉不会让谁的话被吞（拼错键名 + 真值才是要拦的，下面照拒）。
    if (value === null || value === undefined) {
      unsetKeys.add(key);
      warnings.push(`${model} 的参数 ${key} 为空，按不设处理`);
      continue;
    }
    // 选型意图键：Nomi 的推荐器读它，供应商请求里没有它。不进合同，也不算「填错」——
    // 但**类型照判**：垃圾值无声吞掉与静默丢弃是同一个毛病。
    const hintType = generationPlanningHintType(key);
    if (!field && hintType) {
      if (!parameterMatches(hintType, value)) {
        throw new ContractCompilationError(
          `参数 parameters.${key} 是 Nomi 的选型意图键，类型必须是 ${hintType}，收到的是 ${typeof value}。`,
          { code: "parameter_type_mismatch", path: `parameters.${key}`, expectedType: hintType, allowedKeys },
        );
      }
      continue;
    }
    if (!field && allowedKeys.length === 0) {
      // 这个模型在目录里**一个参数都没声明**。那不等于「这个键是错的」，只等于「我们不知道」——
      // 证不出错就不许拒（R17：能判的判，判不了的明说）。但也绝不能像旧实现那样悄悄丢掉：
      // 调用方点名的值原样留在合同里，并在 warnings 里说清它没被校验过。
      parameters[key] = value;
      warnings.push(`${model} 没有声明参数表，参数 ${key} 原样带过、未经校验`);
      continue;
    }
    if (!field) {
      const nearestKey = nearestKeyOf(key, allowedKeys);
      // 键认得出是起草的顶层字段（variant → variantId……），而这个模型的参数表里本来没有它：直说它的家在哪，
      // variantId 还把这个模型真实的变体词列出来。
      const useField = draftFieldForMisplacedParameter(key);
      const variants = useField === "variantId" && allowedVariantIds ? [...allowedVariantIds] : undefined;
      throw new ContractCompilationError(
        `${model} 不接受参数 ${key}。`
        + (useField
          ? `${key} 不是这个模型的参数，是起草（draft）的顶层字段：请放到 draft 的 ${useField} 字段，不要放进 parameters。`
            + (variants ? `该模型的变体：${variants.length ? variants.join("、") : "（这个模型没有变体，不用传 variantId）"}。` : "")
          : "")
        + (!useField && nearestKey ? `最接近的合法键是 ${nearestKey}。` : "")
        + `该模型此刻接受的参数键：${allowedKeys.length ? allowedKeys.join("、") : "（无）"}。`
        + allowedOptionsSuffix(),
        { code: "unknown_parameter", path: `parameters.${key}`, allowedKeys, ...(nearestKey && !useField ? { closestKey: nearestKey } : {}), ...(useField ? { useField } : {}), ...(variants ? { allowedVariantIds: variants } : {}) },
      );
    }
    // 值门：字段的类型（数字 / 数字串枚举）就是声明；枚举字段按它的取值当下拉的档位看。
    const admitted = admitParamValue({ type: field.type === "enum" ? "select" : field.type, options: field.enum?.map((option) => ({ value: option })) }, value);
    const declaredNumber = field.type === "enum" && isFiniteNumber(admitted) && field.enum?.includes(admitted);
    const isAuto = matchesNumericAuto(field, admitted);
    if (!isAuto && !declaredNumber && !parameterMatches(field.type, admitted)) {
      throw new ContractCompilationError(
        `参数 parameters.${key} 的类型不对：${model} 要 ${field.type}，收到的是 ${typeof value}。${allowedOptionsSuffix()}`,
        { code: "parameter_type_mismatch", path: `parameters.${key}`, expectedType: field.type, allowedKeys },
      );
    }
    if (field.enum && !field.enum.some((option) => Object.is(option, admitted))) {
      throw new ContractCompilationError(
        `参数 parameters.${key} 的取值 ${displayValue(value)} 不在 ${model} 的合法取值里。`
        + `合法取值：${field.enum.map(displayValue).join("、")}。${allowedOptionsSuffix()}`,
        { code: "parameter_not_in_enum", path: `parameters.${key}`, allowedValues: [...field.enum], allowedKeys },
      );
    }
    if (isFiniteNumber(admitted) && !isAuto
      && ((field.min !== undefined && admitted < field.min) || (field.max !== undefined && admitted > field.max))) {
      throw new ContractCompilationError(
        `参数 parameters.${key} 的取值 ${admitted} 超出 ${model} 声明的范围`
        + `（${field.min ?? "不限"} ～ ${field.max ?? "不限"}）。${allowedOptionsSuffix()}`,
        {
          code: "parameter_out_of_range",
          path: `parameters.${key}`,
          ...(field.min !== undefined ? { min: field.min } : {}),
          ...(field.max !== undefined ? { max: field.max } : {}),
          allowedKeys,
        },
      );
    }
    parameters[key] = admitted;
  }
  for (const [key, field] of Object.entries(module.parameterSchema)) {
    if (field.required && !(key in parameters)) {
      throw new ContractCompilationError(
        `缺少必填参数 parameters.${key}（${model}）${unsetKeys.has(key) ? "：你写的是空值（null），必填参数不能留空" : ""}。该模型接受的参数键：${allowedKeys.join("、")}。`,
        { code: "missing_required_parameter", path: `parameters.${key}`, allowedKeys },
      );
    }
  }
  return { parameters, warnings };
}

export type ExecutionContractCompileOptions = {
  /** Optional source-backed parameter projection (for example a selected video variant). */
  parameterSchema?: Record<string, ParameterField>;
  /**
   * 候选的每一条参考在**本项目素材库里的源 URL**，与 `candidate.references` 同序。
   *
   * 它只为一件事存在：prompt 里的 `@[asset:<url>]` 内联标记要在发出去之前投影成 `@image1/@video1`。
   * 手动画布那条路一直这么做（`catalogTaskActions.ts` 调 `projectPromptForSend`），Run 路径从来没做，
   * 于是 @ 过参考图的镜头交给 Agent／外部 MCP 重拍时，供应商收到的是一串
   * `@[asset:nomi-local%3A%2F%2F…png]` —— 花了钱拿回错东西。
   *
   * 缺省 = 候选没有内联标记时什么都不做（绝大多数镜头，逐字节不变）。带标记却没给这份映射时**报错**，
   * 不是「投影不了就原样发」——原样发正是那个 bug。
   */
  referenceSourceUrls?: readonly (string | undefined)[];
  /**
   * 该模型声明过的变体 id。给了就**逐个核**——不给等于「这条路还拿不到变体清单」，
   * 而不是「随便填都行」；拿得到清单的调用点必须传，见 `mcpGenerationTools` 的 preview/gate_request。
   */
  allowedVariantIds?: readonly string[];
};

/**
 * **参数值层准入的那一趟**（身份 → 变体 → 参数），从编译里单拎出来。
 *
 * 为什么要它：`nomi_operation_plan` 要在**模型点名那一刻**就拒掉填错的参数，此前它的做法是
 * 整份合同编译一遍再把结果丢掉。那一趟里还有提示词投影——而 plan 那条路拿不到
 * `referenceSourceUrls`，于是任何一份 prompt 里带 `@[asset:…]` 的草稿只要改一次参数就被
 * 「投影不出 @image1」打回（两件事被同一个函数绑在一起，一件事的前置缺了就拦下另一件事）。
 *
 * 判据一个字没变：`compileExecutionContract` 现在也走这里，两条路用的是同一趟检查，
 * 不是第二份实现。plan 只做准入，preview/gate_request 才做投影与封装。
 */
export function admitPlanCandidate(
  candidate: PlanCandidate,
  registry: { resolve(input: { moduleId: string; providerId: string; modelId: string; mode: string }): ResolvedModule },
  options: ExecutionContractCompileOptions = {},
): { module: ResolvedModule; parameters: Record<string, unknown>; warnings: string[] } {
  if (!Number.isInteger(candidate.revision) || candidate.revision < 1) throw new ContractCompilationError("Candidate revision must be a positive integer");
  if (!candidate.prompt.trim()) throw new ContractCompilationError("Prompt is required");
  return admitDraftSettings(candidate, registry, options);
}

/** Empty, hand-added storyboard rows can be configured before the prompt is written. */
export function admitDraftSettings(
  candidate: PlanCandidate, registry: Parameters<typeof admitPlanCandidate>[1], options: ExecutionContractCompileOptions,
) {
  if (candidate.variantId !== undefined && !candidate.variantId.trim()) throw new ContractCompilationError("Variant id must not be empty");
  if (candidate.variantId !== undefined && options.allowedVariantIds !== undefined
    && !options.allowedVariantIds.includes(candidate.variantId.trim())) {
    const allowedVariantIds = [...options.allowedVariantIds];
    throw new ContractCompilationError(
      `变体 ${candidate.variantId.trim()} 不属于 ${candidate.providerId}/${candidate.modelId}。`
      + `该模型的变体：${allowedVariantIds.length ? allowedVariantIds.join("、") : "（这个模型没有变体，请不要传 variantId）"}。`,
      { code: "unknown_variant", path: "variantId", allowedVariantIds },
    );
  }
  if (candidate.modeId !== undefined && !candidate.modeId.trim()) throw new ContractCompilationError("Mode id must not be empty");
  if (candidate.sealedContractHash) throw new NewDraftRequiredError();
  const module = registry.resolve({ moduleId: candidate.moduleId, providerId: candidate.providerId, modelId: candidate.modelId, mode: candidate.mode });
  const referenceMax = module.assetInputSchema.references?.max;
  const referenceCount = new Set(candidate.references.map(spendReferenceKey)).size;
  if (referenceMax !== undefined && referenceCount > referenceMax) {
    throw new ContractCompilationError(
      `${candidate.providerId}/${candidate.modelId} takes at most ${referenceMax} reference${referenceMax === 1 ? "" : "s"} in this mode; `
      + `got ${referenceCount}. Keep the ones that matter most, or ask the user which to drop.`,
      { code: "parameter_out_of_range", path: "references", max: referenceMax },
      { code: "reference_over_capacity", field: "references", max: referenceMax, model: `${candidate.providerId}/${candidate.modelId}`, value: referenceCount },
    );
  }
  const effectiveModule = options.parameterSchema ? { ...module, parameterSchema: options.parameterSchema } : module;
  return { module, ...compileParameters(candidate, effectiveModule, options.allowedVariantIds) };
}

/**
 * 发给供应商之前的最终 prompt。投影规则与编号规则都住在共享层
 * （`electron/shared/storyboard/promptMentions.ts`），两条生成路径吃的是同一份。
 */
function projectContractPrompt(candidate: PlanCandidate, sourceUrls: readonly (string | undefined)[] | undefined): string {
  if (!hasMentions(candidate.prompt)) return candidate.prompt;
  if (!sourceUrls) {
    throw new ContractCompilationError(
      "提示词里有 @ 内联引用，但这条路没有提供参考素材的源地址，投影不出 @image1 —— 原样发出去等于把内部标记塞给供应商",
    );
  }
  const ordered = candidate.references.map((reference, index) => ({
    key: spendReferenceKey(reference), url: sourceUrls[index], kind: reference.kind,
  }));
  const missing = ordered.findIndex((entry) => typeof entry.url !== "string" || !entry.url);
  if (missing >= 0) {
    throw new ContractCompilationError(`参考素材 ${candidate.references[missing].assetId} 解析不出源地址，提示词里的 @ 引用无法投影`);
  }
  const byKey = new Map<string, { url: string; kind?: "image" | "video" | "audio" }>();
  for (const entry of ordered) if (!byKey.has(entry.key)) byKey.set(entry.key, { url: entry.url!, kind: entry.kind });
  const numbered = numberPromptReferences([...byKey.values()]);
  const numberByKey = new Map([...byKey.keys()].map((key, index) => [key, numbered[index]!]));
  const projected = projectPromptForSend(candidate.prompt, ordered.map(entry => ({
    ...numberByKey.get(entry.key)!, url: entry.url!,
  })));
  if (!projected.trim()) throw new ContractCompilationError("Prompt is required");
  return projected;
}

/**
 * 画布那台（引擎 A）已经拼好的请求，原样冻成一份合同（发动机收敛第一刀，单镜 Run 的「交」那一步）。
 *
 * 不走模块注册表的参数白名单：这份请求就是画布今天发给供应商的那一份，参数怎么进报文由引擎 A 的出口
 * （`catalog/taskParams.ts`）决定，这里再过一遍白名单只会把两台发动机的差异搬进合同。哈希与
 * `compileExecutionContract` 是同一个函数，冻住之后改一个字节都对不上授权。
 */
export function freezeCanvasExecutionContract(candidate: PlanCandidate): ExecutionContractV1 {
  const semantic = {
    schemaVersion: EXECUTION_CONTRACT_SCHEMA_VERSION,
    candidateId: candidate.candidateId,
    candidateRevision: candidate.revision,
    moduleId: candidate.moduleId,
    moduleVersion: "1.0.0",
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    mode: candidate.mode,
    prompt: candidate.prompt,
    parameters: structuredClone(candidate.parameters),
    references: [],
  } satisfies Omit<ExecutionContractV1, "contractHash" | "warnings">;
  return { ...semantic, contractHash: hashContract(semantic), warnings: [] };
}

export function compileExecutionContract(
  candidate: PlanCandidate,
  registry: { resolve(input: { moduleId: string; providerId: string; modelId: string; mode: string }): ResolvedModule },
  options: ExecutionContractCompileOptions = {},
): ExecutionContractV1 {
  const { module, parameters, warnings } = admitPlanCandidate(candidate, registry, options);
  const prompt = projectContractPrompt(candidate, options.referenceSourceUrls);
  const references = new Map<string, PlanAssetReference>();
  for (const reference of candidate.references) {
    const key = spendReferenceKey(reference);
    if (!references.has(key)) references.set(key, { ...reference });
  }
  const semantic = {
    schemaVersion: EXECUTION_CONTRACT_SCHEMA_VERSION,
    candidateId: candidate.candidateId,
    candidateRevision: candidate.revision,
    moduleId: module.moduleId,
    moduleVersion: module.version,
    providerId: module.providerId,
    modelId: module.modelId,
    ...(candidate.variantId ? { variantId: candidate.variantId.trim() } : {}),
    ...(candidate.modeId ? { modeId: candidate.modeId.trim() } : {}),
    mode: module.mode,
    prompt,
    parameters,
    references: [...references.values()],
  } satisfies Omit<ExecutionContractV1, "contractHash" | "warnings">;
  return { ...semantic, contractHash: hashContract(semantic), warnings };
}

/** @internal 只给测试用 */
export function applyPlanCandidatePatch(candidate: PlanCandidate, patch: Partial<Omit<PlanCandidate, "candidateId" | "revision">>): PlanCandidate {
  if (candidate.sealedContractHash) throw new NewDraftRequiredError();
  const next = {
    ...structuredClone(candidate),
    ...structuredClone(patch),
    revision: candidate.revision + 1,
    parameters: patch.parameters ? structuredClone(patch.parameters) : structuredClone(candidate.parameters),
    references: patch.references ? structuredClone(patch.references) : structuredClone(candidate.references),
  };
  return next;
}
