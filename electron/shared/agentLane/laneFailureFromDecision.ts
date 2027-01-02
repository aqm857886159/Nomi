// 传输层判决 → 模型看得懂的失败。**两个转换点唯一的组装处**（2026-09-18）。
//
// 为什么要有这个文件：传输适配器里有 9 处写着 `message: code`。前人诊断过这件事，
// 原话留在 `electron/agentLane/laneRuntimePort.ts` 的头部——「`[error] E_DENIED` 对一个要自纠的
// 模型等于什么都没说……模型据此没法自纠，只会把同一个调用再发一遍，用户撞到的『连续 6 次被自己
// 拒收』就是这么来的」。
//
// 他们也修了：`laneExtendedTools.ts` 那个转换点带着 `decision.message !== decision.code` 这道判断，
// 认出裸码就丢掉、换成一句人话 + 下一步。**但兄弟出口 `laneDesktopTools.ts` 没有这道判断**
// （`message: advice?.message ?? decision?.message ?? …`）——拿不到 surface-port 建议、而
// `decision.message` 恰好是裸码时，裸码原样抵达模型。文档/画布/时间轴三条 lane 走的正是那个出口。
//
// 这是 2026-09-18 当天第三次撞见同一个形状：修在一个调用点，兄弟调用点没跟上，而且两边都不报错。
// 所以这次不补那一行，把两个出口收敛到这里：**裸码进不来，出去的一定是人话 + 下一步。**

import type { LaneFailureCode } from './laneToolContract';
import type { RuntimeToolDecision } from "../agentCapabilities/transportContracts";
import { VERB_DECLARATIONS } from "../agentCapabilities/verbDeclarations";
import { verbMaySubmitGeneration, type VerbEffect, type VerbNextAction } from "../agentCapabilities/verbDeclaration";
import { safeLaneFailure, scrubGenerationProblem, type LaneToolFailureShape } from "./laneToolContract";
import { hasCredentialBearingDiagnostic } from "./laneToolFailureEnvelope";
import { timelineFailureRecordOf } from "./timelineFailureRecord";
import type { ToolInputIssue } from "./toolInputIssues";
import { DRAFT_REFUSAL_NEXT_ACTION_EN, GENERATION_INPUT_INVALID_CODE, admissionNextActionEn, isAdmissionRejectionCode } from "../agentCapabilities/admissionRejectionHints";
import { generationProblemNextActionEn, type GenerationProblem } from "../generationProblem";
import {
  hasCapabilityErrorProjection,
  isBareCodeMessage,
  projectForModel,
  sanitizeCapabilityErrorText,
  type CapabilityDiagnosticEntry,
} from "../agentCapabilities/capabilityErrorProjection";

/**
 * 工具名 → 它自己声明的 `effect / nextAction`。**从动词声明现取**，不在这里复述一份工具名单——
 * 复述出来的那份会和声明各走各的，而两者不一致时今天没有任何东西会红。
 */
const SUBMISSION_FACETS: ReadonlyMap<string, readonly [VerbEffect, VerbNextAction]> = new Map(
  VERB_DECLARATIONS.map((declaration) => [declaration.name, [declaration.effect, declaration.nextAction] as const]),
);

/** 认不出的工具名 fail-closed 到「可能提交过」：宁可让模型多核对一次，也不要哄它说钱没花。 */
function submissionFacetsOf(toolName: string): readonly [VerbEffect, VerbNextAction] {
  return SUBMISSION_FACETS.get(toolName) ?? ["spend", "user_sees_spend_card"];
}

/** 这个工具发得出付费提交吗。「别重复付费」这类话只说给发得出的。 */
export const toolMaySubmitGeneration = (toolName: string): boolean => verbMaySubmitGeneration(...submissionFacetsOf(toolName));

/** The two lane ports must forward the same evidence, including the current content. */
export function laneDecisionFacts(decision: Extract<RuntimeToolDecision, { ok: false }> | null) {
  const { code, message, now, staleReason, admission, issues, problem, diagnostics, submissionStarted } = decision ?? {};
  return { code, message, now, staleReason, admission, issues, problem, diagnostics,
    submissionStarted: typeof submissionStarted === 'boolean' ? submissionStarted : undefined };
}

export type LaneFailureAdvice = Pick<LaneToolFailureShape, 'message' | 'nextAction' | 'preserveNextActionOnStop'>;

