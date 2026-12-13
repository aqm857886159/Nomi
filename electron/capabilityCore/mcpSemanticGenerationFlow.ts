import { setTimeout as delay } from "node:timers/promises";
import { isOperationTerminal, operationState } from "./mcpOperationResult";
import { stripInternalEnrichFields } from "./mcpResultEnrich";
import type { ProgressReporter } from "./mcpProgress";
import type { GenerationGateChallengeProjection, GenerationGateConfirmation } from "./mcpProtocol";
import { generationDenialOutcome } from "./mcpGateConfirmation";
import { buildToolErrorOutcome } from "./mcpToolErrorResults";

export type SemanticGenerationFlowDependencies = {
  progress?: ProgressReporter;
  invoke: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  requestConfirmation: (challenge: GenerationGateChallengeProjection, signal?: AbortSignal) => Promise<GenerationGateConfirmation>;
  buildResult: (toolName: string, args: Record<string, unknown>, result: unknown) => Record<string, unknown>;
  reply: (id: unknown, result: unknown) => void;
  locale: () => "zh-CN" | "en";
};

/** Only observe the original operation. The deadline bounds even a slow in-flight read. */
export async function waitForOperation(
  initial: unknown, params: Record<string, unknown>, waitMs: unknown,
  deps: Pick<SemanticGenerationFlowDependencies, "invoke" | "progress">, signal?: AbortSignal,
): Promise<unknown> {
  if (typeof waitMs !== "number" || waitMs <= 0 || isOperationTerminal(initial)) return initial;
  const initRecord = initial && typeof initial === "object" && !Array.isArray(initial)
    ? (initial as Record<string, unknown>) : {};
  const initOp = initRecord.operation && typeof initRecord.operation === "object" && !Array.isArray(initRecord.operation)
    ? (initRecord.operation as Record<string, unknown>) : {};
  const projectId = params.projectId ?? initRecord.projectId ?? initOp.projectId;
  const leaseHandle = params.leaseHandle ?? initRecord.leaseHandle;
  const operationId = params.operationId ?? initRecord.operationId ?? initOp.operationId;
  if (!projectId || !operationId) return initial;
  const bound = Math.min(waitMs, 30_000);
  signal?.throwIfAborted();
  const stop = new AbortController();
  const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const timeout = Symbol("wait elapsed");
  const deadline = delay(bound, timeout, { signal: combined });
  // Prevent Node 22 unhandled rejection if aborted before Promise.race attaches a handler.
  void deadline.catch(() => undefined);
  let latest = initial;
  try {
    while (!isOperationTerminal(latest)) {
      combined.throwIfAborted();
      deps.progress?.emit([operationId, operationState(latest)].filter(Boolean).join(" · "));
      const pause = delay(Math.min(750, Math.ceil(bound / 2)), undefined, { signal: combined });
      void pause.catch(() => undefined);
      if (await Promise.race([deadline, pause]) === timeout) break;
      combined.throwIfAborted();
      try {
        const read = deps.invoke("nomi_operation_read", { projectId, leaseHandle, operationId }, combined);
        void read.catch(() => undefined);
        const observed = await Promise.race([deadline, read]);
        if (observed === timeout) break;
        latest = observed;
      } catch (error) {
        if (signal?.aborted) throw error;
        // Never discard an already-submitted operationId/receipt on a transient observation blip:
        // returning latest prevents agents from mistaking a read failure for a failed submit and double-charging.
        break;
      }
    }
    return latest;
  } finally {
    stop.abort();
  }
}

