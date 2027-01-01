import type { MediaImportRejection } from '../contracts/mediaImportPolicy';
// Agent lane · 一个模型可见工具的**契约**（说明书那一半），与它的执行分开。
//
// **为什么要把说明书和执行拆开**：门岗、系统提示词渲染、以及「模型第一次就填对了吗」
// 的评测，三者都只需要说明书那一半——而执行那一半要一个活着的领域 port（编辑器、画布、
// 时间轴）。把它们焊在一起，结果就是想扫一眼「模型看到了什么」都必须先起半个 App，
// 于是没人扫，于是 `z.record(z.unknown())` 活了半年（#547：`canvas.write` 真实 0/18）。
//
// 拆开之后：`LaneToolSpec` 是一份纯数据，`scripts/check-model-schema.ts` 直接 import
// 就能量；`bindLaneTool` 把 `execute` 挂上去变成可执行的 `LaneToolDescriptor`。
//
// ── 一个工具的事只有一个家：它自己的 `description` ──
//
// `description` 进请求的工具表，每次都带。系统提示词里不再有第二份（以前照 pi 的三通道，把第一句另抄成
// 一张菜单、把用法另列成 `Guidelines`，同一句话模型每次读两遍）。跨工具的规矩写在共享身份
// （`electron/harness/context/agentContext.ts`），说一次。对外 MCP 的宿主读不到身份，所以它那一份
// 规矩单独放在 `VerbDeclaration.mcpGuidelines`，应用内不读。

/**
 * 说明书那一半的类型**不住在这里**：它是能力契约层的东西（一个能力的模型可见描述符），
 * 两个 profile 共用一份（`../agentCapabilities/modelFacingTools.ts`，方案 §3.1）。
 *
 * 这里只保留 lane profile 自己的叫法。**不是第二份定义**——是同一份的别名：
 * 阶段 5a 之前 lane 与对外 MCP 各写各的描述符，那才是并行版（P1），现在两边 import 同一个类型。
 */
export type { VerbEffect as LaneToolEffect, ModelFacingToolSpec as LaneToolSpec } from "../agentCapabilities/modelFacingTools"
export { verbMutates as laneToolMutates, verbBillable as laneToolBillable, approvalFacetsOf as laneToolApprovalFacets } from "../agentCapabilities/modelFacingTools";

import type { LaneFailureCode } from '../observability/errorTaxonomy';
import type { ModelFacingToolExample as LaneToolExample, ModelFacingToolSpec as LaneToolSpec } from "../agentCapabilities/modelFacingTools";
import { VERB_EFFECTS, VERB_NEXT_ACTIONS, verbMaySubmitGeneration } from "../agentCapabilities/verbDeclaration";
import { issuesFromToolError, publicToolInputIssues, renderToolInputIssue, safeToolIssue, zodIssuesOfError, type ToolInputIssue } from "./toolInputIssues";
import { handEditReason, hasCredentialBearingDiagnostic, type CreatorSentence, type LaneToolPublicFailure } from "./laneToolFailureEnvelope";
import { generationProblemOf, type GenerationProblem } from "../generationProblem";
import { timelineFailureRecordFrom, type TimelineFailureRecord } from "./timelineFailureRecord";
import { CanvasAmbiguousReferenceError, CanvasCollidingClientIdError } from "../agentCapabilities/canvasWriteEvidence";
import { capabilityProjectionSpecFor, isBlockedAction, safeGenerationProblem, sanitizeCapabilityErrorText, toolFailureAdvice, toolField, type CapabilityRecoveryAction, type CapabilityTargetSurface } from "../agentCapabilities/capabilityErrorProjection";

export {
  MODEL_TOOL_READ_TIMEOUT_MS as LANE_READ_TOOL_TIMEOUT_MS,
  MODEL_TOOL_WRITE_TIMEOUT_MS as LANE_WRITE_TOOL_TIMEOUT_MS,
} from "../agentCapabilities/modelFacingTools";

export type ExecutionPolicy =
  | Readonly<{ kind: "pure_read"; executionMode: "parallel"; replay: "safe" | "never" }>
  | Readonly<{
      kind: "reversible_write" | "user_gate" | "paid_or_external";
      executionMode: "sequential";
      replay: "never";
    }>;

type ExecutionSource = Pick<LaneToolSpec, "name" | "effect" | "nextAction"> & {
  readonly changesAccess?: true;
};

export function isLaneCommand(name: string): boolean {
  return name === "bash" || name === "powershell";
}

