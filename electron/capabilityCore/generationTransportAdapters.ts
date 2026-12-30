import { showFirst, UnseenEdit } from "../shared/agentCapabilities/seenWrite";
import { assertIssuedGenerationPlanning } from "./generationPlanningIssue";
import { stopHasNothingToRecall } from "./canvasShotRunApi";
import { landedDraftReceipt } from "./generationPlanPatch";
import { DRAFT_CANVAS_LANDING_KEY, WRITTEN_DRAFT_FIELDS, WRITTEN_SHOT_IDS, draftCanvasLandingOf, readEditEffects, type DraftCanvasLanding } from "../shared/agentLane/draftCanvasLanding";
import { undecidedShotIds, type GeneratePresentationOutcome } from "../shared/productionGenerationPresentation";
import { GenerationScopeRefusal, NO_CURRENT_OFFER, resolveUndecidedGenerationShotScope } from '../shared/agentCapabilities/generationShotScope';
import { GenerationOperationNotFoundError, productionTaskAbsenceCode } from '../productionRun/productionRunErrors';
import { GenerationProviderCapabilityError, GenerationProviderObservationError, GenerationRuntimeBindingError } from './generationRuntimeAdapter';
import { ProductionGenerationAuthorizationError } from '../productionRun/productionGenerationAuthorization';
import { z } from "zod";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { logWarn } from "../logging/logger";
import { GENERATION_ARGUMENT_REFUSAL, refuseArgument, safeTransportFailure } from "./transportFailure";
import { ContractCompilationError } from "./executionContract";
import { issuesFromParameterRejection } from "../shared/agentLane/toolInputIssues";
import { generationProblemFrom, type GenerationProblem } from "../shared/generationProblem";
import type { RuntimeToolCall, RuntimeToolDecision } from "../shared/agentCapabilities/transportContracts";
import { GENERATION_METHODS, GENERATION_METHOD_NAMES, type GenerationMethodName } from "../shared/agentCapabilities/generation";
import { generationPlanInputSchema, generationStatusInputSchema, lanePlanSchemaFor } from "../shared/agentCapabilities/generationPlanSchemas";
import type { ProjectBinding } from "../shared/projectBinding";
import type { ProjectLeaseV2 } from "./projectLease";
import type { DispatchContext } from "./dispatcher";
import type { ApprovalReceiptAuthority, HumanApprovalReceiptV1 } from "./approvalReceipt";
import { generationChallengeTokenOf } from "./generationSpendDecision";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";
import { spendDecisionByPolicy, type SpendDecisionByPolicy } from "../shared/agentCapabilities/directGenerationBrakes";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { POLICY_SETTLEMENT_TIMEOUT_MS, type CanvasHandOver } from "./canvasHandOver";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import { shotDurationSeconds } from "./mcpGenerationVideoResolve";

/**
 * Main-process transport for the semantic generation vocabulary.
 *
 * The resident Host owns the call boundary; this adapter owns only the
 * translation from the model-facing, project-less tool schema to the one
 * run-owned planning/authorization seam. It deliberately never talks to a
 * provider directly and never exposes a lease or receipt in a tool result.
 */
export type PiGenerationTransportAdapter = Readonly<{
  tryExecute(call: RuntimeToolCall, signal: AbortSignal, context?: GenerationInvocationContext): Promise<RuntimeToolDecision | null>;
  /**
   * 宿主内部：收回对 `operationId` 的**这一次出价**（回 draft / 未 present，计划留着）。模型够不着——
   * 它不是一个工具。等用户的那个回合没了（按停止 / 关窗）或用户改了主意（待决时打字）时由 lane 端口调。
   */
  withdrawPresentation(operationId: string, reason: "user_wrote" | "stopped"): Promise<void>;
  /**
   * 宿主内部：这一次出价（付费卡）的结局——每一镜是在生成、被用户去掉，还是没决定（为什么）。`generate` 的回执只读它。
   * 读不到（没有出价 / 读失败）→ `undefined`，回执照实说「不知道」，不替宿主编。
   */
  readPresentationOutcome(operationId: string): Promise<GeneratePresentationOutcome | undefined>;
  /**
   * 宿主内部、只读：这份草稿每一镜的**候选**带了哪些参考素材（shotId → assetId[]）、要生成多长（shotId → 秒，
   * 按候选参数的唯一 owner shotDurationSeconds 读；没声明就不出现）。同一次 read 读出，两样事实不会来自两版草稿。
   * 3D-BOX 出卡前预检用它核对「就绪的预演进没进真正付费的那份载荷、和它是不是一样长」。没有草稿（分镜只在文稿里）→ 空；
   * 别的读失败 → 抛，调用方 fail-closed（不出卡）。
   */
  readShotCandidateFacts?(operationId: string): Promise<ShotCandidateFacts>;
  /** 宿主内部、只读：停它是不是一样都收不回了（`stopHasNothingToRecall`）。读不到 → false，照旧弹确认卡。 */
  stopHasNothingToRecall?(operationId: string): boolean;
  dispose(): void;
}>;

type ReadCandidate = { references?: ReadonlyArray<{ assetId?: unknown }>; parameters?: Record<string, unknown> };

/** 出卡前预检读的每一镜候选事实（键 "" = 单镜草稿那一镜）。 */
export type ShotCandidateFacts = Readonly<{
  references: Readonly<Record<string, readonly string[]>>;
  durationSeconds: Readonly<Record<string, number>>;
}>;

type GenerationLeaseFactory = (binding: ProjectBinding) => ProjectLeaseV2 | Promise<ProjectLeaseV2>;

