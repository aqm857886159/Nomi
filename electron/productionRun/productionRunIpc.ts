import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";

import { originOfUrl } from "../appWindowRegistry";
import { HumanApprovalRequiredError, type ApprovalReceiptAuthority } from "../capabilityCore/approvalReceipt";
import { resendDecisionCovers } from "../capabilityCore/canvasResendDecision";
import { resolveIndexedReferencePreview } from "../capabilityCore/pendingSpendReferences";
import { mainProcessGateApproval } from "../capabilityCore/runOwnedGenerationGateAuthority";
import { assertTrustedSender } from "../ipcSenderGuard";
import { isProductionRunIdentifier } from "../shared/productionRunCommandId";
import { createOfferEndTable } from "../shared/productionOfferEnd";
import { productionGenerationAuthorizationDigest } from "./productionGenerationAuthorization";
import { assertProductionPolicyReady } from "./productionPolicyReadiness";
import { ProductionRunRevisionConflictError, type ProductionRunRepository } from "./productionRunRepository";
import { getProductionRunService, subscribeProductionRunChanges } from "./productionRunRuntime";
import type { ProductionRunService } from "./productionRunService";
import type { CreateProductionRunInput, ProductionGate, ProductionRun, RunCommand } from "./productionRunTypes";

const MAX_GATE_ID_LENGTH = 512;
const RENDERER_COMMAND_TYPES = new Set(["run.status", "run.control", "gate.decide", "artifact.adopt", "artifact.review", "plan.attach", "policy.refresh", "job.reconcile", "job.retry_retrieval", "plan.detach-shot-nodes", "generation.present"]);

/** 标识形状只认中立层那一份（渲染层造命令号用的也是它）：两边各写一份就会各自漂，漂了的命令在这里被拒。 */
function identifier(value: unknown, label: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!isProductionRunIdentifier(normalized)) throw new Error(`Invalid ${label} id`);
  return normalized;
}

/** 门号来自 Run 的持久化记录。这里只限输入形状，归属和待批状态在受信命令入口核对。 */
function gateDecisionId(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid gate id");
  const id = value.trim();
  if (!id || id.length > MAX_GATE_ID_LENGTH) throw new Error("Invalid gate id");
  for (const character of value) {
    const codePoint = character.charCodeAt(0);
    if (codePoint <= 0x1f || codePoint === 0x7f) throw new Error("Invalid gate id");
  }
  return id;
}

/** 收据一经签发就会留痕，先核对封存的门和信封、当前作业及策略。 */
function gateApprovalEnvelope(current: ProductionRun, gate: ProductionGate, nowMs: number) {
  const envelope = gate.authorizationEnvelope;
  const inconsistent = "Generation authorization gate is incomplete or inconsistent";
  if (!envelope) throw new Error(inconsistent);
  const envelopeExpiresMs = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(envelopeExpiresMs)) throw new Error(inconsistent);
  if (nowMs >= envelopeExpiresMs) throw new Error("Production gate has expired");
  let digest: string;
  try {
    digest = productionGenerationAuthorizationDigest(envelope);
  } catch (cause) {
    throw new Error(inconsistent, { cause });
  }
  if (envelope.projectId !== current.projectId || envelope.runId !== current.runId || envelope.gateId !== gate.gateId
    || envelope.expiresAt !== gate.expiresAt || envelope.costScope !== gate.costScope
    || digest !== gate.authorizationDigest || digest !== gate.planHash
    || envelope.jobs.length !== gate.jobIds.length || envelope.jobs.some((job, index) => job.jobId !== gate.jobIds[index])) {
    throw new Error(inconsistent);
  }
  if (!current.generationPlan) throw new Error(inconsistent);
  const jobs = gate.jobIds.map(jobId => {
    const job = current.jobs.find(item => item.jobId === jobId);
    if (!job || job.authorizationDigest !== gate.authorizationDigest) throw new Error(inconsistent);
    return job;
  });
  if (gate.scope === "budget_envelope" && gate.jobIds.length > 0) assertProductionPolicyReady(current.policy, jobs);
  return envelope;
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

