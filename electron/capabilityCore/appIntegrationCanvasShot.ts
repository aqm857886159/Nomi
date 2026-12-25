/**
 * 画布付费生成的唯一口子：「画布生成这一镜」（发动机收敛第一刀 第 1–4 步）。
 *
 * 批准、派发、记账只走制作流程那一个口子，一个画布节点的一次生成 = 一个单镜 Run（F1）：
 *   · 单节点 ↑（变体、原地重生成、重试、分镜行操作同一条）：交的那一刻建 Run，这一下点击就是批准（主进程手势收据，不弹卡）；
 *   · Agent 面板付费卡上点了「生成」、「直接生成」档的策略（D2 第③步：一台发动机）：那几镜交给画布，走的就是下面这条
 *     批量路——每一镜一个单镜 Run，同意建好时绑到制作 Run 那一次出价的交接上（`origin.handOverOf`），派发落定写回那一笔
 *     （交到了 / 结果未知 / 没发出去 / 被收回）；批的人按交接上记的决定者（手势 | 策略）；
 *   · 批量卡（「生成全部」、分镜整批、框选生成）：卡上点了确认那一刻，卡上列出的每一镜各建一个单镜 Run，出价开着 =
 *     用户已经同意这一镜（这一张卡就是这一份授权）。轮到它时再冻住那一刻的请求、批、交；卡上去掉的、整批点了 × 的、
 *     窗口没了的，出价收回，再也交不出去（主进程拦，不只是渲染层不交）。每一镜的结局读它自己 Run 的
 *     `generationPresentationOutcome`。为什么一镜一个 Run 而不是一批一个多镜 Run：提交出口按 Run 加锁、交的那一下
 *     （同步出图要等到出完）在锁里，一批放进一个 Run 就会一镜一镜地排队交——今天并行 6 个的「生成全部」会变成串行。
 *
 * 交出去之后：提交出口（意向日志 → 交 → 受理 / 结果未知 / 明确拒绝）→ 画布那台的传输（`canvasTransportProvider`）。
 * 等结果仍由渲染层驱动，但每一次「查」都经 Run 的 poll / materialize（F2）；渲染层不在了（关窗、崩溃、重启、点了停）
 * 由主进程观察者接手；它收尾了摇渲染层按这一次的运行记录号去收（`canvasShotSettledBell`）。
 *
 * 准入（批之前，什么都没写）：同节点在途（进程内 + 盘上的「没收尾」标记）、3D-BOX 预演闸、绑定了制作镜头的节点先经唯一判定口
 * 认领那一镜（`decideShotClaim` → reducer `shot.claim`，两个 Run 争同一镜只剩这一处写）。
 *
 * 设计卡：docs/plan/2026-10-05-engine-convergence-cut1-step12-design-card.md、docs/plan/2026-10-05-engine-convergence-cut1-step34-design-card.md。
 */
import { setImmediate as yieldToMain } from "node:timers/promises";
import { createCanvasShotSubmitter, type CanvasShotDispatch } from "./canvasDerivedSubmission";
import { tagNomiError } from "../shared/nomiErrorCodes";
import type { DirectorPreviewSpendBlockReason } from "../shared/director/directorPreviewStatus";