export type GenerationTransportAdapterDependencies = Readonly<{
  planning: NonNullable<DispatchContext["generationPlanning"]>;
  requestGenerationGate?: NonNullable<DispatchContext["requestGenerationGate"]>;
  authorizeGeneration?: NonNullable<DispatchContext["authorizeGeneration"]>;
  rejectGeneration?: (input: { params: Record<string, unknown>; lease: ProjectLeaseV2 }) => unknown | Promise<unknown>;
  markPolicyDecisionFailed?: (input: { params: Record<string, unknown>; lease: ProjectLeaseV2 }) => unknown | Promise<unknown>;
  confirmGenerationInNomi?: (input: { challengeToken: string }, options?: { signal?: AbortSignal }) => Promise<unknown>;
  approvalReceiptAuthority?: ApprovalReceiptAuthority;
  leaseFor: GenerationLeaseFactory;
  /**
   * 用户此刻选的审批档位（宿主自己持有的那一份快照，`laneDesktopRuntime` 的 `composer.approvalPolicy`）。
   *
   * 只有一件事读它：草稿预检完之后，「全自动」档要不要在这里就把付费门决掉（2026-09-12 用户拍板）。
   * 判据不在这个文件里，在 `directGenerationBrakes.spendDecisionByPolicy`（档位 + 两个刹车，带 Run 的入口只问它）——同一个问题只有一个答案。
   * 缺席按默认档（`request`）走，也就是照旧弹卡：不知道档位时**不许**替用户花钱。
   */
  approvalPolicy?: () => ProjectAgentApprovalPolicy | undefined;
  /**
   * 只读：这份草稿此刻在盘上的 Run。`direct` 档代批前读它判两个刹车（同一镜连续失败 / 计划外的镜）。
   * 缺席 = 没有 Run 可看，刹车无从判，只剩档位那一问（外部宿主 / 夹具）。读不出来就抛——抛了草稿仍是草稿、报价卡照旧等人。
   */
  readRun?: (projectId: string, operationId: string) => ProductionRun | undefined;
  /**
   * 草稿建好 / 改完之后问宿主：落地落完了没有、这份草稿此刻在画布上吗（`canvasLandingHost.draftLandingOutcome`）。
   * 结果写进草稿结果的 `canvasLanding` 格，`add_shots` 的回执只渲染它；缺席（外部宿主 / 夹具）= 不报，回执就不提画布。
   */
  draftLanding?: (projectId: string, operationId: string) => Promise<DraftCanvasLanding | undefined>;
  /**
   * 「直接生成」档的代答（D2 第③步：一台发动机）：把出价里还没决定的那几镜交给画布（`canvasHandOver`，和付费卡上点「生成」
   * 同一台），再等它们落定。缺席（外部宿主 / 夹具）= 这一档没法代答：出价标成要人工决定，卡照旧摆在原处。
   */
  handOverToCanvas?: Pick<CanvasHandOver, "handOver" | "waitForSettlement">;
}>;

// 路由白名单**只有一个来源**：契约层的方法词表（`GENERATION_METHODS`）。模型可见的动词名
// （`add_shots` / `generate` / `check_job` / `cancel_job`）不在这里——lane 先经 `laneVerbTransport` 翻成
// 方法名再进来；适配器认的是方法，不是动词（根因合同 2026-09-11-agent-generation-second-door）。
const GENERATION_TOOL_NAMES: ReadonlySet<string> = GENERATION_METHOD_NAMES;
const GATE_TOOL = GENERATION_METHODS.gateRequest;

/**
 * 我们自己 schema 产生的逐字段拒收理由。**不是**供应商文本：`issue.path` 是我们契约里的字段名。
 */
type GenerationSchemaIssue = Readonly<{ path: string; message: string }>;

function schemaIssuesOf(error: unknown): readonly GenerationSchemaIssue[] {
  const raw = error && typeof error === "object" ? (error as { issues?: unknown }).issues : undefined;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((issue) => (issue && typeof issue === "object"
    && typeof (issue as { message?: unknown }).message === "string"
    ? [{ path: String((issue as { path?: unknown }).path ?? ""), message: (issue as { message: string }).message }]
    : []));
}

function describeSchemaIssues(issues: readonly GenerationSchemaIssue[]): string {
  return issues.map((issue) => `${issue.path || "(root)"}: ${issue.message}`).join("; ");
}

/**
 * 这条路放行的码。除了传输那一族共有的，生成域自己还有五个。
 * `generation_input_invalid` 是「模型写的入参我们收不了」那一档——2026-09-22 起它也承载
 * 域里**有意**抛出的拒绝（`GenerationRefusal`），正文原样到模型；2026-11-08 起每一条都带闭合原因（`problem`）。
 */
const GENERATION_PUBLIC_FAILURE_CODES: ReadonlySet<string> = new Set([
  'generation_input_invalid', 'generation_cancelled', 'project_binding_stale',
  'generation_approval_unavailable', 'generation_approval_required',
]);
// `generation_operation_not_found` / `generation_provider_unavailable` **刻意不在**上面那张表里：
// 它们只能由 `classify` 从我们自己的错误类认出来，不能由异常上挂的一个 `code` 字符串自称
// （C18「provider forged absence」）。