/** Resolve the one server-owned challenge, approve the same Run, then start it. */
export async function handleSemanticGenerationGate(
  id: unknown,
  toolName: string,
  args: Record<string, unknown>,
  built: Record<string, unknown>,
  deps: SemanticGenerationFlowDependencies,
  signal?: AbortSignal,
): Promise<void> {
  const challenge = await deps.invoke("nomi_request_generation_gate", built, signal) as GenerationGateChallengeProjection;
  const { receiptId, receiptToken, decidedBy } = challenge.handoff ?? {};
  const confirmedByPolicy = decidedBy === "policy:full_auto";
  const confirmation: GenerationGateConfirmation =
    typeof receiptId === "string" && receiptId && typeof receiptToken === "string" && receiptToken && confirmedByPolicy
      ? { challengeId: challenge.challengeId, confirmed: confirmedByPolicy, surface: "policy", nextAction: "in_client", receiptId, receiptToken }
      : await deps.requestConfirmation(challenge, signal);
  if (!confirmation.confirmed && confirmation.denial) {
    const denied = generationDenialOutcome(confirmation.denial, deps.locale());
    deps.reply(id, { content: [{ type: "text", text: denied.text }], isError: true, structuredContent: denied.structuredContent });
    return;
  }
  if (!confirmation.confirmed || (!confirmation.receiptId && !confirmation.receiptToken)) {
    deps.reply(id, {
      content: [{ type: "text", text: deps.locale() === "en"
        ? "Not started: confirm this generation in the current client or in the single Nomi fallback card."
        : "未开始：请在当前客户端确认这次生成，或在唯一的 Nomi 兜底卡中确认。" }],
      isError: true,
      structuredContent: { nomiOutcome: { errorCode: "human_approval_required", nextAction: "confirm", capability: "gate_decide" } },
    });
    return;
  }
  const approved = await deps.invoke("nomi_decide_generation_gate", {
    ...built,
    contractHash: typeof challenge.handoff?.contractHash === "string" ? challenge.handoff.contractHash : undefined,
    receiptId: confirmation.receiptId,
    receiptToken: confirmation.receiptToken,
  }, signal);
  const upgradedLeaseHandle = approved && typeof (approved as Record<string, unknown>).leaseHandle === "string"
    ? (approved as Record<string, unknown>).leaseHandle as string
    : typeof built.leaseHandle === "string" ? built.leaseHandle : undefined;
  const startParams = {
    ...built,
    leaseHandle: upgradedLeaseHandle,
    receiptId: confirmation.receiptId,
    receiptToken: confirmation.receiptToken,
  };
  let initial: unknown;
  try {
    initial = await deps.invoke("nomi_start_generation", startParams, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    // The gate already consumed its receipt. A transport failure cannot tell us whether submission ran.
    const locale = deps.locale();
    const { errorCode } = buildToolErrorOutcome(toolName, error, locale).outcome;
    const text = locale === "en"
      ? "Already approved. The receipt was used, but submission could not be verified. Do not approve again. Check this operation before trying to start it again."
      : "本次生成已批准，确认凭证已使用，暂时无法确认是否已提交。不要再次批准。请先核对原任务的状态，再决定是否需要启动。";
    deps.reply(id, {
      content: [{ type: "text", text }],
      isError: true,
      structuredContent: {
        nomiOutcome: {
          errorCode: errorCode ?? "generation_start_failed_after_approval",
          nextAction: "reconcile_or_execute",
          capability: "start_generation",
          ...(typeof built.projectId === "string" ? { projectId: built.projectId } : {}),
          ...(typeof built.operationId === "string" ? { operationId: built.operationId } : {}),
          ...(upgradedLeaseHandle ? { leaseHandle: upgradedLeaseHandle } : {}),
          gateApproved: true,
        },
      },
    });
    return;
  }
  const started = await waitForOperation(initial, startParams, args.waitMs, deps, signal);
  // Return the signed challenge's public display projection for journey/audit consumers, but never the
  // opaque handoff token. This lets a client verify that a multi-shot approval covered the same reference
  // media it is about to submit without turning the transport response into another receipt channel.
  const { handoff: _handoff, ...publicChallenge } = challenge;
  const { receiptToken: _token, ...publicConfirmation } = confirmation;
  const thumbnail = started && typeof started === "object" && "_nomiThumbnail" in started ? started._nomiThumbnail : undefined;
  deps.reply(id, deps.buildResult(toolName, args, {
    challenge: publicChallenge, confirmation: publicConfirmation, approved,
    started: stripInternalEnrichFields(started), ...(thumbnail ? { _nomiThumbnail: thumbnail } : {}),
  }));
}