function storyboardMetadata(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const metadata: Record<string, unknown> = {};
  for (const key of ["shotId", "ffDesc", "motionDesc", "subtitle", "dialogue", "lfDesc"]) {
    if (typeof raw[key] === "string" && raw[key].trim()) metadata[key] = raw[key].trim();
  }
  const transition = raw.transition;
  const transitionType = transition && typeof transition === "object" && !Array.isArray(transition)
    ? (transition as Record<string, unknown>).type
    : transition;
  if (transitionType === "cut" || transitionType === "dissolve" || transitionType === "fade" || transitionType === "match_cut" || transitionType === "whip_pan") {
    const durationFrames = transition && typeof transition === "object" && !Array.isArray(transition)
      ? (transition as Record<string, unknown>).durationFrames
      : undefined;
    metadata.transition = {
      type: transitionType,
      ...(typeof durationFrames === "number" && Number.isInteger(durationFrames) && durationFrames > 0 ? { durationFrames } : {}),
    };
  }
  if (raw.variationType === "large" || raw.variationType === "medium" || raw.variationType === "small") metadata.variationType = raw.variationType;
  if (typeof raw.camIdx === "number" && Number.isInteger(raw.camIdx) && raw.camIdx >= 0) metadata.camIdx = raw.camIdx;
  if (raw.continuity !== undefined && (typeof raw.continuity === "string" || typeof raw.continuity === "number" || (typeof raw.continuity === "object" && raw.continuity !== null && !Array.isArray(raw.continuity)))) metadata.continuity = raw.continuity;
  return Object.keys(metadata).length ? metadata : undefined;
}