function safeFailure(error: unknown): Extract<RuntimeToolDecision, { ok: false }> {
  return safeTransportFailure(error, {
    allowedCodes: GENERATION_PUBLIC_FAILURE_CODES,
    fallbackCode: 'generation_execution_failed',
    classify: (value) => productionTaskAbsenceCode(value)
      ? 'generation_operation_not_found'
      : value instanceof GenerationProviderCapabilityError || value instanceof GenerationProviderObservationError
        ? 'generation_provider_unavailable'
        : value instanceof ProductionGenerationAuthorizationError || value instanceof GenerationRuntimeBindingError
          ? value.code
          // 参数 / 合同准入的拒绝（参数不在档里、模式不收时长、比例翻不了……）是**我们自己写的**、带合法值的话，
          // 和 `refuseGeneration` 是同一档。以前它不在这里，落进兜底码：Agent 只收到一个裸的 generation_not_started，
          // 说不出拒了什么，于是同一份参数原样重试（铁律 ⑩ 宿主矩阵首跑抓到）。
          : value instanceof ContractCompilationError ? GENERATION_ARGUMENT_REFUSAL : undefined,
    // 范围拒绝（`GenerationScopeRefusal`：不点名一镜不剩 / 点名不成立）同一档：正文是我们写给模型的，逐镜说状态、给下一步。
    ownMessage: (value) => (value instanceof ContractCompilationError || value instanceof GenerationScopeRefusal ? value.message : undefined),
    // 粗码 `generation_input_invalid` 说不清是哪一种拒绝；具体码（unknown_parameter……）随失败带出去，lane 据它给按码的下一步。
    admission: (value) => (value instanceof ContractCompilationError ? value.rejection?.code : undefined),
    issues: (value) => (value instanceof ContractCompilationError && value.rejection ? issuesFromParameterRejection(value.rejection) : undefined),
    // 收敛成码挡住的应当只有**供应商 / 凭据的原始文本**。连我们自己 schema 的字段级理由一起抹掉，
    // 模型拿到的就是一个说不出拒了什么的裸码，于是同一份载荷原样重试到回合超时——那正是
    // 2026-09-18 那份根因合同修掉的失效方式（`generation_input_invalid — shots.0.prompt: Required`）。
    detail: (value) => { const issues = schemaIssuesOf(value); return issues.length ? describeSchemaIssues(issues) : undefined },
    // 兜底码盖住的也可能是我们自己的缺陷（TypeError 这类）。不留痕 = 把 bug 洗成产品结论。
    onFallback: (rawCode, value) => logWarn("capability", "generation-transport-failed", { rawCode }, value),
    problem: (value, code) => (code === GENERATION_ARGUMENT_REFUSAL ? refusalProblem(value) : undefined),
  });
}

/**
 * 起草期被拒的闭合原因。`GenerationRefusal` 自带（`safeTransportFailure` 直接取）；这里补其余几类：
 * 合同准入（比例 / 时长 / 参考超量在抛出时就定了码）、范围拒绝、自家 schema 的形状拒收。
 * 认不出专门码的一律 `parameter_not_allowed` + 出错那一格——**`generation_input_invalid` 没有一条不带原因出去**，
 * 面板因此不必再用一句兜底话盖住所有情形。
 */
function refusalProblem(value: unknown): GenerationProblem {
  if (value instanceof ContractCompilationError && value.problem) return value.problem;
  const field = value instanceof ContractCompilationError ? value.rejection?.path
    : value instanceof GenerationScopeRefusal ? "shotIds"
      : schemaIssuesOf(value)[0]?.path;
  return generationProblemFrom({ code: "parameter_not_allowed", ...(field ? { field } : {}), detail: "" });
}

// Derive each alias and its strict payload from the same discriminated branch.
// Keeping a second method table once dropped valid create and patch fields.
const operations = new Map<string, GenerationMethodName>();
const capabilityFor = new Map<string, string>([[GENERATION_METHODS.start, "start"]]);
const legacySchemas = new Map<string, z.ZodObject>();
const byId = z.strictObject({ operationId: z.string().trim().min(1) });
for (const branch of [...generationPlanInputSchema.options, ...generationStatusInputSchema.options]) {
  const operation = branch.shape.operation.value;
  const method = GENERATION_METHODS[operation];
  if (!method) throw new Error(`generation schema has no method for "${operation}"`);
  operations.set(operation, method);
  capabilityFor.set(method, operation === "patch" ? "plan" : operation);
  const schema: z.ZodObject = branch;
  if (operation !== "read" && operation !== "cancel") legacySchemas.set(method, schema.omit({ operation: true }));
}

/** @internal 只给测试用 */
export function legacyMethodSchema(toolName: string): z.ZodObject {
  return legacySchemas.get(toolName) ?? byId;
}

function canonicalGenerationCall(call: RuntimeToolCall): RuntimeToolCall {
  const semanticSchema = call.toolName === GENERATION_METHODS.plan
    ? lanePlanSchemaFor(call.args)
    : call.toolName === GENERATION_METHODS.status
      ? generationStatusInputSchema
      : undefined;
  const schema = semanticSchema ?? legacyMethodSchema(call.toolName);
  const parsed = schema.safeParse(call.args);
  if (!parsed.success) {
    // 说清**哪个字段为什么被拒**。2026-09-18 根因：这里原本只抛一个裸码，模型（和人）都看不到
    // 是哪一项不合法，于是同一份载荷被原样重试三次、回合挂到超时。校验拒收必须自带理由——
    // 一个说不出自己拒了什么的边界，等于把契约漂移变成静默故障。这些 path 是我们契约里的
    // 字段名，不是供应商文本，所以 redaction 不该碰它们。
    const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
    throw Object.assign(new Error(`generation_input_invalid — ${describeSchemaIssues(issues)}`), {
      code: "generation_input_invalid",
      issues,
    });
  }
  if (!semanticSchema) return call;
  const { operation, ...args } = parsed.data as Record<string, unknown>;
  const method = typeof operation === "string" && operations.get(operation);
  if (!method) throw Object.assign(new Error("generation_input_invalid"), { code: "generation_input_invalid" });
  return { ...call, toolName: method, args: method === GENERATION_METHODS.context ? {} : args };
}