/**
 * 把一个传输层判决翻成模型看得懂的失败。
 *
 * `message` 的取值顺序，以及为什么是这个顺序：
 *   1. `advice` —— 领域自己给的人话（如 surface-port 的「磁盘没空间了」）。最具体，优先。
 *   2. `decision.message` —— **仅当它不是裸码**。这是关键那道闸：适配器里 9 处写着
 *      `message: code`，放进来等于把错误码当人话发给模型。
 *   3. 由工具名与码合成的一句话。永远有，所以出口不可能是空的或裸码。
 *
 * `nextAction` 永远有：没有下一步的拒绝会让模型把同一个调用原样再发一遍。
 */
export function laneFailureFromDecision(input: {
  toolName: string;
  code: LaneFailureCode | undefined;
  message: string | undefined;
  fallbackCode: LaneFailureCode;
  advice?: LaneFailureAdvice | undefined;
  nextAction: string;
  reason?: unknown;
  /** 准入层拒绝的具体码（传输层随失败带来）。 */
  admission?: string | undefined;
  /** 宿主账本说这份计划有没有一笔可能到过供应商（传输层随失败带来，`RuntimeToolDecision.submissionStarted`）。 */
  submissionStarted?: boolean | undefined;
  /** 准入层拒绝的字段事实（传输层随失败带来，`RuntimeToolDecision.issues`）：和形状校验同一份清单。 */
  issues?: readonly ToolInputIssue[] | undefined;
  /** 起草期被拒的闭合原因（传输层随失败带来，`RuntimeToolDecision.problem`）。 */
  problem?: GenerationProblem | undefined;
  /** 领域层结构化诊断（例如时间轴 move_overlap / stale_revision / clip_not_found）。 */
  diagnostics?: readonly CapabilityDiagnosticEntry[] | undefined;
  /** 那一面现在的样子（`RuntimeToolDecision.now`）。 */
  now?: string | undefined;
  staleReason?: LaneToolFailureShape["staleReason"];
  /** 这次调用的入参：只用来认出时间轴失败的是哪种操作（固定词），不进任何文字。 */
  args?: unknown;
}): LaneToolFailureShape {
  // 「提交结果可能未知」只有在真的可能有一笔到过供应商时才说（铁律 4）。账本说一笔都没有：兜底码按事实读成「没开始」，
  // 回给模型和面板的都是「没发出去、没花钱」。缺席（读不到账本）照旧按可能到过说。
  const code = input.code === 'generation_execution_failed' && input.submissionStarted === false
    ? 'generation_not_started'
    : input.code ?? input.fallbackCode;
  const taskAdvice: Record<string, LaneFailureAdvice> = {
    task_reference_required: { message: 'This task reference has no verified domain.', nextAction: 'Read the task result or canvas again and copy both domain and jobId from taskRef. Do not guess a task ID from a node ID.' },
    generation_operation_not_found: { preserveNextActionOnStop: true, message: 'No generation task exists for this reference in the authorized project.', nextAction: 'Read the current task list or canvas and use its taskRef. Do not create another paid request to recover an unknown outcome.' },
    production_run_not_found: { preserveNextActionOnStop: true, message: 'This run is not available in the authorized project.', nextAction: 'Read the project task list again. Do not switch domains or automatically submit a replacement.' },
    // 「提交结果可能未知」这句只有在**这个工具发得出提交**时才是真的。判据从动词声明派生
    // （`verbMaySubmitGeneration`），不按工具名手列——手列的那一版正是 2026-09-21 把这句话
    // 发给 `写镜头工具` 23 次的原因（见该函数的注释）。
    generation_execution_failed: toolMaySubmitGeneration(input.toolName)
      ? { preserveNextActionOnStop: true, message: 'The generation action could not be completed; its submission outcome may be unknown.', nextAction: 'Query the same domain-qualified task and reconcile its existing submission. Do not request payment or submit again until its outcome is known.' }
      : { message: `${input.toolName} failed inside Nomi. It cannot submit or spend, so nothing was sent to a provider and nothing was spent by this call; generations already running are not affected.`, nextAction: 'Read the current state with the matching read tool, change what you send, and call this tool again. Do not look for a task to reconcile: this call never created one.' },
    generation_not_started: { message: 'The generation action stopped before anything was submitted; nothing was spent.', nextAction: 'Fix what this result names, then let the user approve again. Do not query for a task: none exists.' },
    // 查和停的时候读不到「有没有在跑的」：不许落成「没有在跑」「没花钱」，也不许说停了。
    generation_state_unreadable: { preserveNextActionOnStop: true, message: 'Nomi could not read which generations of this plan are running right now, so nothing was stopped. Any that were already sent keep running and are billed.', nextAction: 'Tell the user you cannot tell right now and that he can see and stop them in the task list of the open project in Nomi. Never say that nothing is running, that it stopped, or that nothing was charged. Call this again once the project is open.' },
    generation_provider_unavailable: { preserveNextActionOnStop: true, message: 'The configured generation provider cannot perform this action.', nextAction: 'Check provider configuration and query any existing task before requesting a new paid submission.' },
  };
  const safeAdvice = taskAdvice[code];
  if (code === 'generation_not_started' && safeAdvice) {
    const rawDetail = !isBareCodeMessage(input.message, input.code)
      && !isBareCodeMessage(input.message, code)
      && !hasCredentialBearingDiagnostic(input.message ?? '')
      ? sanitizeCapabilityErrorText(input.message)
      : '';
    const safeAdviceDetail = input.advice?.message && !hasCredentialBearingDiagnostic(input.advice.message)
      ? input.advice.message
      : undefined;
    const detail = safeAdviceDetail ?? (rawDetail && !rawDetail.includes('<path>') ? rawDetail : '');
    const problem = scrubGenerationProblem(input.problem);
    const problemAction = generationProblemNextActionEn(problem, 'lane');
    const projection = projectForModel({
      code,
      toolName: input.toolName,
      message: detail || undefined,
      issues: input.issues,
      problem,
      diagnostics: input.diagnostics,
      submissionStarted: input.submissionStarted,
    });
    return safeLaneFailure({
      code,
      message: detail ? `${safeAdvice.message} ${detail}` : safeAdvice.message,
      nextAction: input.advice?.nextAction
        ?? (problemAction ? `Nothing was submitted and nothing was charged. ${problemAction}` : safeAdvice.nextAction),
      ...(projection.issues ? { issues: projection.issues } : {}),
      ...(projection.allowed ? { allowed: projection.allowed } : {}),
      ...(problem ? { problem } : {}),
      ...(projection.recoveryAction ? { recoveryAction: projection.recoveryAction } : {}),
      ...(projection.targetSurface ? { targetSurface: projection.targetSurface } : {}),
    });
  }
  if (safeAdvice) return { code, ...safeAdvice };
  // 起草阶段的拒绝（什么都没提交）：按码给下一步，不套「提交状态不明」那句通用话——后者会让 Agent 停在一张报错卡上。
  // 表只有一份（`admissionRejectionHints.ts`），对外 MCP 读的是同一张。
  // 闭合原因说得出下一步（换最近的模型 / 用合法值 / 去掉这一格……）时按它说；`fix_field` 那一档仍按字段码的表说。
  const problem = code === GENERATION_INPUT_INVALID_CODE ? input.problem : undefined;
  const problemAction = generationProblemNextActionEn(problem, 'lane');
  const draftNextAction = problemAction
    ? `Nothing was submitted and nothing was charged. ${problemAction}`
    : isAdmissionRejectionCode(input.admission)
      ? admissionNextActionEn(input.admission, 'lane')
      : code === GENERATION_INPUT_INVALID_CODE ? DRAFT_REFUSAL_NEXT_ACTION_EN : undefined;
  const projection = projectForModel({
    code,
    toolName: input.toolName,
    message: input.message,
    issues: input.issues,
    problem,
    diagnostics: input.diagnostics,
    submissionStarted: input.submissionStarted,
  });
  // The shared projection already selected the field facts and first legal-value list.
  const { issues, allowed } = projection;
  const record = timelineFailureRecordOf(input.toolName, input.args, { code: input.code, diagnostics: input.diagnostics });
  return safeLaneFailure({
    ...(record ? { record } : {}),
    ...(input.now ? { now: input.now } : {}),
    ...(input.staleReason ? { staleReason: input.staleReason } : {}),
    code,
    message: input.advice?.message ?? projection.message,
    nextAction: input.advice?.nextAction
      ?? draftNextAction
      ?? (input.diagnostics?.length || (input.code && code !== 'capability_execution_failed' && hasCapabilityErrorProjection(code))
        ? projection.nextAction
        : (input.nextAction.trim() || projection.nextAction)),
    ...(input.reason ? { reason: input.reason as LaneToolFailureShape["reason"] } : {}),
    ...(issues ? { issues } : {}),
    ...(allowed ? { allowed } : {}),
    ...(problem ? { problem } : {}),
    ...(projection.recoveryAction ? { recoveryAction: projection.recoveryAction } : {}),
    ...(projection.targetSurface ? { targetSurface: projection.targetSurface } : {}),
  });
}