function rendererCommandPayload(type: string, value: unknown): Record<string, unknown> {
  const raw = objectValue(value, "production command payload");
  if (type === "generation.present") {
    if (!Number.isSafeInteger(raw.sourceDocumentRevision) || Number(raw.sourceDocumentRevision) < 0) throw new Error("Invalid source document revision");
    if (!Array.isArray(raw.shotIds) || raw.shotIds.length === 0 || raw.shotIds.length > 256) throw new Error("Invalid generation scope");
    const shotIds = raw.shotIds.map(value => identifier(value, "shot"));
    if (new Set(shotIds).size !== shotIds.length) throw new Error("Duplicate generation scope");
    return { sourceDocumentId: identifier(raw.sourceDocumentId, "source document"), sourceDocumentRevision: Number(raw.sourceDocumentRevision), shotIds };
  }

  if (type === "run.status") {
    return { status: typeof raw.status === "string" ? raw.status.trim() : raw.status };
  }
  if (type === "gate.decide") {
    // B1：方向门批准可带 choiceKey（用户选中的候选）。key 形状受限，非法则丢弃（reducer 再校验属不属该门）。
    const rawChoice = typeof raw.choiceKey === "string" ? raw.choiceKey.trim() : "";
    const choiceKey = /^[A-Za-z0-9._-]{1,40}$/.test(rawChoice) ? rawChoice : undefined;
    return {
      gateId: gateDecisionId(raw.gateId),
      status: typeof raw.status === "string" ? raw.status.trim() : raw.status,
      ...(choiceKey ? { choiceKey } : {}),
    };
  }
  if (type === "plan.attach") {
    const rawBindings = Array.isArray(raw.bindings) ? raw.bindings : [];
    if (rawBindings.length > 128) throw new Error("Too many production bindings");
    const bindings = rawBindings.map((value, index) => {
      const binding = objectValue(value, `production binding ${index}`);
      const model = typeof binding.model === "string" ? binding.model.trim() : "";
      const hasControlCharacter = Array.from(model).some((character) => {
        const codePoint = character.codePointAt(0) ?? 0;
        return codePoint <= 0x1f || codePoint === 0x7f;
      });
      if (!model || model.length > 240 || hasControlCharacter || model.startsWith("/") || model.startsWith("\\") || model.split(/[\\/]+/).includes("..")) {
        throw new Error(`Invalid production binding model ${index}`);
      }
      const metadata = storyboardMetadata(binding.metadata ?? binding);
      return {
        nodeId: identifier(binding.nodeId, "node"),
        provider: identifier(binding.provider, "provider"),
        model,
        stageId: identifier(binding.stageId ?? "generate", "stage"),
        ...(metadata ? { metadata } : {}),
      };
    });
    return {
      artifactId: identifier(raw.artifactId, "artifact"),
      ...(raw.sourceScriptArtifactId !== undefined ? { sourceScriptArtifactId: identifier(raw.sourceScriptArtifactId, "source script artifact") } : {}),
      ...(raw.sourceScriptVersion !== undefined ? { sourceScriptVersion: Number.isInteger(raw.sourceScriptVersion) && Number(raw.sourceScriptVersion) > 0 ? Number(raw.sourceScriptVersion) : (() => { throw new Error("Invalid source script version"); })() } : {}),
      ...(raw.sourceScriptHash !== undefined ? { sourceScriptHash: typeof raw.sourceScriptHash === "string" && raw.sourceScriptHash.trim() && raw.sourceScriptHash.length <= 256 ? raw.sourceScriptHash.trim() : (() => { throw new Error("Invalid source script hash"); })() } : {}),
      bindings,
    };
  }
  if (type === "policy.refresh") return {};
  if (type === "job.reconcile") {
    const outcome = typeof raw.outcome === "string" ? raw.outcome.trim() : "";
    if (outcome !== "found" && outcome !== "not_found" && outcome !== "user_checked_abandon") throw new Error("Invalid production reconciliation outcome");
    return { jobId: identifier(raw.jobId, "job"), outcome };
  }
  // 「已生成但取回失败」→ 重新取回（#975 A2）：只收 jobId。不花钱、不重新提交，所以不需要真人手势章；
  // 准不准（这一镜是不是真在等取回、有没有任务号）由 service 判。
  if (type === "job.retry_retrieval") return { jobId: identifier(raw.jobId, "job") };
  // A4 暂停/继续/取消。合法性（当前状态允不允许这个动作）由 applyRunControl 判，这里只管形状。
  if (type === "run.control") {
    const action = typeof raw.action === "string" ? raw.action.trim() : "";
    if (!["pause", "resume", "cancel"].includes(action)) throw new Error("Invalid production control action");
    return { action };
  }
  // P4 S5：用户把这些占位节点从画布删掉（整批 Cmd+Z / 手动删）→ Run 记 detached（撤销事实优先，恢复不复活）。
  // 渲染层发起是合法的（这是「用户删了画布节点」的忠实映射）；只收 nodeId 数组，形状受限、上限防滥用。
  if (type === "plan.detach-shot-nodes") {
    const rawNodeIds = Array.isArray(raw.nodeIds) ? raw.nodeIds : [];
    if (rawNodeIds.length > 256) throw new Error("Too many detached nodes");
    const nodeIds = rawNodeIds.map((value, index) => identifier(value, `node ${index}`));
    return { nodeIds };
  }
  if (type === "artifact.adopt") return { artifactId: identifier(raw.artifactId, "artifact") };
  if (type === "artifact.review") {
    const decision = typeof raw.decision === "string" ? raw.decision.trim() : "";
    if (!["approved", "changes_requested", "rejected"].includes(decision)) throw new Error("Invalid artifact review decision");
    return { artifactId: identifier(raw.artifactId, "artifact"), decision };
  }
  // 白名单里有、这里却没建 payload 的类型必须**响亮地**炸。原先这行是 artifact.adopt 的兜底 return，
  // 于是 run.control 掉进来被当成产物命令，用户在 Nomi 里点取消只会看到「Invalid artifact id」——
  // 暂停/继续/取消从渲染端就没通过（2026-08-18 走查逮到）。默认分支不许再替别人猜形状。
  throw new Error(`Production command payload is not implemented: ${type}`);
}

