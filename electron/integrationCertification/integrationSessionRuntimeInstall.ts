/**
 * 主进程把「接入会话服务」装配起来的那一处，也是它唯一的装配处。
 *
 * 为什么单独一个文件：两样运行时能力（获批 Run 的 runTask / fetchTaskResult）
 * 是 ComfyUI 认证的**必需依赖**，而不是可选增强。2026-09-11 的真机矩阵实锤：
 * `registerIntegrationSessionIpc()` 不传 service → 单例零参构造 → 两样全 undefined
 * → 导入的工作流永远晋级不了 → ComfyUI 实例永远「未启用」→ 画布上零个 ComfyUI 模型。
 * 把装配收在这里，每个进程入口就只剩一条路可走（R28：防线建在最早能拦住的那层）。
 *
 * **Nomi 有三个会用到它的主进程入口**，三个都必须装，缺一个那个进程就整条接入链不可用：
 *   1. GUI（electron/main.ts 的 registerIpc）
 *   2. 打包的 MCP stdio server（electron/capabilityCore/mcpStdioServer.ts）——headless 时
 *      凭据页是密钥的唯一入口，它内部就取这个服务
 *   3. 一次性 CLI host（electron/capabilityCore/host.ts）——dispatch 的 integration.* 全经过它
 * 这条「三个入口都要装」由 integrationSessionRuntimeInstall.test.ts 的结构断言守着。
 *
 * 根因合同：docs/fixes/2026-09-11-comfyui-certification-wiring.root-cause.json
 */
import path from "node:path";
import { isJsonRecord } from "../jsonUtils";
import { isDeepStrictEqual } from "node:util";
import { appIntent, claimAppTask } from "../productionRun/appOrder";
import { capabilityCoreDir } from "../capabilityCore/security";
import { readCatalog } from "../catalog/catalogStore";
import { decryptStoredApiKeyRecord } from "../catalog/secrets";
import { candidateRevisionId } from "../catalog/stagedVendorIdentity";
import type { ProfileKind } from "../catalog/types";
import { parseComfyApiWorkflow } from "../catalog/comfyuiWorkflowImport";
import { promoteCertifiedComfyCandidate, resolveComfyStagedCandidate } from "../catalog/comfyuiCandidateLifecycle";
import { cancelComfyuiPrompt } from "../comfyuiProgressSocket";
import { comfyWorkflowBilling, fetchComfyuiObjectInfoIndex } from "../comfyuiObjectInfo";
import { runComfyCandidateTest } from "../tasks/comfyCandidateTest";
import { isLocalQueryBlockedRaw } from "../tasks/taskAdmission";
import { endedBeforeAcceptance } from "../shared/productionSubmissionActions";
import { resolvedVendorLineageRoot } from "../shared/vendorLineage";
import { buildComfyCertificationFixtureParams } from "../shared/comfyCertificationFixtures";
import { ComfyTaskFailedError } from "./comfyuiConnector";
import { comfyHistoryOf, comfyOrigin, observeComfyPrompt, ComfyHistoryUndeterminedError, ComfyPromptNotFoundError, ComfyRecoveryConnectionChangedError } from "./integrationSessionComfyHistory";
import { findStagedComfyVendor, planComfySourceVendorKey } from "./comfySourceVendor";
import { enqueueIntegrationHandoff, retireIntegrationHandoffs } from "./handoffQueue";
import { certificationModeOperationKey } from "./modeIdentity";
import { OperationLedger } from "./operationLedger";
import { sessionVendorKey } from "./sessionVendorKey";
import { getConnectionCertificationService, type ConnectionCertificationService } from "./service";
import { hasComfyOutputEvidence, hasObservedComfyCompletion, type ComfyCertificationRuntime } from "./types";
import type { ComfyHistoryEvidence } from "../catalog/comfyuiLocal";
import {
  IntegrationSessionService,
  installRuntimeIntegrationSessionService,
  type IntegrationSession,
  type IntegrationSessionDependencies,
} from "./integrationSession";

/** Runtime wiring used by both GUI RPC and packaged stdio. Keeps secrets in main and
 * injects the same certification/handoff boundaries into every transport. */
