import { setTimeout as delay } from "node:timers/promises";
import { isOperationTerminal, operationState } from "./mcpOperationResult";
import { stripInternalEnrichFields } from "./mcpResultEnrich";
import type { ProgressReporter } from "./mcpProgress";
import type { GenerationGateChallengeProjection, GenerationGateConfirmation } from "./mcpProtocol";
import { generationDenialOutcome } from "./mcpGateConfirmation";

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
  const { projectId, leaseHandle, operationId } = params;
  const bound = Math.min(waitMs, 30_000);
  signal?.throwIfAborted();
  const stop = new AbortController();
  const combined = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const timeout = Symbol("wait elapsed");
  const deadline = delay(bound, timeout, { signal: combined });
  let latest = initial;
  try {
    while (!isOperationTerminal(latest)) {
      combined.throwIfAborted();
      deps.progress?.emit([operationId, operationState(latest)].filter(Boolean).join(" · "));
      if (await Promise.race([deadline, delay(Math.min(750, Math.ceil(bound / 2)), undefined, { signal: combined })]) === timeout) break;
      const read = deps.invoke("nomi_operation_read", { projectId, leaseHandle, operationId }, combined);
      const observed = await Promise.race([deadline, read]);
      if (observed === timeout) break;
      latest = observed;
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
  const startParams = {
    ...built,
    leaseHandle: approved && typeof (approved as Record<string, unknown>).leaseHandle === "string"
      ? (approved as Record<string, unknown>).leaseHandle
      : built.leaseHandle,
    receiptId: confirmation.receiptId,
    receiptToken: confirmation.receiptToken,
  };
  const initial = await deps.invoke("nomi_start_generation", startParams, signal);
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