function createDraftInput(value: unknown): CreateProductionRunInput {
  const raw = objectValue(value, "production draft");
  const playbook = objectValue(raw.playbook, "playbook");
  const origin = objectValue(raw.origin, "origin");
  const rawBrief = raw.brief && typeof raw.brief === 'object' && !Array.isArray(raw.brief) ? raw.brief as Record<string, unknown> : null;
  const goal = typeof rawBrief?.goal === 'string' ? rawBrief.goal.trim() : '';
  const brief = goal ? {
    goal,
    ...(typeof rawBrief?.audience === 'string' && rawBrief.audience.trim() ? { audience: rawBrief.audience.trim() } : {}),
    ...(typeof rawBrief?.channel === 'string' && rawBrief.channel.trim() ? { channel: rawBrief.channel.trim() } : {}),
    ...(typeof rawBrief?.tone === 'string' && rawBrief.tone.trim() ? { tone: rawBrief.tone.trim() } : {}),
    ...(typeof rawBrief?.durationSeconds === 'number' ? { durationSeconds: rawBrief.durationSeconds } : {}),
    ...(Array.isArray(rawBrief?.sellingPoints) ? { sellingPoints: rawBrief.sellingPoints.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean) } : {}),
  } : undefined;
  return {
    projectId: identifier(raw.projectId, "project"),
    playbook: {
      name: identifier(playbook.name, "playbook"),
      version: typeof playbook.version === "string" && playbook.version.trim() ? playbook.version.trim() : "1.0.0",
    },
    origin: {
      host: identifier(origin.host, "origin host"),
      ...(typeof origin.actorId === "string" && origin.actorId.trim() ? { actorId: origin.actorId.trim() } : {}),
    },
    ...(brief ? { brief } : {}),
  };
}

function rendererCommand(value: unknown, now: () => string): RunCommand {
  const raw = objectValue(value, "production command");
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  if (!RENDERER_COMMAND_TYPES.has(type)) throw new Error("Production command is not available to the renderer");
  if (!Number.isInteger(raw.expectedRevision) || Number(raw.expectedRevision) < 0) {
    throw new Error("Invalid production command revision");
  }
  return {
    commandId: identifier(raw.commandId, "command"),
    expectedRevision: Number(raw.expectedRevision),
    type,
    payload: rendererCommandPayload(type, raw.payload),
    issuedAt: typeof raw.issuedAt === "string" && raw.issuedAt.trim() ? raw.issuedAt.trim() : now(),
    // 只由通过 assertTrustedSender 的主窗口命令盖章。封存的生成授权还要由主进程签发收据。
    ...(type === "gate.decide" || type === "job.reconcile" ? { humanGesture: true as const } : {}),
  };
}

function projectRunPayload(value: unknown): { projectId: string; runId: string; raw: Record<string, unknown> } {
  const raw = objectValue(value, "production run request");
  return {
    projectId: identifier(raw.projectId, "project"),
    runId: identifier(raw.runId, "run"),
    raw,
  };
}