/** 按整个工具的后果上界授权。动词装配已将 alwaysAsksUser 与提问卡双向绑定。 */
export function laneExecutionPolicy({ name, effect, nextAction, changesAccess }: ExecutionSource): ExecutionPolicy {
  if (!VERB_EFFECTS.includes(effect)) throw new Error(`Lane tool ${name} declares effect "${String(effect)}"`);
  if (!VERB_NEXT_ACTIONS.includes(nextAction)) throw new Error(`Lane tool ${name} declares nextAction "${String(nextAction)}"`);
  if (verbMaySubmitGeneration(effect, nextAction) || effect === "irreversible" || isLaneCommand(name)) {
    return { kind: "paid_or_external", executionMode: "sequential", replay: "never" };
  }
  if (changesAccess || nextAction !== "none") {
    return { kind: "user_gate", executionMode: "sequential", replay: "never" };
  }
  if (effect === "reversible_local") {
    return { kind: "reversible_write", executionMode: "sequential", replay: "never" };
  }
  if (effect === "read") return { kind: "pure_read", executionMode: "parallel", replay: "safe" };
  throw new Error(`Lane tool ${name} has no execution policy`);
}

/** 保留原始声明供宿主在包装后核对。运行时的两个字段只投影同一份策略。 */
export function laneExecutionFields(source: ExecutionSource) {
  const executionPolicy = laneExecutionPolicy(source);
  return {
    effect: source.effect, nextAction: source.nextAction, changesAccess: source.changesAccess,
    executionPolicy, executionMode: executionPolicy.executionMode, replay: executionPolicy.replay,
  };
}

export type LaneExecutionFields = ReturnType<typeof laneExecutionFields>;

/**
 * 一次工具失败。**它是 throw 出去的那个 Error 的正文格式，不是 return 的形状**（G-02）。
 *
 * 上游文档原话：*"Returning a value never sets the error flag regardless of what properties
 * you include in the return object."*（`pi-coding-agent/docs/extensions.md`）。
 * 也就是说，把一个「失败对象」return 出去，pi 会记 `isError: false`——面板画绿收据、
 * 模型收到一条「成功」的工具结果里面装着错误。那正是「文字说的和下面那堆红字对不上」
 * 的机器成因之一。
 */
export type { LaneFailureCode };

/** 别的域交上来的码（供应商、传输层自己的细码）：原样带着给日志和模型，面板说兜底那一句。lane 自己写死的码不许经这里。 */
export function foreignFailureCode(code: string): LaneFailureCode {
  return code as LaneFailureCode;
}

export interface LaneToolFailureShape {
  /** 闭合词表，供 UI 分档。**它不是给模型读的**——`[error] E_DENIED` 在真机上等于什么都没说。 */
  readonly code: LaneFailureCode;
  readonly reason?: MediaImportRejection['reason'];
  /** 一句人话：哪里错、期望什么。门岗断言 `message !== code`。 */
  readonly message: string;
  /** 下一步具体怎么做。「把 nodes 直接给数组本体，不要 JSON.stringify」这种。 */
  readonly nextAction: string;
  /** Reconciliation must survive a retry stop. This stays out of the public receipt. */
  readonly preserveNextActionOnStop?: true;
  /** 枚举/operation 的全部合法值。模型自纠时最有用的一样东西。 */
  readonly allowed?: readonly string[];
  /**
   * 出错的字段（`toolInputIssues.ts` 的同一份清单）。模型那一行可以带**收到的短标量**（它自己刚发的），
   * 公开信封里没有（`publicToolInputIssues`）——用户文稿正文、素材路径都可能在参数里。
   */
  readonly issues?: readonly ToolInputIssue[];
  /** 那一面现在的样子，和读工具给的是同一份；接在 `message` 后面给模型看，不进公开信封。 */
  readonly now?: string;
  readonly staleReason?: LaneToolPublicFailure["staleReason"];
  /** 一个对的调用（工具自己的 `examples[0].arguments`）。模型照着改最快；不进公开信封。 */
  readonly example?: unknown;
  /**
   * `code === "wrong_verb"` 时点名正确的动词。**只点名，不代调**（设计正本原则 7：错动词拒绝，
   * 没有静默转发、没有兜底）。模型读到后自己改用它。
   */
  readonly useInstead?: string;
  /** 生成起草期被拒的闭合原因（`generationProblem.ts`）。公开信封里原样带出去：它只有码和目录事实，没有收到的值。 */
  readonly problem?: GenerationProblem;
  /** 有它时，模型读到的第一行也是它：和创作者看到的是同一句。 */
  readonly creatorSentence?: CreatorSentence;
  readonly recoveryAction?: CapabilityRecoveryAction;
  readonly targetSurface?: CapabilityTargetSurface;
  /** 只给我们自己的失败记录：时间轴写入失败时哪种操作、什么原因（闭合词表）。模型与外部客户端不读。 */
  readonly record?: TimelineFailureRecord;
}