function operationId(args: Record<string, unknown>): string {
  const value = typeof args.operationId === "string" ? args.operationId.trim() : "";
  if (!value) throw Object.assign(new Error("generation_input_invalid"), { code: "generation_input_invalid" });
  return value;
}

function abortError(): Error {
  return Object.assign(new Error("generation_cancelled"), { code: "generation_cancelled" });
}

async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw abortError();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function receiptFromConfirmation(
  record: JsonRecord,
  authority: ApprovalReceiptAuthority | undefined,
): HumanApprovalReceiptV1 {
  const token = typeof record.receiptToken === "string" ? record.receiptToken.trim() : "";
  const receiptId = typeof record.receiptId === "string" ? record.receiptId.trim() : "";
  if (!authority) throw Object.assign(new Error("generation_approval_unavailable"), { code: "generation_approval_unavailable" });
  if (token) return authority.verifyReceipt(token);
  if (receiptId) {
    const resolved = authority.resolveReceiptToken(receiptId);
    if (resolved) return authority.verifyReceipt(resolved);
  }
  throw Object.assign(new Error("generation_approval_required"), { code: "generation_approval_required" });
}

function draftedOperation(result: unknown) {
  return result && typeof result === "object" && !Array.isArray(result)
    ? (result as { operation?: { cardHidden?: unknown; operationId?: unknown } }).operation
    : undefined;
}

function confirmed(value: unknown): value is JsonRecord & { confirmed: true } {
  return isJsonRecord(value) && value.confirmed === true;
}

function trialFirst(value: unknown): boolean {
  return isJsonRecord(value) && value.trialFirst === true;
}

/**
 * 刚建好的这份草稿是哪一笔。`create` 的 id 由宿主生成、只在结果里（模型没法先知道它），
 * `patch` 的在入参里。两处都读不到就抛——**不许拿一个猜出来的 id 去开付费门**。
 */
function draftedOperationId(drafted: unknown, args: Record<string, unknown>): string {
  const operation = draftedOperation(drafted);
  const fromResult = operation && typeof operation.operationId === "string" ? operation.operationId.trim() : "";
  if (fromResult) return fromResult;
  return operationId(args);
}

/** 仅供结果定位和占位。付费决门仍须用 draftedOperationId，缺号不许代答。 */
function draftedOperationIdOrNone(drafted: unknown, args: Record<string, unknown>): string | undefined {
  try { return draftedOperationId(drafted, args); } catch { return undefined; }
}

/**
 * Build the adapter used by one Host partition. `leaseFor` is an internal
 * main-process identity bridge; the resulting lease never crosses the model
 * or renderer boundary.
 */