export function registerProductionRunIpc(
  repositoryOrService: ProductionRunRepository | ProductionRunService = getProductionRunService(),
  options?: { approvalReceiptAuthority?: ApprovalReceiptAuthority; now?: () => string },
): () => void {
  const service = "command" in repositoryOrService
    ? repositoryOrService
    : null;
  const repository = "command" in repositoryOrService ? repositoryOrService.repository : repositoryOrService;
  const now = options?.now ?? (() => new Date().toISOString());
  const receiptAuthority = options?.approvalReceiptAuthority ?? service?.approvalReceiptAuthority;
  const read = (projectId: string, runId: string) => service ? service.readFull(projectId, runId) : repository.read(projectId, runId);

  function prepareGateDecision(event: IpcMainInvokeEvent, current: ProductionRun, command: RunCommand) {
    const { projectId, runId } = current;
    // 已落盘的命令交回原执行口重放，不能再找待批门或签第二张收据。
    if (repository.readEvents(projectId, runId).some(e => e.commandId === command.commandId)) return;
    const { gateId, status } = command.payload;
    const gate = current.gates.find(item => item.gateId === gateId);
    if (!gate) throw new Error("Invalid gate id");
    if (command.expectedRevision !== current.revision) {
      throw new ProductionRunRevisionConflictError(command.expectedRevision, current.revision);
    }
    if (gate.status !== "waiting") throw new Error("Invalid gate id");
    if (status !== "approved") return;

    // issuedAt 是渲染层记录的点击时间。有效期和收据一律取主进程的这一刻。
    const issuedAt = now();
    const nowMs = Date.parse(issuedAt);
    const expiresMs = Date.parse(gate.expiresAt);
    if (!Number.isFinite(nowMs) || !Number.isFinite(expiresMs) || nowMs >= expiresMs) throw new Error("Production gate has expired");
    if (!gate.authorizationDigest) return;

    const envelope = gateApprovalEnvelope(current, gate, nowMs);
    if (!receiptAuthority) {
      throw new HumanApprovalRequiredError("The main-process approval receipt authority is not assembled for this production service");
    }
    const senderFrame = event.senderFrame;
    const origin = originOfUrl(senderFrame?.url);
    if (!senderFrame || !origin) throw new HumanApprovalRequiredError();
    const { payload } = mainProcessGateApproval({
      receipts: receiptAuthority,
      decision: {
        kind: "gesture", webContentsId: event.sender.id,
        frameId: senderFrame.routingId, origin,
      },
      lease: {
        projectId: envelope.projectId, immutableProjectUuid: envelope.immutableProjectUuid,
        projectGeneration: envelope.projectGeneration, revocationEpoch: 0,
      },
      operationId: runId,
      authorization: { envelope, authorizationDigest: gate.authorizationDigest },
      display: {
        model: [...new Set(envelope.jobs.map(job => job.modelId))].join(", ").slice(0, 160),
        shotSummary: envelope.jobs.map(job => job.shotId).join(", ").slice(0, 160),
      },
      commandPrefix: "task-center-gate",
      issuedAt,
    });
    const { receiptId, authorizationDigest, projectRevision } = payload;
    command.payload = { ...command.payload, receiptId, authorizationDigest, projectRevision };
  }

  const offerEnds = createOfferEndTable((projectId, runId) => repository.read(projectId, runId));
  const stopFollowing = subscribeProductionRunChanges(offerEnds.follow);
  const subscriptions = new Map<WebContents, Map<string, () => void>>();
  ipcMain.handle("nomi:production-runs:list", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const raw = objectValue(payload, "production run list request");
    return repository.list(identifier(raw.projectId, "project"));
  });
  ipcMain.handle("nomi:production-runs:read", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { projectId, runId } = projectRunPayload(payload);
    const run = read(projectId, runId);
    if (run && run.projectId !== projectId) throw new Error("Production run project mismatch");
    if (!run?.generationPlan) return run;
    const references=run.generationPlan.shots?.length ? run.generationPlan.shots.flatMap(shot=>shot.candidate.references) : run.generationPlan.candidate.references;
    const ends = offerEnds.of(run);
    const projected = ends.length ? { ...run, offerEnds: ends } : run;
    return references.length ? {...projected,storyboardReferenceUrls:Object.fromEntries(references.map(reference=>[reference.assetId,resolveIndexedReferencePreview(projectId,reference)]))} : projected;
  });
  ipcMain.handle("nomi:production-runs:create-draft", async (event, payload: unknown) => {
    assertTrustedSender(event);
    return service ? service.createDraft(createDraftInput(payload)) : repository.create(createDraftInput(payload));
  });
  ipcMain.handle("nomi:production-runs:command", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { projectId, runId, raw } = projectRunPayload(payload);
    const command = rendererCommand(raw.command, now);
    // 放行一笔结果未知的作业（可能再扣一次钱）：只认主进程这一次重发判定列出的那一笔，渲染层多报一笔就拒。
    if (command.type === "job.reconcile" && command.payload.outcome === "user_checked_abandon") {
      const commandPayload = objectValue(objectValue(raw.command, "production command").payload, "production command payload");
      const decisionId = typeof commandPayload.resendDecisionId === "string" ? commandPayload.resendDecisionId : undefined;
      if (!resendDecisionCovers(decisionId, { projectId, senderId: event.sender.id, runId, jobId: String(command.payload.jobId) })) {
        throw new Error("Release is not covered by a resend decision");
      }
    }
    const current = read(projectId, runId);
    if (!current) throw new Error(`Production run not found: ${runId}`);
    if (current.projectId !== projectId) throw new Error("Production run project mismatch");
    if (current.runId !== runId) throw new Error("Production run id mismatch");
    if (command.type === "gate.decide") prepareGateDecision(event, current, command);
    if (command.type === "generation.present") {
      const source = current.origin.sourceDocument;
      if (current.origin.host !== "nomi"
        || !source || command.payload.sourceDocumentId !== source.documentId
        || command.payload.sourceDocumentRevision !== source.revision) throw new Error("Storyboard source mismatch");
      // The normal repository CAS and scope reducer arbitrate any subsequent change.
      // This exposes a pending card; approval remains exclusively in the spend boundary.
    }
    return service ? service.command(projectId, runId, command) : repository.execute(projectId, runId, command);
  });
  ipcMain.handle("nomi:production-runs:materialize-storyboard", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { projectId, runId, raw } = projectRunPayload(payload);
    if (!read(projectId, runId)) throw new Error(`Production run not found: ${runId}`);
    const artifactId = identifier(raw.artifactId, "artifact");
    const expectedVersion = Number(raw.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) throw new Error("Invalid storyboard artifact version");
    if (!service) throw new Error("Storyboard materialization requires the production service");
    return service.materializeStoryboard({ projectId, runId, artifactId, expectedVersion });
  });
  ipcMain.handle("nomi:production-runs:events", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { projectId, runId, raw } = projectRunPayload(payload);
    if (!read(projectId, runId)) throw new Error(`Production run not found: ${runId}`);
    const cursor = raw.afterCursor === undefined ? 0 : Number(raw.afterCursor);
    if (!Number.isInteger(cursor) || cursor < 0) throw new Error("Invalid production event cursor");
    return service ? service.readEvents(projectId, runId, cursor, 0).then((value) => value.events) : repository.readEvents(projectId, runId, cursor);
  });
  ipcMain.handle("nomi:production-runs:subscribe", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const raw = objectValue(payload, "production run subscription");
    const projectId = identifier(raw.projectId, "project");
    if (typeof raw.enabled !== "boolean") throw new Error("Invalid production run subscription");
    const { sender } = event;
    const projects = subscriptions.get(sender) ?? new Map<string, () => void>();
    if (!raw.enabled) return projects.get(projectId)?.();
    if (projects.has(projectId)) return;
    const unsubscribe = repository.onListChange(change => {
      const target = change.type === "deleted" ? change : change.summary;
      if (target.projectId !== projectId || sender.isDestroyed()) return;
      assertTrustedSender({ sender, senderFrame: sender.mainFrame });
      sender.send("nomi:production-runs:changed", change);
    });
    const stop = () => {
      unsubscribe();
      projects.delete(projectId);
      if (!projects.size) subscriptions.delete(sender);
      sender.removeListener("destroyed", stop);
    };
    projects.set(projectId, stop);
    subscriptions.set(sender, projects);
    sender.once("destroyed", stop);
  });
  return () => {
    stopFollowing();
    for (const projects of subscriptions.values()) for (const stop of projects.values()) stop();
  };
}