/** 一个例子塞进拒收信的上限：再长就不是「照着改」，是又一份要读的说明书。 */
const EXAMPLE_TEXT_LIMIT = 600;

/**
 * 「入参被拒收」的**唯一构造点**（pi 的形状校验、契约 parse、执行期抛出的 ZodError 三处共用）。
 *
 * 首行保留 `Validation failed for tool "X"`：走查脚本按这个头数「参数被拒」次数（`ARG_REJECTED`），
 * 熔断按 `tool_arguments_invalid` + 字段路径认墙。2026-11-07 之前三处各写各的
 * （pi 默认文本 / `argumentFailure` / 裸 issue JSON）。
 */
export function toolArgumentsRejected(toolName: string, issues: readonly ToolInputIssue[], example?: unknown): LaneToolFailureShape {
  const fields = issues.length === 1 ? "1 field" : `${issues.length} fields`;
  // 第一条「不在表里」的合法值也挂到顶层 `allowed`：熔断撞满转 `ask_user` 时，这几个值就是现成的选项。
  const allowed = issues.find((issue) => issue.kind === "not_allowed" && issue.allowed && issue.allowed.length > 0)?.allowed;
  return {
    code: "tool_arguments_invalid",
    message: `Validation failed for tool "${toolName}" (tool_arguments_invalid): nothing ran. Fix ${fields}:`,
    issues,
    ...(allowed ? { allowed } : {}),
    ...(example === undefined ? {} : { example }),
    nextAction: `Fix the listed fields and call ${toolName} again with the same intent. Fields that belong to another operation must be left out.`,
  };
}

/** `wrong_verb` 的唯一构造点：拒绝的原因、该用哪个动词、下一步。严禁自指（attempted === useInstead）。 */
export function wrongVerbFailure(input: { readonly attempted: string; readonly useInstead: string; readonly because: string }): LaneToolFailureShape {
  if (input.attempted === input.useInstead) {
    throw new Error(`wrongVerbFailure cannot redirect "${input.attempted}" to itself; use toolArgumentsRejected with field issues instead.`);
  }
  return {
    code: "wrong_verb",
    message: `${input.attempted} does not do this: ${input.because}`,
    nextAction: `Call ${input.useInstead} instead with the same intent. Nothing was changed by this call.`,
    useInstead: input.useInstead,
  };
}

/**
 * 写动词成功时的返回信封与它的尾行渲染**住在 `./laneToolNextAction`**，不在这里：
 * 投影层与渲染层都要 import 那一行的渲染函数按结构去尾（尾行是给模型的话，不是用户文案），
 * 而它们不能把本文件这条 import 链（`../agentCapabilities/*` → zod）拖进浏览器 bundle。
 * 这里只把它**再导出**一次，`laneToolContract` 的既有调用方一个字都不用改（P1：不是第二份定义）。
 */
export type { LaneToolNextAction } from "./laneToolNextAction";
export { renderLaneToolNextAction } from "./laneToolNextAction";

/**
 * 失败 → 模型看到的那段正文。**内外同源**：内部 lane 与对外 MCP 从同一个描述符派生
 * （方案 §3.6），不再各写一份。形状对照 `capabilityCore/dispatcher.ts:557-565`——
 * 对外 MCP 今天已经是这个样子，反倒是我们自己的 Agent 拿到一个错误码（#547 §2.2⑤）。
 */
export function renderLaneToolFailure(input: LaneToolFailureShape, stop?: string): string {
  const failure = safeLaneFailure(input);
  const lines: string[] = [failure.creatorSentence ?? failure.message, ...(failure.now ? [failure.now] : [])];
  for (const issue of failure.issues ?? []) lines.push(renderToolInputIssue(issue));
  // 某条 issue 已经逐字列过这份合法值（`toolArgumentsRejected` 挂上来的就是同一个数组）就不再印第二遍。
  if (failure.allowed && failure.allowed.length > 0 && !failure.issues?.some((issue) => issue.allowed?.join(", ") === failure.allowed?.join(", "))) {
    lines.push(`Allowed values: ${failure.allowed.join(", ")}.`);
  }
  if (failure.useInstead) lines.push(`Use ${failure.useInstead} instead.`);
  if (failure.example !== undefined) {
    const example = JSON.stringify(failure.example);
    if (example && example.length <= EXAMPLE_TEXT_LIMIT && sanitizeCapabilityErrorText(example, EXAMPLE_TEXT_LIMIT) === example) lines.push(`Example of a valid call: ${example}`);
  }
  const mandatory = failure.preserveNextActionOnStop || isBlockedAction(failure.code);
  const action = stop && !mandatory ? stop : [failure.nextAction, stop].filter(Boolean).join(" ");
  lines.push(`Next: ${action}`);
  return lines.join("\n");
}