import { logWarn } from "../logging/logger";
import type { ApprovalReceiptAuthority } from "./approvalReceipt";
import { canvasProviderId, canvasResult } from "./canvasTransportProvider";
import type { CanvasTaskResult, CanvasWireRequest } from "./canvasTransportProvider";
import { blockingReason, failedResult, latestJob, readyArtifacts, readSettledCanvasResult, stalledScriptJob } from "./canvasShotResult";
import { createCanvasShotSettledBell, type CanvasShotSettledBellDeps } from "./canvasShotSettledBell";
import type { CanvasScopeStamp } from "../shared/canvas/canvasNodeScopeSnapshot";
import { freezeCanvasExecutionContract } from "./executionContract";
import type { GenerationProvider } from "./generationRuntimeAdapter";
import { mainProcessGateApproval } from "./runOwnedGenerationGateAuthority";
import {
  canvasRunIdFor,
  canvasRunRecordIdOf,
  attachedCanvasRunId,
  markCanvasRunOpen,
  markCanvasRunSettled,
  openCanvasRuns,
} from "../productionRun/canvasShotRunIndex";
import { prepareProductionGenerationAuthorization } from "../productionRun/prepareProductionGenerationAuthorization";
import { SubmissionReconciliationRequiredError } from "../productionRun/submissionOutbox";
import type { ProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import type { ProductionRunService } from "../productionRun/productionRunService";
import type {
  ProductionJob,
  ProductionRun,
  RunCommand,
} from "../productionRun/productionRunTypes";
import { markInterruptedSingleShotUnknown, isObservationContention, markSingleShotAttention, markSingleShotCompleted, reopenSingleShotRetrieval } from "../productionRun/singleShotRunLifecycle";
import type { ShotPrice } from "../shared/contracts/shotPricingRule";
import type { SpendQuoteInput } from "../shared/contracts/spendQuote";
import type { TaskRequest } from "../taskTypes";
import { admitShotsForDispatch } from "../productionRun/shotLandingAdmission";
import { jobAwaitsRetrieval, productionJobOpenAs, productionJobPhase } from "../shared/productionShotPhase";
import { createCanvasShotResend, type CanvasAdmission } from "./canvasResendDecision";
import { isTerminalTaskStatus } from "../shared/taskStatus";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";

export type CanvasShotGesture = { webContentsId: number; frameId: number; origin: string };

export type CanvasShotRequest = CanvasWireRequest["request"];

export type CanvasShotSubmitInput = CanvasWireRequest & {
  projectId: string;
  nodeId: string;
  /** 渲染层这一次运行记录号（同一次意图的重试复用它；批量卡上的每一镜在点确认时就定了号）。 */
  runRecordId: string;
  gesture: CanvasShotGesture;
  senderId: number;
  /** 人在重发卡上点了确认：主进程 `resend.decideResend` 发的号（只放行号里那几笔仍在路上的）。 */
  resendDecisionId?: string;
  scopeSnapshot?: string;
  scopeStamp?: CanvasScopeStamp;
};

/** 交给画布的那一镜来自哪个制作 Run 的哪一镜（Agent 那一次出价：卡上点了「生成」/「直接生成」档的策略）。 */
import {
  boundShotOf,
  claimBoundProductionShot,
  decisionFor,
  handOverFailureOf,
  handOverLinkOf,
  recordHandOverBindings,
  settleFromRun,
  withCanvasScopeGuard,
  writeBackHandOver,
  type CanvasHandOverLink,
  type ConsentEnd,
} from "./canvasShotHandover";
import { canvasCandidate, canvasPolicy, consentedDraft, readCanvasProjectIdentity, withdrawQueuedHandOversImpl, withdrawnDraft } from "./canvasShotRunApi";

export type { CanvasHandOverLink } from "./canvasShotHandover";

/**
 * 批量卡上列出的一镜：渲染层在点确认时报的身份（模型 / 任务种类只用来开出价，交的时候以冻住的那一份请求为准）。
 * `production`：这一镜是 Agent 那一次出价交给画布的那一镜——主进程把这个画布 Run 绑到那一笔交接上（交接本身只有主进程写得出，
 * 渲染层只能绑一笔已经存在、还没绑的交接，节点还得是那一镜落下的那个）。
 */
export type CanvasConsentShot = {
  nodeId: string;
  runRecordId: string;
  vendor: string;
  modelKey: string;
  kind: string;
  production?: CanvasHandOverLink;
};

export type CanvasShotDeps = Pick<CanvasShotSettledBellDeps, "notifySettled" | "notifyWithdrawn"> & {
  service: Pick<ProductionRunService, "createGenerationDraft" | "readFull" | "repository">;
  readProject: (projectId: string) => WorkspaceProjectRecordV2 | null;
  resolveProjectRoot: (projectId: string) => string | null;
  receipts: ApprovalReceiptAuthority;
  /** 画布合同可选的执行器（每家一个画布传输）。 */
  providers: () => readonly GenerationProvider[];
  buildSubmission: (input: {
    projectRoot: string;
    immutableProjectUuid: string;
    projectGeneration: number;
    providers: readonly GenerationProvider[];
  }) => ProductionGenerationSubmission;
  /** 3D-BOX 预演闸（判据住渲染层 directorPreviewState，这里是唯一问它的地方）。 */
  previewBlock: (projectId: string, nodeId: string) => Promise<DirectorPreviewSpendBlockReason | "unrecognized" | null>;
  /** 这一次真发的请求记进 Run 账本的价（报价出自价目主人 `quoteFinalRequest`，与发送键同一个函数）。 */
  quote: (input: SpendQuoteInput) => ShotPrice;
  /** 交给主进程观察者（渲染层不在时）。 */
  observe: (submission: ProductionGenerationSubmission, projectId: string, runId: string) => void;
  now?: () => string;
};

const LEASE_MS = 2 * 60 * 1000;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function coded(message: string, code: string, reason: string): Error {
  return Object.assign(new Error(message), { code, reason });
}

export function createCanvasShotRuns(deps: CanvasShotDeps) {
  const now = deps.now ?? (() => new Date().toISOString());
  /** 同一个运行记录号的两次「交」同时到（还没写盘）：第二次等第一次，之后一律照 Run 账本回话。 */
  const submitting = new Map<string, Promise<CanvasTaskResult>>();
  const nodesInFlight = new Map<string, Set<string>>();
  /** 渲染层正在驱动的 Run：它在等，主进程就不另起观察；它走了（窗口没了 / 点了停 / 久不来）就交给观察者。 */
  const leases = new Map<string, { projectId: string; senderId: number; touchedAt: number }>();
  /** 批量卡上同意了、还没交的那几镜是哪个窗口点的：窗口没了，它们的出价跟着收回（不留给下一次启动去猜）。 */
  const consents = new Map<string, { projectId: string; senderId: number }>();
  /** 「再发一次」要不要问、放行哪几笔：只在这里判（决定号只在这里铸、只在这里认）。 */
  const resend = createCanvasShotResend(readCanvasAdmissions, () => repository());

  const repository = () => deps.service.repository;
  const identity = (projectId: string) => readCanvasProjectIdentity(deps.readProject, deps.resolveProjectRoot, projectId);

  const bell = createCanvasShotSettledBell({ ...deps, identity });
  /** 交给观察者的每一笔都记下，它一收尾就摇渲染层（渲染层拿回去查了就不记）。 */
  function observe(submission: ProductionGenerationSubmission, projectId: string, runId: string): void {
    bell.handedOff(projectId, runId);
    deps.observe(submission, projectId, runId);
  }

  function submissionFor({ lease, projectRoot }: ReturnType<typeof identity>, providers = deps.providers()) {
    return deps.buildSubmission({
      projectRoot,
      immutableProjectUuid: lease.immutableProjectUuid,
      projectGeneration: lease.projectGeneration,
      providers,
    });
  }

  /**
   * 同一节点：进程内有一笔正在交 → 拒；盘上有没收尾的 Run → 拒（收尾了的标记顺手删掉）。
   * 批量卡上同意了、还没轮到的那一镜不算在途（它什么都还没交）；`ownRunId` 是这一次自己要交的那个 Run。
   */
  function readCanvasAdmissions(input: { projectId: string; nodeId?: string }, projectRoot = identity(input.projectId).projectRoot) {
    const { projectId, nodeId } = input;
    // 同一笔可能既在盘上又在交。按号合并后只读一次，正在交优先。
    const open = new Map<string, string | undefined>();
    for (const { runId } of openCanvasRuns(projectRoot, nodeId)) open.set(runId, undefined);
    for (const [key, runIds] of nodesInFlight) {
      const [owner, node] = key.split("\u0000");
      if (owner === projectId && (!nodeId || nodeId === node)) for (const id of runIds) open.set(id, node);
    }
    const entries: CanvasAdmission[] = [];
    for (const [runId, pending] of open) {
      const run = repository().read(projectId, runId);
      const reason = pending ? "in_flight" : consentedDraft(run) ? null : blockingReason(run);
      if (!reason) {
        if (!consentedDraft(run)) bell.settledOutside(projectRoot, runId, run);
        const stalled = stalledScriptJob(run);
        if (stalled && run?.origin.nodeId === nodeId) entries.push({ runId, jobId: stalled.jobId, reason: "script_stalled" });
        continue;
      }
      const job = run ? latestJob(run) : undefined;
      entries.push({
        runId, runRecordId: canvasRunRecordIdOf(runId), startedAt: run ? Date.parse(run.createdAt) : Date.now(),
        ...(job ? { jobId: job.jobId } : {}), reason, hasTaskId: Boolean(job?.providerTaskId),
        nodeId: pending ?? run?.origin.nodeId ?? nodeId ?? "",
      });
    }
    return entries;
  }

  function assertNodeIdle(input: CanvasShotSubmitInput, project: ReturnType<typeof identity>, ownRunId: string, trusted: boolean, providers: CanvasShotDeps["providers"]) {
    const { projectRoot } = project;
    const open = readCanvasAdmissions(input, projectRoot).filter(entry => entry.runId !== ownRunId);
    // 只有受信窗口里人点的单镜提交认决定号；批量卡上的同意、交给画布的那一镜永远不放行别人的在途。
    const blocked = resend.firstBlocked(open, input, trusted);
    if (blocked) {
      if (blocked.reason === "needs_reconcile") throw coded("production_shot_claimed: needs_reconcile", "production_shot_claimed", "needs_reconcile");
      if (blocked.reason === "script_stalled") throw coded("node_generation_in_flight: resend_confirmation_required", "node_generation_in_flight", "resend_confirmation_required");
      throw coded(`node_generation_in_flight: ${input.nodeId}`, "node_generation_in_flight", "in_flight");
    }
    for (const entry of open) {
      if (entry.reason === "script_stalled") continue;
      markCanvasRunSettled(projectRoot, entry.runId);
      leases.delete(entry.runId);
      nodesInFlight.get(`${input.projectId}\u0000${input.nodeId}`)?.delete(entry.runId);
      if (entry.hasTaskId) observe(submissionFor(project, providers()), input.projectId, entry.runId);
    }
    // A denied preview, lost gesture or failed admission must not spend the earlier warning.
    return () => {
      for (const entry of open) if (entry.reason === "script_stalled") markCanvasRunSettled(projectRoot, entry.runId);
    };
  }

  /** 对一个 Run 落一条命令：并发改动让 revision 过期就重读一次再判；第二次还冲突交给调用方。`build` 回 null = 读完发现不用写。 */
  function executeOn(
    projectId: string,
    runId: string,
    build: (current: ProductionRun) => Omit<RunCommand, "expectedRevision"> | null,
  ): void {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = repository().read(projectId, runId);
      const command = current ? build(current) : null;
      if (!current || !command) return;
      try {
        repository().execute(projectId, runId, { ...command, expectedRevision: current.revision });
        return;
      } catch (error) {
        if (attempt === 1 || !/revision conflict/i.test(error instanceof Error ? error.message : String(error)))
          throw error;
      }
    }
  }

  /** 收尾：Run 里记成完成（有产物）或需要处理，删「没收尾」标记，放掉租约。 */
  function settle(
    projectId: string,
    projectRoot: string,
    runId: string,
    job?: ProductionJob,
    completed = false,
    cause?: unknown,
  ): void {
    bell.reclaimed(projectId, runId);
    try {
      if (completed)
        markSingleShotCompleted(repository(), projectId, runId, { jobId: job?.jobId });
      else markSingleShotAttention(repository(), projectId, runId, job?.jobId, { cause });
    } catch (error) {
      logWarn("production-run", "canvas-shot-settle-failed", { runId }, error);
    }
    const after = repository().read(projectId, runId);
    if (!blockingReason(after) && !stalledScriptJob(after)) markCanvasRunSettled(projectRoot, runId);
    leases.delete(runId);
  }

  /**
   * 批 + 交。建 Run（单节点 ↑）或接着批量卡上那一份同意（已经建好的草稿）冻住这一刻的请求，封、批放进**一次落盘**
   * （`repository.executeBatch`；批的收据一次写完，`mainProcessGateApproval`：手势或交给画布那一镜的策略），然后经提交出口交出去。
   */
  async function dispatch(
    input: CanvasShotSubmitInput,
    runId: string,
    consented: ProductionRun | null,
    commitApproval: Parameters<CanvasShotDispatch>[3],
  ): Promise<CanvasTaskResult> {
    const { projectId, nodeId, vendor, request } = input;
    // 交给画布的那一镜：这个画布 Run 的来历里记着它替哪个制作 Run 的哪一镜交；节点请求里绑着的那一镜必须就是它。
    const link = handOverLinkOf(consented);
    const nodeKey = `${projectId}\u0000${nodeId}`;
    let ownsNode = false;
    let wroteBack = false;
    const recordSettlement = (error: unknown) =>
      settleFromRun({
        projectId,
        link,
        canvasRunId: runId,
        error,
        readRun: repository().read,
        writeBack: (wb) => writeBackHandOver({ ...wb, executeOn }),
        now,
      });
    // 交之前的每一道准入（项目在不在、节点对不对得上、同节点有没有一笔没收尾）都在 try 里：哪一道拒了，批量卡那一份同意收回、
    // 交给画布的那一镜按「没发出去」写回它那一笔——不会停在「正在发出」，回合也不会白等。
    try {
      const project = identity(projectId);
      const { lease, record, projectRoot } = project;
      const bound = boundShotOf(request.extras);
      if (consented?.origin.nodeId && consented.origin.nodeId !== nodeId)
        throw coded(`canvas_consent_node_mismatch: ${runId}`, "canvas_consent_node_mismatch", "node_mismatch");
      if (link && (!bound || bound.runId !== link.runId || bound.shotId !== link.shotId))
        throw coded(`canvas_handover_mismatch: ${runId}`, "canvas_handover_mismatch", "handover_mismatch");
      let selected: readonly GenerationProvider[] | undefined;
      const selectProviders = () => selected ??= deps.providers();
      const replaceStalled = assertNodeIdle(input, project, runId, Boolean(input.gesture && !consented && !link), selectProviders);
      const pending = nodesInFlight.get(nodeKey) ?? new Set<string>();
      pending.add(runId);
      nodesInFlight.set(nodeKey, pending);
      ownsNode = true;
      const block = await deps.previewBlock(projectId, nodeId);
      if (block) throw coded(`director_preview_blocked: ${block}`, "director_preview_blocked", block);
      claimBoundProductionShot({ projectId, bound: link ?? bound, canvasRunId: runId, executeOn, now });
      const providerId = canvasProviderId(vendor);
      const modelKey = text(request.extras?.modelKey) || text(request.extras?.modelAlias) || "unknown";
      // An acknowledgement during preview has already handed this Run away.
      if (nodesInFlight.get(nodeKey)?.has(runId)) {
        markCanvasRunOpen(projectRoot, runId, nodeId);
        leases.set(runId, { projectId, senderId: input.senderId, touchedAt: Date.now() });
      }
      consents.delete(runId);
      const issuedAt = now();
      const commands: Array<Omit<RunCommand, "expectedRevision">> = [];
      let run: ProductionRun;
      const revision = consented ? consented.generationPlan!.candidate.revision + 1 : 1;
      const candidate = canvasCandidate(runId, vendor, modelKey, request, request.kind, revision);
      if (consented) {
        run = consented;
        const policy = consented.policy;
        if (!policy.allowedProviders.includes(providerId) || !policy.allowedModels.includes(modelKey)) {
          commands.push({
            commandId: `canvas-shot-policy:${runId}:${providerId}:${modelKey}`,
            type: "policy.set",
            issuedAt,
            payload: {
              policy: {
                ...policy,
                allowedProviders: [...new Set([...policy.allowedProviders, providerId])],
                allowedModels: [...new Set([...policy.allowedModels, modelKey])],
              },
            },
          });
        }
        const { candidateId: _id, revision: _revision, ...patch } = candidate;
        commands.push({
          commandId: `canvas-shot-freeze:${runId}`,
          type: "generation.patch",
          payload: { patch },
          issuedAt,
        });
      } else {
        run = deps.service.createGenerationDraft({
          operationId: runId,
          projectId,
          origin: { host: "canvas", nodeId },
          candidate,
          cardHidden: true,
          policy: canvasPolicy(providerId, modelKey),
        });
        // 新单的草稿已耐久，交还一轮主线程，节点仍由这一笔持有。
        await yieldToMain();
      }
      const providers = selectProviders();
      const contract = freezeCanvasExecutionContract(candidate);
      const sealed = { ...candidate, sealedContractHash: contract.contractHash };
      // 就是随后原样交给 runTask 的那一份请求（运行时认它的形状；种类价目主人认不得的，报价是 null = 估不出）。
      const price = deps.quote({ vendorKey: vendor, modelKey, request: request as TaskRequest });
      // 授权按「冻住之后」的那一份候选算；计划版本、已有的尝试、门数与草稿相同（改候选不动它们）。
      const authorization = prepareProductionGenerationAuthorization({
        lease,
        projectRevision: record.revision,
        run: { ...run, generationPlan: { ...run.generationPlan!, candidate: sealed } },
        operation: { operationId: runId, projectId, candidate: sealed, planVersion: run.planVersion },
        contract,
        providers,
        resolveShotPrice: () => price,
        now: issuedAt,
      });
      commands.push({
        commandId: `generation.seal:${runId}:v${run.planVersion}:${contract.contractHash}`,
        type: "generation.seal",
        payload: { contract, authorization },
        issuedAt,
      });
      // 这一下 IPC 就是批准：主进程按发起它的那个窗口铸手势收据（不弹卡，09-25 拍板）；「直接生成」档交给画布的那一镜按策略铸。
      // 批的就是信封里冻住的这一份。
      commands.push(
        mainProcessGateApproval({
          receipts: deps.receipts,
          lease,
          operationId: runId,
          authorization,
          decision: decisionFor({
            projectId,
            link,
            canvasRunId: runId,
            gesture: input.gesture,
            readRun: repository().read,
          }),
          display: { model: modelKey },
          commandPrefix: "canvas-shot",
          issuedAt,
        }),
      );
      // 先落节点、再发请求：画布节点发起的 Run，来源节点就是它的落点（origin.nodeId）——与制作流程同一个准入点。
      // 封、批之前就问：没有来源节点的（升级前留下的同意草稿）什么都不写、不交，画布那头按「没交」收尾。
      const admission = (
        await admitShotsForDispatch({
          repository: repository(),
          projectId,
          runId,
          shotIds: [undefined],
          land: async () => {
            throw coded(`canvas_run_without_origin_node: ${runId}`, "shot_not_landed", "shot_not_landed");
          },
        })
      ).admitted
        .values()
        .next().value;
      if (!admission) {
        // 升级前留下的批量确认草稿：建它的那一版没记来源节点。不发，按「没交」收尾（下面 catch 收回出价），
        // 而且如实告诉画布：这批升级后没有发出，需要重新确认——不能悄悄没了。
        if (consented && !consented.origin.nodeId)
          throw coded(
            `canvas_consent_predates_upgrade: ${runId}`,
            "canvas_consent_predates_upgrade",
            "predates_upgrade",
          );
        throw coded(`shot_not_landed: ${runId}`, "shot_not_landed", "shot_not_landed");
      }
      const attached = commitApproval(() => repository().executeBatch(projectId, runId, run.revision, commands));
      if (attached) {
        leases.delete(runId);
        handOff(projectId, runId);
        return await attached;
      }
      // 预先同意的批次已在交接，不能在领取同意与派发间插入取消或撤回。
      if (!consented) await yieldToMain();
      const submission = submissionFor(project, providers);
      let started;
      try {
        started = await withCanvasScopeGuard(
          {
            projectId, nodeId, initialRecord: record, link,
            dispatchedNodeSnapshot: input.scopeSnapshot,
            dispatchedScopeStamp: input.scopeStamp,
            readProject: deps.readProject, readRun: repository().read,
          },
          () => submission.start({ projectId, operationId: runId, admission }),
        );
      } catch (error) {
        const after = repository().read(projectId, runId);
        const job = after ? latestJob(after) : undefined;
        // 交给画布的那一镜：照这个 Run 的作业写回（确定结束在受理之前 = 没发出去；答了、本机没落下 = 交到了；其余结果未知、不说没花钱）。
        recordSettlement(error);
        wroteBack = true;
        // 明确拒绝 / 确定没发出去 / 答了没落下：已在 Run 里记成确定的失败，这一镜收尾；结果未知：标记留着，这个节点在核对前不许再点。
        if (stalledScriptJob(after)) replaceStalled();
        if (after && !blockingReason(after)) settle(projectId, projectRoot, runId, job);
        throw error;
      }
      replaceStalled();
      writeBackHandOver({ projectId, link, canvasRunId: runId, settlement: { outcome: "accepted" }, executeOn, now });
      wroteBack = true;
      const receipt = canvasResult(started.rawReceipt) ?? {
        id: started.providerTaskId,
        kind: request.kind,
        status: "queued",
        assets: [],
        raw: {},
      };
      // 交的那一刻就有结论（同步出图 / 缓存命中）：渲染层不会再来查，这里当场收进 Run。
      if (isTerminalTaskStatus(receipt.status)) return await pollRun(projectId, runId, request.kind);
      return receipt;
    } catch (error) {
      leases.delete(runId);
      // 批量卡上同意的那一镜没能交出去（准入拒了 / 没批下来）：出价收回，这一镜按「没交」收尾，不留一个永远开着的同意。
      if (consented) withdrawConsent(projectId, runId, { outcome: "not_sent", failure: handOverFailureOf(error) });
      // 交给画布的那一镜还没写回（封、批之后、交之前就失败）：按这个 Run 自己的作业说。
      if (!wroteBack) recordSettlement(error);
      throw error;
    } finally {
      const handedOff = ownsNode && !nodesInFlight.get(nodeKey)?.has(runId);
      // 只放自己占的那一格：同节点在途被拒的那一下没占过它，放了会把正在交的那一笔的占位一起抹掉。
      if (ownsNode) {
        nodesInFlight.get(nodeKey)?.delete(runId);
        if (!nodesInFlight.get(nodeKey)?.size) nodesInFlight.delete(nodeKey);
      }
      if (handedOff) handOff(projectId, runId);
    }
  }

  /** 已经有这个 Run（同一次意图的重试）：照 Run 账本回话，绝不再交一次。 */
  function replay(run: ProductionRun, kind: string): CanvasTaskResult | Promise<CanvasTaskResult> {
    if (withdrawnDraft(run))
      throw coded(`canvas_generation_withdrawn: ${run.runId}`, "canvas_generation_withdrawn", "withdrawn");
    const job = latestJob(run);
    if (!job) throw coded(`node_generation_in_flight: ${run.runId}`, "node_generation_in_flight", "in_flight");
    if (productionJobOpenAs(job.status) === "needs_reconcile")
      throw new Error(tagNomiError("submission-unknown", job.errorMessage || "The previous request got no result"));
    const { projectRoot } = identity(run.projectId);
    const settled = readSettledCanvasResult(projectRoot, run, job, kind);
    if (settled) return settled;
    if (job.status === "needs_attention") return failedResult(job, kind, projectRoot, run);
    if (job.providerTaskId) return { id: job.providerTaskId, kind, status: "queued", assets: [], raw: {} };
    throw coded(`node_generation_in_flight: ${run.runId}`, "node_generation_in_flight", "in_flight");
  }

  async function pollRun(projectId: string, runId: string, kindHint?: string, transient = false): Promise<CanvasTaskResult> {
    const project = identity(projectId);
    const { projectRoot } = project;
    let run = repository().read(projectId, runId);
    if (!run) throw new Error(`Canvas generation run not found: ${runId}`);
    const contractRequest = (run.generationPlan?.contract?.parameters as { request?: CanvasShotRequest } | undefined)
      ?.request;
    const kind = kindHint ?? contractRequest?.kind ?? "text_to_image";
    let job = latestJob(run);
    if (!job) throw new Error(`Canvas generation run has no job: ${runId}`);
    if (job.status === "submission_unknown" && job.errorCode === "script_writes_unconfirmed") return failedResult(job, kind);
    const reopenRetrieval = () => {
      run = reopenSingleShotRetrieval(repository(), projectId, runId, job!.jobId, { now })?.run ?? run!;
      job = latestJob(run) ?? job;
    };
    const hasOpenMarker = () => openCanvasRuns(projectRoot).some((entry) => entry.runId === runId);
    // 只差取回的那一笔（判据 `jobAwaitsRetrieval`）：手动找回放回轮询，只读瞬态查询在确认真实终态前绝不写盘重开。
    const awaitsRetrieval = jobAwaitsRetrieval(job);
    const reopened = awaitsRetrieval && !transient;
    if (reopened) {
      reopenRetrieval();
      if (run.origin.nodeId) markCanvasRunOpen(projectRoot, runId, run.origin.nodeId);
    }
    const settled = readSettledCanvasResult(projectRoot, run, job, kind);
    if (settled) {
      if (awaitsRetrieval && transient && run.status !== "completed") reopenRetrieval();
      if (!transient || run.status !== "completed" || hasOpenMarker()) settle(projectId, projectRoot, runId, job, true);
      return settled;
    }
    if (job.status === "needs_attention" && !awaitsRetrieval) {
      if (!transient || hasOpenMarker()) settle(projectId, projectRoot, runId, job);
      return failedResult(job, kind, projectRoot, run);
    }
    const running = (id: string): CanvasTaskResult => ({ id, kind, status: "running", assets: [], raw: {} });
    if (!job.providerTaskId && submitting.has(`${projectId}\u0000${runId}`)) return running(runId);
    const submission = submissionFor(project);
    // A previous materialization may have recorded some artifacts before it was interrupted.
    if (!readyArtifacts(run, job).length) {
      // poll itself can write needs_attention and synchronously notify the bell.
      const restoreObserverBell = () => {
        const lease = leases.get(runId);
        if (!transient || (lease && Date.now() - lease.touchedAt < LEASE_MS) || !hasOpenMarker()) return;
        bell.handedOff(projectId, runId);
        // The independent observer may have finished while the renderer was waiting for its reply.
        const current = repository().read(projectId, runId);
        if (current) bell.followRunChange(current);
      };
      bell.reclaimed(projectId, runId);
      let polled: Awaited<ReturnType<ProductionGenerationSubmission["poll"]>>;
      try {
        polled = await submission.poll({ projectId, operationId: runId, ...(transient ? { transient: true } : {}) });
      } catch (error) {
        restoreObserverBell();
        // poll first restores a durable acceptance if the process died before the journal write.
        const awaitingHandle = !job.providerTaskId && error instanceof SubmissionReconciliationRequiredError
          && (job.status === "authorized" || productionJobOpenAs(job.status) === "in_flight");
        if (awaitingHandle || isObservationContention(error)) return running(job.providerTaskId ?? job.jobId);
        if (reopened) settle(projectId, projectRoot, runId, latestJob(repository().read(projectId, runId) ?? run), false, error);
        throw error;
      }
      if (polled.nextAction === "poll") {
        restoreObserverBell();
        return canvasResult(polled.raw) ?? running(polled.providerTaskId);
      }
      if (polled.nextAction === "attention") {
        job = latestJob(repository().read(projectId, runId) ?? run) ?? job;
        settle(projectId, projectRoot, runId, job);
        if (job.status === "submission_unknown") return failedResult(job, kind);
        const failure = canvasResult(polled.raw);
        return failure?.status === "failed" ? failure : failedResult(job, kind, projectRoot, run);
      }
    }
    if (awaitsRetrieval && transient) reopenRetrieval();
    try {
      bell.reclaimed(projectId, runId);
      await submission.materialize({ projectId, operationId: runId });
      settle(projectId, projectRoot, runId, job, true);
    } catch (error) {
      // 结案失败时只交回账本确认的结果。
      logWarn("production-run", "canvas-shot-materialize-failed", { runId }, error);
      const after = repository().read(projectId, runId);
      if (after && !blockingReason(after)) settle(projectId, projectRoot, runId, latestJob(after));
      // 这一笔还没收尾（崩在落地中途）：渲染层拿到结果就不会再来，交给观察者下一次查时补齐，节点才不会一直被锁着。
      else {
        leases.delete(runId);
        observe(submission, projectId, runId);
        return (after && readSettledCanvasResult(projectRoot, after, job, kind, true))
          ?? running(job.providerTaskId ?? job.jobId);
      }
    }
    run = repository().read(projectId, runId) ?? run;
    job = latestJob(run) ?? job;
    return readSettledCanvasResult(projectRoot, run, job, kind) ?? failedResult(job, kind, projectRoot, run);
  }

  /**
   * 收回批量卡上那一镜的同意（还没交的才收得回；已经交了的照常跑完）。`removed` = 用户在任务列表里把这一镜去掉了
   * （出价记下「去掉」，结局读作 removed）；其余 = 整批 × / 窗口没了 / 没能交出去（出价关掉，结局读作没决定 + 原因）。
   * 交给画布的那一镜同时写回那一笔交接（`ConsentEnd`）。
   */
  function withdrawConsent(projectId: string, runId: string, end: ConsentEnd): boolean {
    consents.delete(runId);
    const by = end.outcome === "withdrawn" ? end.by : "stopped";
    let withdrawn: ProductionRun | undefined;
    try {
      executeOn(projectId, runId, (run) => {
        withdrawn = undefined;
        if (!consentedDraft(run)) return null;
        withdrawn = run;
        return by === "removed"
          ? {
              commandId: `canvas-consent-remove:${runId}`,
              type: "generation.shot.remove",
              payload: { shotId: run.generationPlan!.candidate.candidateId },
              issuedAt: now(),
            }
          : {
              commandId: `canvas-consent-withdraw:${runId}:${by}`,
              type: "generation.withdraw",
              payload: { reason: by },
              issuedAt: now(),
            };
      });
    } catch (error) {
      withdrawn = undefined;
      logWarn("production-run", "canvas-consent-withdraw-failed", { runId }, error);
    }
    if (withdrawn) {
      writeBackHandOver({
        projectId,
        link: handOverLinkOf(withdrawn),
        canvasRunId: runId,
        settlement:
          end.outcome === "withdrawn"
            ? { outcome: "withdrawn", withdrawnBy: end.by }
            : { outcome: "not_sent", failure: end.failure ?? { kind: "not_sent", code: "canvas_consent_withdrawn" } },
        executeOn,
        now,
      });
    }
    const projectRoot = deps.resolveProjectRoot(projectId);
    const after = repository().read(projectId, runId);
    if (projectRoot && !consentedDraft(after) && !blockingReason(after) && !stalledScriptJob(after)) markCanvasRunSettled(projectRoot, runId);
    return Boolean(withdrawn);
  }
  function handOff(projectId: string, runId: string): void {
    try {
      const projectRoot = deps.resolveProjectRoot(projectId);
      const run = repository().read(projectId, runId);
      if (!projectRoot) return;
      if (consentedDraft(run) && !consents.has(runId)) {
        withdrawConsent(projectId, runId, { outcome: "not_sent" });
        return;
      }
      if (!run || !blockingReason(run)) {
        if (!consentedDraft(run)) bell.settledOutside(projectRoot, runId, run);
        return;
      }
      const recovered = latestJob(run)?.providerTaskId || submitting.has(`${projectId}\u0000${runId}`) ? run
        : markInterruptedSingleShotUnknown(repository(), projectId, runId, now, projectRoot) ?? run;
      const job = latestJob(recovered);
      if (!job?.providerTaskId) return;
      if (productionJobPhase(job.status) !== "generating") return;
      observe(submissionFor(identity(projectId)), projectId, runId);
    } catch (error) {
      logWarn("production-run", "canvas-shot-handoff-failed", { runId }, error);
    }
  }

  return {
    /**
     * 批量卡上点了确认：卡上列出的每一镜各建一个单镜 Run，出价开着 = 用户同意了这一镜（这张卡就是这一份授权）。
     * 什么都还没交、没批、没花钱；轮到它时 `submit` 才冻住请求、批、交。返回每一镜的 Run 号（与运行记录号一一对应）。
     */
    consent(input: { projectId: string; shots: readonly CanvasConsentShot[]; senderId: number }): { runIds: string[] } {
      const { projectRoot } = identity(input.projectId);
      if (
        input.shots.some((shot) => shot.production && (!text(shot.production.runId) || !text(shot.production.shotId)))
      ) {
        throw coded("canvas_consent_invalid: production link", "canvas_consent_invalid", "invalid");
      }
      const runIds: string[] = [];
      try {
        for (const shot of input.shots) {
          const runId = canvasRunIdFor(shot.runRecordId);
          if (repository().read(input.projectId, runId))
            throw coded(`canvas_consent_duplicate: ${runId}`, "canvas_consent_duplicate", "duplicate");
          const modelKey = shot.modelKey || "unknown";
          markCanvasRunOpen(projectRoot, runId, shot.nodeId);
          deps.service.createGenerationDraft({
            operationId: runId,
            projectId: input.projectId,
            origin: {
              host: "canvas",
              nodeId: shot.nodeId,
              ...(shot.production
                ? { handOverOf: { runId: text(shot.production.runId), shotId: text(shot.production.shotId) } }
                : {}),
            },
            candidate: canvasCandidate(runId, shot.vendor, modelKey, null, shot.kind, 1),
            policy: canvasPolicy(canvasProviderId(shot.vendor), modelKey),
          });
          consents.set(runId, { projectId: input.projectId, senderId: input.senderId });
          runIds.push(runId);
        }
        recordHandOverBindings({ projectId: input.projectId, shots: input.shots, runIds, executeOn, now });
      } catch (error) {
        // 一镜没开成 / 交接绑不上（出价在两步之间关了）：这一次开的同意全部收回，一镜都不交。
        for (const runId of runIds) withdrawConsent(input.projectId, runId, { outcome: "not_sent" });
        throw error;
      }
      return { runIds };
    },
    /** 任务列表里把排队的这一镜去掉 / 整批 ×：还没交的收回出价，再也交不出去；已经交了的照常跑完。 */
    withdraw(input: {
      projectId: string;
      runRecordIds: readonly string[];
      by: "removed" | "user_closed" | "stopped";
    }): void {
      for (const runRecordId of input.runRecordIds)
        withdrawConsent(input.projectId, canvasRunIdFor(runRecordId), { outcome: "withdrawn", by: input.by });
    },
    /** 主进程按画布 Run 号收回（Agent 那一次出价被收回了：交给画布、还没轮到的那几镜）。 */
    withdrawRuns(input: {
      projectId: string;
      canvasRunIds: readonly string[];
      by: "user_closed" | "user_wrote" | "stopped";
    }): void {
      bell.withdrawn(input.projectId, input.canvasRunIds.filter((runId) => withdrawConsent(input.projectId, runId, { outcome: "withdrawn", by: input.by })));
    },
    /** 渲染层「交」：同一次意图（同一个运行记录号）只交一次，之后照 Run 账本回话。 */
    submit: createCanvasShotSubmitter({
      projectRoot: id => {
        const root = deps.resolveProjectRoot(id);
        if (!root) throw coded(`Project is unavailable: ${id}`, "project_unavailable", "project_unavailable");
        return root;
      },
      read: (projectId, runId) => repository().read(projectId, runId),
      submitting, consented: consentedDraft, replay, dispatch,
      withdraw: (projectId, runId) => withdrawConsent(projectId, runId, { outcome: "not_sent" }),
      confirm: resend.confirmsCompleted,
    }),
    /** 渲染层「查」：每一次都经 Run（poll → 出片就 materialize）；没有这个 Run 回 null（旧项目的旧运行记录，照旧路查）。 */
    async poll(input: { projectId: string; runRecordId: string; senderId: number; transient?: boolean }): Promise<CanvasTaskResult | null> {
      const click = canvasRunIdFor(input.runRecordId);
      const direct = repository().read(input.projectId, click);
      const runId = direct?.jobs.length ? click : await attachedCanvasRunId(identity(input.projectId).projectRoot, click);
      if (!(runId === click ? direct : repository().read(input.projectId, runId))) return null;
      if (!input.transient) {
        leases.set(runId, { projectId: input.projectId, senderId: input.senderId, touchedAt: Date.now() });
        bell.reclaimed(input.projectId, runId);
      }
      return pollRun(input.projectId, runId, undefined, Boolean(input.transient));
    },
    /** 渲染层不再等这一笔（点了停）：还在路上的交给观察者收完，钱花了的结果照样进项目；还没交的同意收回。 */
    async release(input: { projectId: string; runRecordId: string }): Promise<void> {
      const click = canvasRunIdFor(input.runRecordId);
      const direct = leases.has(click) || consents.has(click) || repository().read(input.projectId, click)?.jobs.length;
      const runId = direct ? click : await attachedCanvasRunId(identity(input.projectId).projectRoot, click);
      leases.delete(runId);
      consents.delete(runId);
      handOff(input.projectId, runId);
    },
    /** 发起的窗口没了：它在等的每一笔都交给观察者；它在批量卡上同意了、还没交的收回出价。 */
    releaseSender(senderId: number): void {
      resend.dropSender(senderId);
      for (const [runId, lease] of [...leases.entries()]) {
        if (lease.senderId !== senderId) continue;
        leases.delete(runId);
        handOff(lease.projectId, runId);
      }
      for (const [runId, consent] of [...consents.entries()]) {
        if (consent.senderId === senderId) withdrawConsent(consent.projectId, runId, { outcome: "not_sent" });
      }
    },
    /** 打开项目：只看还挂着「没收尾」标记的画布 Run；没人在等的交给观察者，没人会再交的同意收回，收尾了的删标记。 */
    /** Read the same occupancy as admission; rejected renderer records are not Run identities. */
    canvasOpenRuns: (input: { projectId: string; nodeId?: string }) => readCanvasAdmissions(input).filter(entry => entry.reason !== "script_stalled"),
    /** 「我想再发一次」的判定（`decideResend`）和放行结果未知那一笔前的核对（`covers`）。 */
    resend,
    /** 仓库每一次耐久变化（appIntegration 的事件旁路）：交给观察者的那一笔收尾了就摇渲染层。 */
    followRunChange: bell.followRunChange,
    recoverOrphans(projectId: string): void {
      const projectRoot = deps.resolveProjectRoot(projectId);
      if (!projectRoot) return;
      for (const open of openCanvasRuns(projectRoot)) {
        const lease = leases.get(open.runId);
        if (lease && Date.now() - lease.touchedAt < LEASE_MS) continue;
        handOff(projectId, open.runId);
      }
    },
  };
}

export type CanvasShotRuns = ReturnType<typeof createCanvasShotRuns>;

export {
  consentCanvasShots,
  canvasOpenRuns,
  decideCanvasResend,
  followCanvasShotChange,
  installCanvasShotRuns,
  pollCanvasShot,
  releaseCanvasShot,
  releaseCanvasShotSender,
  submitCanvasShot,
  withdrawCanvasShots,
} from "./canvasShotRunApi";

export function withdrawQueuedHandOvers(run: ProductionRun): void {
  withdrawQueuedHandOversImpl(run);
}