export function createPiGenerationTransportAdapter(
  binding: ProjectBinding,
  deps: GenerationTransportAdapterDependencies,
): PiGenerationTransportAdapter {
  // 模型那一侧的传输只认生成装配工厂发的规划（强转骗得过类型，骗不过名单）。
  assertIssuedGenerationPlanning(deps.planning, "lane generation transport");
  let disposed = false;

  const lease = async (signal: AbortSignal): Promise<ProjectLeaseV2> => {
    if (disposed || signal.aborted) throw abortError();
    const value = await abortable(Promise.resolve(deps.leaseFor(binding)), signal);
    if (value.projectId !== binding.projectId
      || value.immutableProjectUuid !== binding.immutableProjectUuid
      || value.projectGeneration !== binding.projectGeneration) {
      throw Object.assign(new Error("project_binding_stale"), { code: "project_binding_stale" });
    }
    return value;
  };

  const plan = async (
    capability: string,
    args: Record<string, unknown>,
    currentLease: ProjectLeaseV2,
    signal: AbortSignal,
    context?: GenerationInvocationContext,
  ): Promise<unknown> => abortable(
    Promise.resolve(deps.planning({
      capability,
      params: { ...args },
      lease: currentLease,
      origin: { host: "nomi", actorId: "project-agent-host", ...(context?.sourceDocument ? { sourceDocument: context.sourceDocument } : {}) },
      ...(context?.turnId ? { turnId: context.turnId } : {}),
      ...(capability === "present" && context?.checkPresentation ? { checkPresentation: async (id: string, ids: readonly string[]) => {
        if (disposed || signal.aborted) throw abortError();
        const blocked = await context.checkPresentation!(id, ids);
        if (disposed || signal.aborted) throw abortError();
        return blocked;
      } } : {}),
      ...(context?.editReader ? { editReader: context.editReader } : {}),
      ...(context?.storyboardTarget ? { storyboardTarget: context.storyboardTarget } : {}),
      ...(context?.canvasSubjects?.length ? { canvasSubjects: context.canvasSubjects } : {}),
      ...(context?.modelNames ? { modelNames: context.modelNames } : {}),
      ...(deps.approvalPolicy ? { approvalPolicy: deps.approvalPolicy() } : {}),
    })),
    signal,
  );

  /**
   * 「全自动」档里那次**没有报价卡**的放行（2026-09-12 用户拍板）。
   *
   * ── 为什么闸在草稿刚建好之后 ──
   *
   * 桌面 lane 上模型能走到的最后一步就是**建草稿**（`create`）或往草稿里塞几镜（`patch`）——
   * 付费门根本不在它的工具表里（`paidBoundary.ts`「内部面不投影」），连 `preview` 都不在
   * 这个宿主的 schema 里（`generationPlanSchemaForHost({ preview: false })`）。
   * 草稿一建好，`projectPendingSpendConfirm` 就会把它投影成面板上那张报价卡——
   * **那一刻就是用户点下去的那一刻**。另外两档里宿主的回应是在介入槽里摆一张卡等人点，
   * 「全自动」档里宿主的回应就是在同一个边界上自己决。不是绕过闸，是同一道闸换了个决定者：
   * 和卡上点「生成」走同一条路（D2 第③步）——出价上记一笔策略交接、逐镜走画布单节点提交，每一镜派发时主进程按策略
   * 铸那一张收据（`appIntegrationCanvasShot.decisionFor`），一次性消费照旧。
   *
   * ── 三个「不」──
   *
   *   · **不新增预算**：这里没有任何金额判断。用户拍板的是「全自动 = 不再逐次问」，
   *     不是「¥X 以内不问」——设置里那条硬预算上限 2026-09-10 已经删掉，不许在这里长回来。
   *   · **不吞错**：交不出去的那几镜（节点不在 / 本机判定发不出去 / 素材托管要先问人 / 刹车）由账本把这一次出价退回给人
   *     （`policyDecisionState: failed`），卡带着每一镜的原因出现在原处，回合照「请求批准」档等卡——**这不是兜底**，
   *     是「没决成，所以它仍然待决」的真实状态。
   *   · **不猜档位**：`approvalPolicy` 缺席按默认档走，也就是照旧弹卡。外部 MCP 宿主那条路
   *     从来不传它，所以它们的确认语义一个字没变（那条路自己有 elicitation 与收据门）。
   */
  /**
   * 这一次决定归不归档位：档位 + 刹车，带 Run 的入口只问这一处（刹车成立 = 退回报价卡，由真人点）。
   * 刹车要看的账读不出来也退回给人（`unreadable`）：不能把「没看见失败」当成「没失败过」去花钱。
   */
  const policyVerdict = (drafted: unknown, args: Record<string, unknown>, currentLease: ProjectLeaseV2): SpendDecisionByPolicy & { unreadable?: true } => {
    try {
      return spendDecisionByPolicy(deps.approvalPolicy?.(), () => deps.readRun?.(currentLease.projectId, draftedOperationId(drafted, args)));
    } catch (error) {
      logWarn("production-run", "direct-generation-brake-unreadable", undefined, error);
      return { decided: false, unreadable: true };
    }
  };

  /**
   * 代答：这一次出价里还没决定的那几镜交给画布，等它们落定（交到 / 没交到；等满了还在交的照「在交」算，它们已经绑上画布）。
   * 全交到了 → 回「已开始」那一份结果（回执照旧只读 `spendDecision.decidedBy`）。有一镜没交到 → 账本已把这一次出价退回给人，
   * 回 `undefined`：调用方照常交出 present 的结果（`nextAction: await_user`），回合等卡。
   */
  const decideByPolicyAfterDraft = async (
    args: Record<string, unknown>,
    drafted: unknown,
    currentLease: ProjectLeaseV2,
    signal: AbortSignal,
  ): Promise<unknown | undefined> => {
    const handOver = deps.handOverToCanvas;
    if (!handOver || !deps.readRun) throw Object.assign(new Error("generation_approval_unavailable"), { code: "generation_approval_unavailable" });
    const runId = draftedOperationId(drafted, args);
    const projectId = currentLease.projectId;
    const run = deps.readRun(projectId, runId);
    const shotIds = run ? undecidedShotIds(run) : [];
    if (shotIds.length === 0) return undefined;
    const stillDecided = () => !signal.aborted && policyVerdict(drafted, args, currentLease).decided;
    await abortable(handOver.handOver({ projectId, runId, shotIds, by: "policy", stillDecided }), signal);
    const settled = await handOver.waitForSettlement(projectId, runId, shotIds, POLICY_SETTLEMENT_TIMEOUT_MS, signal);
    if (signal.aborted) throw abortError();
    if (settled.failed.length > 0) return undefined;
    return { drafted, spendDecision: { decidedBy: "policy:full_auto" }, started: { handedToCanvas: [...settled.accepted, ...settled.pending] } };
  };

  const reject = async (args: Record<string, unknown>, currentLease: ProjectLeaseV2, signal: AbortSignal): Promise<void> => {
    if (!deps.rejectGeneration) return;
    await abortable(Promise.resolve(deps.rejectGeneration({ params: { ...args }, lease: currentLease })), signal);
  };

  const requestGate = async (
    args: Record<string, unknown>,
    currentLease: ProjectLeaseV2,
    signal: AbortSignal,
  ): Promise<unknown> => {
    if (!deps.requestGenerationGate || !deps.confirmGenerationInNomi || !deps.authorizeGeneration || !deps.approvalReceiptAuthority) {
      throw Object.assign(new Error("generation_approval_unavailable"), { code: "generation_approval_unavailable" });
    }
    let gate = await abortable(Promise.resolve(deps.requestGenerationGate({ params: { ...args }, lease: currentLease })), signal);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = generationChallengeTokenOf(gate);
      const confirmation = await abortable(deps.confirmGenerationInNomi({ challengeToken: token }, { signal }), signal);
      if (confirmed(confirmation)) {
        const receipt = receiptFromConfirmation(confirmation, deps.approvalReceiptAuthority);
        const approved = await abortable(Promise.resolve(deps.authorizeGeneration({
          params: { ...args },
          lease: currentLease,
          receipt,
        })), signal);
        // The resident Host calls the authorization seam directly (it does not
        // pass through the MCP dispatcher, whose normal post-authorize hook
        // consumes the receipt). Consume the one-shot receipt here after the
        // Run-owned gate has been durably approved so a replay cannot reuse it.
        const receiptToken = typeof confirmation.receiptToken === "string" && confirmation.receiptToken.trim()
          ? confirmation.receiptToken.trim()
          : deps.approvalReceiptAuthority.resolveReceiptToken(receipt.receiptId);
        deps.approvalReceiptAuthority.consumeReceipt(receiptToken);
        // The gate is the only paid boundary. Start immediately after its
        // receipt is committed so a model cannot accidentally stop at a
        // confirmation-only transcript; a later explicit start is idempotent.
        const started = await plan( "start", args, currentLease, signal);
        return { gate, confirmation, approved, started };
      }
      if (trialFirst(confirmation) && attempt === 0) {
        gate = await abortable(Promise.resolve(deps.requestGenerationGate({ params: { ...args }, lease: currentLease })), signal);
        continue;
      }
      if ((confirmation as { declined?: unknown } | null)?.declined === true) {
        await reject(args, currentLease, signal);
        return { gate, confirmation, nextAction: "revise" };
      }
      return { gate, confirmation, nextAction: "unconfirmed" };
    }
    throw Object.assign(new Error("generation_approval_required"), { code: "generation_approval_required" });
  };

  /**
   * 这条 lane **自己**从某份文稿起草出来的方案：operationId → sourceDocumentId。
   * 它不是缓存也不是第二份真相——它记的是一件只有这里知道的事实（「这一笔 create 是我发的、
   * 带着哪份文稿的 target」），用来补上请求清单在**同一轮里**必然缺的那一格。随 adapter 活，随 lane 死。
   */
  const draftedFromDocument = new Map<string, string>();

  /** 这次调用落到的那份计划有没有任何一笔可能到过供应商（账本事实，宿主现算）。没落到任何计划上 = 没有。 */
  const submissionStarted = async (operationId: string | undefined): Promise<boolean> => {
    if (!operationId) return false;
    try {
      const signal = new AbortController().signal;
      const read = await plan("read", { operationId }, await lease(signal), signal) as { operation?: { submissionStarted?: boolean } };
      return read?.operation?.submissionStarted !== false;
    } catch {
      // 读不到就不下结论：宁可让模型多核对一次，也不要哄它说钱没花。
      return true;
    }
  };

  const withLanding = async (result: unknown, id: string | undefined, changed: unknown[], projectId: string) => {
    if (!id || !deps.draftLanding || !result || typeof result !== "object" || Array.isArray(result)) return result;
    if (draftCanvasLandingOf(result)?.state === "edited") return result;
    const landing = await deps.draftLanding(projectId, id);
    if (!landing) return result;
    if (landing.state !== "placed") return { ...result, [DRAFT_CANVAS_LANDING_KEY]: landing };
    const { wrote, ...placed } = landing;
    const plan = wrote && deps.readRun?.(projectId, id);
    if (wrote && plan?.generationPlan) result = { ...result, [WRITTEN_DRAFT_FIELDS]: [...((result as { [WRITTEN_DRAFT_FIELDS]?: [] })[WRITTEN_DRAFT_FIELDS] ?? []),
      ...landedDraftReceipt(id, { ...plan.generationPlan, sourceDocumentId: plan.origin.sourceDocument ? "document" : undefined }, wrote)] };
    if (!placed.editEffects) return { ...(result as object), [DRAFT_CANVAS_LANDING_KEY]: placed };
    const { editEffects, ...placement } = placed;
    const single = landing.shotCount === 1 && changed.length === 1 && changed[0] === undefined;
    const current = readEditEffects(editEffects, single ? undefined : new Set(changed));
    return { ...(result as object), [DRAFT_CANVAS_LANDING_KEY]: current.length ? { ...placement, editEffects: current } : placement };
  };

  return Object.freeze({
    async tryExecute(call, signal, context) {
      if (!GENERATION_TOOL_NAMES.has(call.toolName)) return null;
      if (disposed) return { ok: false, code: "surface_port_unavailable", message: "surface_port_unavailable" };
      if (signal.aborted) return { ok: false, code: "generation_cancelled", message: "generation_cancelled", denied: true };
      // 这次调用落到了哪份计划上（入参点名的，或这一次刚起草的）。失败时拿它去问账本「有没有东西发出去过」。
      let addressed: string | undefined;
      let policyDecisionAttempt: { params: Record<string, unknown>; lease: ProjectLeaseV2 } | undefined;
      try {
        const canonicalCall = canonicalGenerationCall(call);
        const args = canonicalCall.args as Record<string, unknown>;
        addressed = typeof args.operationId === "string" && args.operationId.trim() ? args.operationId.trim() : undefined;
        const currentLease = await lease(signal);
        const storyboardTarget = context?.storyboardTarget;
        // 本轮清单加上同一 lane 此后在这篇文稿建的草稿。停和查在任何页面都可用。
        // 选区检查和本次编辑的排队回执都按这一组目标，不能把同方案内的别镜算进来。
        const capability = capabilityFor.get(canonicalCall.toolName);
        const changed = capability === "plan"
          ? (Array.isArray(args.patches) ? args.patches : [args]).map((item: { shotId?: unknown }) => item.shotId)
          : [];
        if (storyboardTarget && (storyboardTarget.projectId !== binding.projectId
          || (capability !== 'cancel' && capability !== 'read' && typeof args.operationId === 'string'
            && !storyboardTarget.plans.some((plan) => plan.id === args.operationId)
            && draftedFromDocument.get(args.operationId) !== storyboardTarget.sourceDocumentId))) {
          refuseArgument('That plan is not one of the storyboard plans this request covers. Use an operationId the request names, or omit it to start a new draft.');
        }
        if (canonicalCall.toolName === GATE_TOOL) {
          if (storyboardTarget?.shotIds) refuseArgument("This storyboard selection is confirmed through its own card; do not request a separate generation gate for it.");
          const result = await requestGate(args, currentLease, signal);
          const next = (result as { nextAction?: unknown }).nextAction;
          if (next === "unconfirmed") return { ok: false, code: "generation_unconfirmed", message: "Confirmation did not finish. Generation was not started." };
          return next === "revise"
            ? { ok: false, code: "generation_declined", message: "Generation was not started", denied: true }
            : { ok: true, result, silent: true };
        }
        if (!capability) throw Object.assign(new Error("generation_input_invalid"), { code: "generation_input_invalid" });
        const byCard = call.toolName === GENERATION_METHODS.plan && capability === "present" && args.operationId === undefined && Array.isArray(args.shotIds) && args.shotIds.length > 0;
        const multiEdit = capability === "plan" && Array.isArray(args.items);
        const arrangeEdit = capability === "plan" && Boolean(args.arrange);
        let scoped = context;
        if (storyboardTarget && (capability === "present" || multiEdit || arrangeEdit || (capability === "create" && Boolean(args.beforeShotId)))) {
          const extra = [...draftedFromDocument].flatMap(([id, doc]) => doc === storyboardTarget.sourceDocumentId ? [{ id, title: "" }] : []);
          scoped = { ...context, storyboardTarget: { ...storyboardTarget, plans: [...storyboardTarget.plans, ...extra] } };
        }
        if (multiEdit) {
          const edit = await plan(capability, args, currentLease, signal, scoped) as {
            revised: { operationId: string; [WRITTEN_SHOT_IDS]?: string[] }[]; unchanged: string[];
          };
          const revised = await Promise.all(edit.revised.map(row => withLanding(row, row.operationId, row[WRITTEN_SHOT_IDS] ?? [], currentLease.projectId)));
          return { ok: true, result: revised.length === 1 && !edit.unchanged.length ? revised[0] : { revised, unchanged: edit.unchanged } };
        }
        if (storyboardTarget?.shotIds && !byCard && !arrangeEdit) {
          const allowed = storyboardTarget.shotIds;
          if (capability === 'plan' && (!changed.length || changed.some(id => typeof id !== 'string' || !allowed.includes(id)))) {
            refuseArgument(`This request covers only these shots: ${allowed.join(', ')}. Next: use only these shotIds.`, { field: 'shotId', allowed });
          }
          // 用户的选择就是这一次的范围（没有出价账）：不点名 = 选中的全部，点名只认选中的；规则与 generate 是同一条。
          if (capability === 'present') args.shotIds = resolveUndecidedGenerationShotScope({ door: 'present', planShotIds: storyboardTarget.shotIds, requested: args.shotIds, currentOffer: NO_CURRENT_OFFER, offerable: storyboardTarget.shotIds });
          // The selection names its plan, so a call that addresses a different one is refused
          // rather than silently retargeted.
          if ((capability === 'plan' || capability === 'present') && args.operationId !== storyboardTarget.designId) refuseArgument(`This request is about plan ${storyboardTarget.designId}. Use that operationId.`);
        }
        if (capability !== "context" && capability !== "create" && !byCard && !arrangeEdit) operationId(args);
        const result = await plan(capability, args, currentLease, signal, scoped);
        if (capability === "present" && result && typeof result === "object" && "blockedPresentation" in result) {
          return result.blockedPresentation as Extract<RuntimeToolDecision, { ok: false }>;
        }
          addressed = draftedOperationIdOrNone(result, args) ?? addressed;
          // 记下「这份方案是这条 lane 从哪份文稿起草的」。只记 create 成功的那一刻，键是宿主发的 id。
          if (capability === "create" && storyboardTarget) {
            const drafted = draftedOperationIdOrNone(result, args);
            if (drafted) draftedFromDocument.set(drafted, storyboardTarget.sourceDocumentId);
          }
          // 代答只发生在出价时：`present`，或建草稿时直接出价（`cardHidden` 不为 true）。
          // 修改已出价的草稿只更新候选。下一次代答仍要从 `present` 进。
          const cardShown = (capability === "present" && !!draftedOperation(result))
            || (capability === "create" && args.cardHidden !== true && draftedOperation(result)?.cardHidden !== true);
          const verdict = cardShown ? policyVerdict(result, args, currentLease) : undefined;
          if (verdict && !verdict.decided && (verdict.brake || verdict.unreadable) && deps.markPolicyDecisionFailed) {
            // 刹车成立：这一次不代答。把这份出价标成「要人工决定」，报价卡立刻摆出来（否则它会一直藏到代答期限过完），
            // 卡上多一行说明为什么停（`PendingSpendConfirm.brake`，由 Run 现派生）。用户在卡上点的就是正常的人为手势确认。
            // 标记写失败（如版本冲突）不改结论：这一次照样不代答；出价的代答期限一过，卡同样以「要人工决定」摆出来
            // （`awaitingSpendDecision` 的期限判据），所以这里只记一笔，不把草稿结果改成失败。
            try {
              await deps.markPolicyDecisionFailed({ params: { ...args, operationId: draftedOperationId(result, args) }, lease: currentLease });
            } catch (markError) {
              logWarn("production-run", "direct-generation-brake-marker-failed", undefined, markError);
            }
          }
          if (verdict?.decided) {
            policyDecisionAttempt = { params: { ...args, operationId: draftedOperationId(result, args) }, lease: currentLease };
            const decided = await decideByPolicyAfterDraft(args, result, currentLease, signal);
            policyDecisionAttempt = undefined;
            if (decided) return { ok: true, result: decided };
          }
          if (capability === "create" || capability === "plan" || capability === "extend") {
            return { ok: true, result: await withLanding(result, addressed, changed, currentLease.projectId), silent: false };
          }
          return { ok: true, result, silent: capability === "context" || capability === "read" };
      } catch (error) {
        if (error instanceof UnseenEdit && context?.editReader) {
          context.editReader.show(error.feedback);
          if (error.feedback.unseenOnly) return { ok: true, result: showFirst(error.feedback.now), silent: false };
          return { ok: false, code: "capability_target_stale", message: error.message, now: error.feedback.now,
            ...(error.feedback.changedSinceSeen ? { staleReason: "creator_hand_edit" as const } : {}) };
        }
        if (policyDecisionAttempt && deps.markPolicyDecisionFailed) {
          try { await deps.markPolicyDecisionFailed(policyDecisionAttempt); } catch (markError) {
            logWarn("production-run", "policy-decision-failure-marker-failed", undefined, markError);
          }
        }
        const failure = safeFailure(error);
        // 「结果可能未知」只有在真的有一笔可能到过供应商时才是真的。认不出的异常先落到兜底码，这里把账本的那一句事实
        // 随失败带出去：这份计划（没有计划就更没有）有没有任何一笔可能到过供应商（制作作业 + 交给画布的那几镜）。
        // 措辞只由 lane 的 `laneFailureFromDecision` 按它定（两个出口同一份判断），不让用户去核对一笔根本不存在的扣费。
        if (failure.code === "generation_execution_failed") return { ...failure, submissionStarted: await submissionStarted(addressed) };
        return failure;
      }
    },
    async withdrawPresentation(operationIdToWithdraw, reason) {
      if (disposed) return;
      // 不挂调用方的 signal：这一步多半正是在 abort 之后跑的，而它要做的恰恰是把那次 abort 留下的卡收走。
      const signal = new AbortController().signal;
      await plan("withdraw", { operationId: operationIdToWithdraw, reason }, await lease(signal), signal);
    },
    async readPresentationOutcome(operationIdToRead) {
      if (disposed) return undefined;
      // 卡可能在一镜交到一半时关掉（×、在卡开着时打字）：已经在交的那一镜照常交完、算「交出去了」。回执读账本里这一次出价的
      // 结局（`generationPresentationOutcome`，和 × 回给卡的是同一个读口）；调用方先等交出去的那几镜落定（`watchSpendCardClose`）。
      const signal = new AbortController().signal;
      try {
        const read = await plan("read", { operationId: operationIdToRead }, await lease(signal), signal) as { operation?: { presentationOutcome?: GeneratePresentationOutcome } };
        return read?.operation?.presentationOutcome;
      } catch {
        return undefined;
      }
    },
    async readShotCandidateFacts(operationIdToRead) {
      if (disposed) throw new Error("surface_port_unavailable");
      const signal = new AbortController().signal;
      let read: { operation?: { candidate?: ReadCandidate; shots?: ReadonlyArray<{ shotId?: unknown; candidate?: ReadCandidate }> } };
      try {
        read = await plan("read", { operationId: operationIdToRead }, await lease(signal), signal) as typeof read;
      } catch (error) {
        // 他自己新建 / 复制的分镜只在文稿里，主进程没有第二份候选可以和预演对不上：预演照样按画布上的卡查。id 是编的，下一步出价会照实拒。
        if (error instanceof GenerationOperationNotFoundError) return { references: {}, durationSeconds: {} };
        throw error;
      }
      const operation = read?.operation;
      if (!operation) throw new Error("generation_operation_not_found");
      const assetIdsOf = (references: ReadonlyArray<{ assetId?: unknown } | undefined> | undefined) =>
        (references ?? []).flatMap((reference) => typeof reference?.assetId === "string" ? [reference.assetId] : []);
      // 单镜草稿没有 shots 数组，参考在 operation.candidate 上：按「一镜」处理，键 "" = 没有镜头 id 的那一镜。
      const entries: Array<[string, ReadCandidate | undefined]> = Array.isArray(operation.shots)
        ? operation.shots.flatMap((shot) => typeof shot.shotId === "string" ? [[shot.shotId, shot.candidate] as [string, ReadCandidate | undefined]] : [])
        : [["", operation.candidate]];
      const durationSeconds: Record<string, number> = {};
      for (const [shotId, shotCandidate] of entries) {
        const seconds = shotCandidate ? shotDurationSeconds({ parameters: shotCandidate.parameters ?? {} } as never) : undefined;
        if (typeof seconds === "number" && seconds > 0) durationSeconds[shotId] = seconds;
      }
      return { references: Object.fromEntries(entries.map(([shotId, shotCandidate]) => [shotId, assetIdsOf(shotCandidate?.references)])), durationSeconds };
    },
    stopHasNothingToRecall(operationIdToStop) {
      if (disposed || !deps.readRun) return false;
      const read = (runId: string) => deps.readRun!(binding.projectId, runId);
      try {
        const run = read(operationIdToStop);
        return run !== undefined && stopHasNothingToRecall(run, read);
      } catch {
        return false;
      }
    },
    dispose() { disposed = true; },
  });
}