export function createRuntimeIntegrationSessionService(
  input: ComfyCertificationRuntime & {
    certification?: ConnectionCertificationService;
    enqueueHandoff?: IntegrationSessionDependencies["enqueueHandoff"];
    save?: IntegrationSessionDependencies["save"];
    filePath?: string;
    now?: () => string;
    comfyOperationLedger?: IntegrationSessionDependencies["comfyOperationLedger"];
  },
): IntegrationSessionService {
  const certification = input.certification || getConnectionCertificationService();
  // Construct one ledger instance for both the service and its Comfy callback.
  // Capturing the raw optional dependency here would silently disable the
  // submission callback whenever the runtime used the default ledger.
  const comfyOperationLedger =
    input.comfyOperationLedger ||
    new OperationLedger(path.join(capabilityCoreDir(), "integration-comfy-operations.json"));
  const resolveCredential = (session: IntegrationSession): string | undefined => {
    if (session.kind !== "http-api-provider" || !session.config.baseUrl) return undefined;
    const catalog = readCatalog();
    const vendorKey = sessionVendorKey(session, catalog.vendors);
    return vendorKey ? decryptStoredApiKeyRecord(catalog.apiKeysByVendor[vendorKey]) || undefined : undefined;
  };
  const { runTask: submitCandidate } = input;
  const fetchTaskResult = input.fetchTaskResult;
  const recordComfyOutputEvidence = (runId: string, remoteTaskId: string, comfyEvidence: ComfyHistoryEvidence) => {
    const current = comfyOperationLedger.getByRunId(runId);
    if (!current || current.remoteTaskId !== remoteTaskId || hasObservedComfyCompletion(current)
      || (comfyEvidence === "output_seen" && hasComfyOutputEvidence(current))
      || (current.submissionState !== "submitted" && current.submissionState !== "unknown")) return;
    comfyOperationLedger.markReconciled(runId, {
      operationKey: current.operationKey, remoteTaskId, expectedRevision: current.revision, comfyEvidence,
      now: (input.now || (() => new Date().toISOString()))(),
    });
  };
  const reconcileComfy: NonNullable<IntegrationSessionDependencies["reconcileComfy"]> = async (session, operation, remoteTaskId) => {
    const modelKey = String(session.config.modelKey || "").trim();
    if (!modelKey) throw new Error("comfy_recovery_model_missing");
    const history = comfyHistoryOf(session.config.baseUrl);
    const result = await observeComfyPrompt(session.config.baseUrl, remoteTaskId, history);
    if (result.status === "failed") {
      if (hasComfyOutputEvidence(comfyOperationLedger.getByRunId(operation.runId))) {
        throw new ComfyHistoryUndeterminedError("comfy_history_conflicts_with_observed_output");
      }
      throw new ComfyTaskFailedError(result.error || "comfy_task_failed");
    }
    if (result.evidence) recordComfyOutputEvidence(operation.runId, remoteTaskId, result.evidence);
    const source = readCatalog().vendors.find((vendor) => vendor.key === operation.lineageRootVendorKey);
    if (!source || comfyOrigin(source.baseUrlHint ?? undefined).baseUrl !== comfyOrigin(session.config.baseUrl).baseUrl) {
      throw new ComfyRecoveryConnectionChangedError("comfy_previous_connection_changed");
    }
    if (result.notFound) throw new ComfyPromptNotFoundError("comfy_prompt_not_found");
    const certification = input.certification || getConnectionCertificationService();
    const receipt = appIntent([operation.runId], operation.runId).read();
    const submittedVendor = receipt?.acceptance?.vendorKey ?? receipt?.request?.vendor;
    const stagedVendor = findStagedComfyVendor(session.config, modelKey, operation.lineageRootVendorKey, submittedVendor);
    const revisionId = stagedVendor && candidateRevisionId(stagedVendor.meta);
    if (!revisionId) throw new Error("comfy_staged_revision_missing");
    const sourceVendorKey = stagedVendor.key;
    const analyzed = await certification.analyzeComfyWorkflow(
      session.config.workflow,
      sourceVendorKey,
    );
    if (!analyzed.ok) throw new Error("comfy_workflow_unresolved");
    const workflow = {
      workflowText: analyzed.convertedText || String(session.config.workflow || ""),
      binding: session.config.workflowBinding || analyzed.analysis.suggested,
      vendorKey: sourceVendorKey,
      modelKey,
      labelZh: session.config.name,
      ...(session.config.workflowEnumOptions ? { enumOptions: session.config.workflowEnumOptions } : {}),
      ...(session.config.uiWorkflow || analyzed.sourceWorkflowText
        ? { uiWorkflowText: session.config.uiWorkflow || analyzed.sourceWorkflowText }
        : {}),
    };
    const prepared = certification.prepareComfyWorkflow(workflow);
    const candidate = resolveComfyStagedCandidate({ revisionId, modelKey, taskKind: prepared.imported.taskKind });
    const { create } = candidate.mapping;
    const expected = prepared.mapping.create;
    if (!isJsonRecord(expected) || !isDeepStrictEqual(create.body, expected.body) || !isDeepStrictEqual(create.defaultParams, expected.defaultParams)) {
      throw new Error("comfy_staged_workflow_changed");
    }
    await certification.reconcileComfyProduction(
      prepared,
      remoteTaskId,
      {
        media: {},
        ...history,
        readHistory: async () => result,
        expectedKind: prepared.imported.kind,
        promote: async (evidence) => {
          promoteCertifiedComfyCandidate(candidate, evidence);
        },
      },
    );
  };
  const certifyComfy: NonNullable<IntegrationSessionDependencies["certifyComfy"]> = async (session, idempotencyKey, options) => {
    const workflow = session.config.workflow;
    if (!workflow) throw new Error("comfy_workflow_missing");
    const { sourceVendorKey, baseUrl } = planComfySourceVendorKey(session.config);
    const analyzed = await (input.certification || getConnectionCertificationService()).analyzeComfyWorkflow(
      workflow,
      sourceVendorKey,
    );
    if (!analyzed.ok) throw new Error("comfy_workflow_unresolved");
    const apiWorkflow = analyzed.convertedText || workflow;
    // First runs use the known facts from this connection. Retrying an unknown
    // outcome requires stronger evidence from the same endpoint.
    await fetchComfyuiObjectInfoIndex(baseUrl);
    const certification = input.certification || getConnectionCertificationService();
    const stageInput = {
      workflowText: apiWorkflow,
      binding: session.config.workflowBinding || analyzed.analysis.suggested,
      labelZh: session.config.name,
      vendorKey: sourceVendorKey,
      ...(session.config.workflowEnumOptions ? { enumOptions: session.config.workflowEnumOptions } : {}),
      ...(session.config.uiWorkflow || analyzed.sourceWorkflowText
        ? { uiWorkflowText: session.config.uiWorkflow || analyzed.sourceWorkflowText }
        : {}),
    };
    const staged = session.config.modelKey
      ? certification.updateComfyWorkflow({ ...stageInput, modelKey: session.config.modelKey })
      : certification.stageComfyWorkflow(stageInput);
    // Certification must exercise the exact production inputs. Build the
    // normalized binding used by the staged mapping, then inject deterministic
    // per-slot media; an empty request would incorrectly fail image/video
    // workflows in imageEditGuard before /prompt is ever reached.
    const prepared = certification.prepareComfyWorkflow({
      ...stageInput,
      modelKey: staged.modelKey,
    });
    const certificationMedia = buildComfyCertificationFixtureParams({
      vendorKey: staged.vendorKey,
      modelKey: staged.modelKey,
      slots: (prepared.binding.images || []).map((slot) => ({
        paramKey: slot.paramKey,
        label: slot.label,
        mediaKind: slot.mediaKind,
      })),
    });
    const reserved = comfyOperationLedger.getByIdempotencyKey(`${session.id}:${idempotencyKey}`);
    if (reserved?.checkpoint !== "prepared") throw new Error("comfy_reservation_unavailable");
    let operation = reserved;
    const request = {
      kind: staged.taskKind, prompt: "Nomi ComfyUI workflow certification",
      extras: { ...certificationMedia, modelKey: staged.modelKey, modelAlias: staged.modelKey, nodeId: reserved.runId,
        certifyOutput: true, comfyCertificationRevisionId: staged.revisionId, integrationSessionId: session.id },
    };
    const markSubmitting = () => {
      if (session.stage !== "certifying") throw new Error("comfy_session_closed");
      const operationKey = certificationModeOperationKey(staged.modelKey, staged.taskKind as ProfileKind, 1);
      operation = comfyOperationLedger.markSubmitting(operation.runId, {
        operationKey,
        modelKey: staged.modelKey,
        taskKind: staged.taskKind as ProfileKind,
        attempt: 1,
        providerIdempotency: "unknown",
        expectedRevision: operation.revision,
        now: (input.now || (() => new Date().toISOString()))(),
      });
    };
    const recordSubmitted = async (remoteTaskId: string) => {
      const current = comfyOperationLedger.getByRunId(operation.runId);
      if (!current || !["submitting", "unknown"].includes(current.submissionState)) return;
      const receipt = {
        operationKey: current.operationKey,
        remoteTaskId,
        expectedRevision: current.revision,
        now: (input.now || (() => new Date().toISOString()))(),
      };
      operation = current.submissionState === "unknown"
        ? comfyOperationLedger.markReconciled(operation.runId, receipt)
        : comfyOperationLedger.markSubmitted(operation.runId, receipt);
    };
    let task: ReturnType<typeof claimAppTask> | undefined;
    let taskFailed = false;
    const observe = <T extends import("../runtime").TaskResult>(answer: T): T => {
      taskFailed = answer.status === "failed" && !isLocalQueryBlockedRaw(answer.raw);
      return answer;
    };
    const result = await runComfyCandidateTest(
      {
        vendor: staged.vendorKey,
        candidate: { revisionId: staged.revisionId, modelKey: staged.modelKey, taskKind: staged.taskKind },
        request,
      },
      {
        runTask: async (_payload, signal) => {
          task = claimAppTask(reserved.runId, { source: { kind: "certification", ...(options?.locallyConfirmedRetry ? { locallyConfirmedRetry: true } : {}) }, vendor: staged.vendorKey, model: staged.modelKey,
            kind: request.kind, prompt: request.prompt, params: request.extras,
            ...(options?.previousOutcomeUnknown ? { priorOutcomeUnknown: true } : {}) });
          return observe(await task.submit((payload, admission, options) => {
            signal.throwIfAborted();
            markSubmitting();
            return submitCandidate(payload, admission, options);
          }, () => !signal.aborted && session.stage === "certifying") as import("../runtime").TaskResult);
        },
        fetchTaskResult: async (payload) => ({
          vendor: String((payload as { vendor?: unknown }).vendor || staged.vendorKey),
          result: observe((await fetchTaskResult(payload as never,
            (promptId, evidence) => recordComfyOutputEvidence(reserved.runId, promptId, evidence))).result as unknown as import("../runtime").TaskResult),
        }),
        onSubmitted: recordSubmitted,
        signal: options?.signal,
      },
    );
    // 做成了，或对方亲口说没做成（当场拒收、收下后报失败），这一单才算有了结局。断网、超时、说成功却没给东西都还不知道，照旧挂着，不放新的一单。
    const current = comfyOperationLedger.getByRunId(operation.runId);
    const ended = result.ok || (!hasComfyOutputEvidence(current)
      && (taskFailed || (!!task && endedBeforeAcceptance(task.receipt()))));
    if (ended && operation.remoteTaskId) await task?.finish(result.ok ? "succeeded" : "failed");
    if (ended && current && ["submitted", "submitting"].includes(current.submissionState)) {
      comfyOperationLedger.markSettled(operation.runId, {
        operationKey: current.operationKey,
        expectedRevision: current.revision,
        result: { ok: result.ok, taskKind: staged.taskKind as ProfileKind },
        now: (input.now || (() => new Date().toISOString()))(),
      });
    }
    if (!result.ok) throw new Error(result.reasonCode || "comfy_certification_failed");
    // The operation ledger owns the canonical contract digest. The catalog
    // revision remains discoverable through the staged candidate, but must not
    // become a second idempotency identity for the same remote submission.
    return {
      runId: staged.revisionId,
      revisionDigest: reserved.childRunRef.revisionDigest,
      ...(typeof result.remoteTaskId === "string" ? { remoteTaskId: result.remoteTaskId } : {}),
    };
  };
  return new IntegrationSessionService({
    filePath: input.filePath,
    certification,
    enqueueHandoff: input.enqueueHandoff || enqueueIntegrationHandoff,
    retireHandoff: retireIntegrationHandoffs,
    save: input.save,
    now: input.now,
    credentialResolver: resolveCredential,
    certifyComfy,
    comfyOperationLedger,
    reconcileComfy,
    comfyAppPromptId: (session, operation, mode) => {
      const receipt = appIntent([operation.runId], operation.runId).read();
      const order = receipt?.request;
      // App receipts deliberately omit the certification parameters. Its
      // operation id was allocated from this session/start before either send.
      if (receipt?.recordDamage || receipt?.intentId !== operation.runId || receipt.operationId !== operation.runId
        || receipt.attemptId !== "attempt-1" || receipt.accepted !== "accepted"
        || !receipt.taskId || !order || order.model !== mode.modelKey || order.kind !== mode.taskKind) return undefined;
      const origin = comfyOrigin(session.config.baseUrl).baseUrl;
      const accepted = receipt.acceptance;
      if (accepted) {
        return accepted.vendorKey === order.vendor && accepted.modelKey === mode.modelKey
          && accepted.remoteTaskId === receipt.taskId && comfyOrigin(accepted.baseUrl).baseUrl === origin
          ? receipt.taskId : undefined;
      }
      const vendors = readCatalog().vendors;
      const candidate = vendors.find((vendor) => vendor.key === order.vendor);
      return candidate?.baseUrlHint && candidateRevisionId(candidate.meta)
        && resolvedVendorLineageRoot(vendors, candidate.key) === operation.lineageRootVendorKey
        && comfyOrigin(candidate.baseUrlHint).baseUrl === origin ? receipt.taskId : undefined;
    },
    cancelComfy: async (session, promptId) => {
      const result = await cancelComfyuiPrompt(comfyOrigin(session.config.baseUrl).baseUrl, promptId, undefined, { targetedOnly: true });
      return result.ok && result.mode === "targeted";
    },
    comfyBilling: async (session) => {
      try {
        const graph = parseComfyApiWorkflow(session.config.workflow || "");
        const base = comfyOrigin(session.config.baseUrl).baseUrl;
        return comfyWorkflowBilling(base, graph, await fetchComfyuiObjectInfoIndex(base));
      } catch {
        // An unrecognized or unavailable node does not establish a price.
        return "unknown";
      }
    },
  });
}
/** Install the process-wide runtime instance used by RPC, stdio and trusted UI IPC. */
// runtime.ts 很重（模型目录、供应商适配、导出链），装配期不该为了接线把它整个拉进来。
// ESM 模块注册表本身就去重，所以这里和别处各自 import() 拿到的是同一个模块实例。
let runtimeModulePromise: Promise<typeof import("../runtime")> | null = null;
function loadRuntimeModule(): Promise<typeof import("../runtime")> {
  runtimeModulePromise ??= import("../runtime");
  return runtimeModulePromise;
}