/**
 * 领域侧知道「为什么失败、下一步该干嘛」时抛这个。
 *
 * 不知道的时候抛什么都行——`bindLaneTool` 会把任何异常兜成一个带 `nextAction` 的失败
 * （见 `electron/agentLane/laneRuntimePort.ts`）。**兜底存在的意义不是好看**：
 * 一个漏网的异常今天会原样变成模型看到的 tool result，而领域异常的 `message` 往往是
 * `[error] E_DENIED` 这种给日志看的东西——模型据此没法自纠，只会把同一个调用再发一遍
 * （用户撞到的那条真实摩擦：连续 6 次被自己拒收）。
 */
export class LaneDomainFailure extends Error {
  constructor(readonly failure: LaneToolFailureShape) {
    super(failure.message);
    this.name = "LaneDomainFailure";
  }
}

/** Reject opaque exceptions before pi turns Error.message into the tool result. */
export function laneFailureOfThrown(
  toolName: string,
  error: unknown,
  input: Readonly<{ args?: unknown; schema?: unknown; example?: unknown }> = {},
): LaneToolFailureShape {
  if (error instanceof LaneDomainFailure) return safeLaneFailure(error.failure);
  if (error instanceof CanvasAmbiguousReferenceError || error instanceof CanvasCollidingClientIdError) {
    return safeLaneFailure({
      code: "capability_input_invalid",
      message: error.message,
      nextAction: error.nextAction,
      recoveryAction: "retry-turn",
    });
  }
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  // Older descriptor ports throw a bare registered code. Never take free text as a reason.
  const code = toolField(record.code ?? record.errorCode ?? record.message);
  if (zodIssuesOfError(error) || code === "capability_input_invalid" || code === "tool_arguments_invalid") {
    const issues = issuesFromToolError(error, input.args, input.schema);
    const base = toolArgumentsRejected(toolName, issues.length ? issues : [{ path: "(root)", kind: "invalid" }], input.example);
    if (code !== "capability_input_invalid") return base;
    const rawDetail = typeof record.detail === "string" && !hasCredentialBearingDiagnostic(record.detail)
      ? sanitizeCapabilityErrorText(record.detail) : "";
    return { ...base, code, recoveryAction: "retry-turn",
      message: `Validation failed for tool "${toolName}" (${code}): nothing ran. ${rawDetail}`.trim() };
  }
  const reason: LaneFailureCode = capabilityProjectionSpecFor(code) ? foreignFailureCode(code) : "tool_execution_failed";
  return { code: reason, ...toolFailureAdvice(reason, {}, "lane", toolName) };
}

export function scrubGenerationProblem(value: unknown): GenerationProblem | undefined {
  const raw = generationProblemOf(value);
  if (!raw) return undefined;
  const { nearest, allowed, next, ...rest } = raw;
  const safeNearest = nearest && !hasCredentialBearingDiagnostic(nearest) ? nearest : undefined;
  const safeAllowed = allowed?.filter(item => !hasCredentialBearingDiagnostic(item));
  const nextStep = raw.code === "unknown_model" && nearest && !safeNearest && next === "use_nearest_model"
    ? "pick_from_list_models" : next;
  return safeGenerationProblem({
    ...rest,
    ...(safeNearest !== undefined ? { nearest: safeNearest } : {}),
    ...(safeAllowed?.length ? { allowed: safeAllowed } : {}),
    ...(nextStep !== undefined ? { next: nextStep } : {}),
  });
}