/** 交给认证服务的那两样真东西。单独导出是为了能被断言到（缺一样就是 BUG-2 复发）。 */
export function integrationSessionRuntimeDependencies(): ComfyCertificationRuntime {
  return {
    runTask: async (payload, admission, options) => (await loadRuntimeModule()).runTask(payload, admission, options),
    fetchTaskResult: async (payload, onComfyHistoryEvidence) => (await loadRuntimeModule()).fetchTaskResult(payload, undefined, onComfyHistoryEvidence),
  };
}

/**
 * 启动期装配本进程内唯一实例；RPC、stdio、CLI host 与可信 UI IPC 之后拿到的都是这一个。
 *
 * 装完立刻 `resumeInterrupted()`：盘上停在 `certifying`/`committing` 的会话背后没有任何
 * 在飞的 promise（上一个进程带着走了），必须先补偿一遍已过期的、再把周期看门狗挂上，
 * 否则它们会一直停在中间态——那正是 2026-09-11 死锁里「重启 app 才见到失败」的成因。
 */
export function installIntegrationSessionRuntime(): IntegrationSessionService {
  const service = installRuntimeIntegrationSessionService(
    createRuntimeIntegrationSessionService(integrationSessionRuntimeDependencies()),
  );
  service.resumeInterrupted();
  return service;
}