/** Only known facts survive, including in the retry tracker and RPC payload. */
export function safeLaneFailure(input: LaneToolFailureShape): LaneToolFailureShape {
  const code = foreignFailureCode(toolField(input.code) || "tool_execution_failed");
  const normalized = input.issues?.slice(0, 8).map(safeToolIssue);
  // Keep the admission owner's original facts when every field was already public.
  const issues = normalized && input.issues?.length === normalized.length
    && normalized.every((entry, index) => {
      const original = input.issues![index]!;
      return Object.keys(entry).length === Object.keys(original).length
        && (Object.keys(entry) as (keyof ToolInputIssue)[]).every(key =>
          key === "allowed" ? entry.allowed?.length === original.allowed?.length
            && entry.allowed?.every((v, i) => v === original.allowed?.[i]) : entry[key] === original[key]);
    }) ? input.issues : normalized;
  const allowed = input.allowed?.filter(value => !hasCredentialBearingDiagnostic(value))
    .map(value => sanitizeCapabilityErrorText(value, 160)).filter(Boolean);
  const problem = scrubGenerationProblem(input.problem);
  const record = timelineFailureRecordFrom(input.record);
  const useInstead = toolField(input.useInstead);
  const safeInput: LaneToolFailureShape = {
    ...input,
    message: hasCredentialBearingDiagnostic(input.message) ? "" : input.message,
    nextAction: hasCredentialBearingDiagnostic(input.nextAction) ? "" : input.nextAction,
  };
  return {
    code, ...toolFailureAdvice(code, safeInput),
    ...(input.preserveNextActionOnStop ? { preserveNextActionOnStop: true } : {}),
    ...(issues?.length ? { issues } : {}),
    ...(allowed?.length ? { allowed } : {}),
    ...(useInstead ? { useInstead } : {}),
    ...(input.example !== undefined ? { example: input.example } : {}),
    ...(input.now ? { now: input.now } : {}),
    ...(input.now ? handEditReason(code, input.staleReason) : {}),
    ...(toolField(input.reason) ? { reason: input.reason } : {}),
    ...(input.recoveryAction ? { recoveryAction: input.recoveryAction } : {}),
    ...(input.targetSurface ? { targetSurface: input.targetSurface } : {}),
    ...(problem ? { problem } : {}),
    ...(input.creatorSentence ? { creatorSentence: input.creatorSentence } : {}),
    ...(record ? { record } : {}),
  };
}

/**
 * 同一个失败的**公开信封**（转录 `details.failure`、面板、遥测读的那一份）：只有码和结构化事实，没有散文、没有收到的值。
 * 执行期（`laneTools` 的 `after_tool` 取件）和入参边界（立即结果按入参重推）都从这里出，不各拼一份。
 */
export function laneToolPublicFailure(input: LaneToolFailureShape): LaneToolPublicFailure {
  const failure = safeLaneFailure(input);
  return {
    code: failure.code,
    ...(failure.allowed ? { allowed: failure.allowed } : {}),
    ...(failure.issues ? { issues: publicToolInputIssues(failure.issues) } : {}),
    ...(failure.useInstead ? { useInstead: failure.useInstead } : {}),
    ...(failure.problem ? { problem: failure.problem } : {}),
    ...(failure.creatorSentence ? { creatorSentence: failure.creatorSentence } : {}),
    ...(failure.recoveryAction ? { recoveryAction: failure.recoveryAction } : {}),
    ...(failure.targetSurface ? { targetSurface: failure.targetSurface } : {}),
    ...handEditReason(failure.code, failure.staleReason),
    ...(failure.record ? { record: failure.record } : {}),
  };
}

/**
 * 同一个失败的**对外 MCP 投影**（方案 §3.6：一个描述符两个投影）。
 *
 * 形状对齐 `capabilityCore/dispatcher.ts:557-565` 今天已经在用的那个——不是新发明的，
 * 是把内部路径接到已经做对的那一份上。允许的差异只有一条：MCP 侧回结构化字段（宿主自己
 * 会渲染），模型侧回渲染好的正文（模型只读文本）。
 * @internal 只给测试用
 */
export function laneToolFailureToRpc(input: LaneToolFailureShape): Readonly<Record<string, unknown>> {
  const failure = safeLaneFailure(input);
  // 对外 MCP 的形状不变：那两格只给本机自己的记录。
  const { record: _record, staleReason: _staleReason, ...publicFailure } = laneToolPublicFailure(failure);
  return {
    ...publicFailure,
    ...(failure.reason ? { reason: failure.reason } : {}),
    message: failure.message,
    nextAction: failure.nextAction,
  };
}

export function renderLaneToolExamples(examples: readonly LaneToolExample[]): string {
  if (examples.length === 0) return "";
  const blocks = examples.map((example) => `${example.when}\n${JSON.stringify(example.arguments)}`);
  return `\nExample${examples.length > 1 ? "s" : ""}:\n${blocks.join("\n")}`;
}

/** Single source for model-facing tool description in the tool schema table. Omit examples by default (reasoning models). */
export function laneToolModelDescription(
  spec: Pick<LaneToolSpec, "description"> & Partial<Pick<LaneToolSpec, "examples">>,
  options?: { readonly includeExamples?: boolean },
): string {
  return options?.includeExamples ? `${spec.description}${renderLaneToolExamples(spec.examples ?? [])}` : spec.description;
}
