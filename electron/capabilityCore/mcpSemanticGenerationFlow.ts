import { setTimeout as delay } from "node:timers/promises";
import { desktopT } from "../desktopStrings";
import type { DraftCanvasLanding } from "../shared/agentLane/draftCanvasLanding";
import { isOperationTerminal, operationState } from "./mcpOperationResult";
import type { ProgressReporter } from "./mcpProgress";

export type SemanticGenerationFlowDependencies = {
  progress?: ProgressReporter;
  invoke: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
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

/**
 * Non-blocking MCP generation gate (ACP S1 / D2 Step 3 single engine):
 * place draft nodes + reference edges, open the single-owner PendingSpendConfirm card
 * (or hand off under direct-generation policy), and return immediately with `operationId`.
 * Blocking in-tool confirmation waits are intentionally removed so MCP clients never hit tool timeouts.
 */
export async function handleSemanticGenerationGate(
  id: unknown,
  toolName: string,
  args: Record<string, unknown>,
  built: Record<string, unknown>,
  deps: SemanticGenerationFlowDependencies,
  signal?: AbortSignal,
): Promise<void> {
  const presented = await deps.invoke("nomi_present_generation_plan", built, signal);
  const record = presented && typeof presented === "object" && !Array.isArray(presented)
    ? (presented as Record<string, unknown>) : {};
  const operation = record.operation && typeof record.operation === "object" && !Array.isArray(record.operation)
    ? (record.operation as Record<string, unknown>) : undefined;
  const operationId = typeof record.operationId === "string" && record.operationId
    ? record.operationId
    : typeof operation?.operationId === "string" && operation.operationId
      ? operation.operationId
      : typeof built.operationId === "string" ? built.operationId : "";
  const projectId = typeof record.projectId === "string" && record.projectId
    ? record.projectId
    : typeof built.projectId === "string" ? built.projectId : undefined;
  const canvasLanding = record.canvasLanding as DraftCanvasLanding | undefined;
  const shots = Array.isArray(record.shots) ? record.shots : undefined;
  const count = canvasLanding?.state === "placed"
    ? canvasLanding.nodes.length
    : shots?.length ?? 1;
  const spendDecision = record.spendDecision && typeof record.spendDecision === "object"
    ? (record.spendDecision as { decidedBy?: unknown }) : undefined;
  const decidedByPolicy = spendDecision?.decidedBy === "policy:full_auto";
  const locale = deps.locale();
  const text = decidedByPolicy
    ? desktopT("mcp.generation.cardOpenedDirect", { count, operationId }, locale)
    : canvasLanding?.state === "not_placed"
      ? desktopT("mcp.generation.cardOpenedPendingLanding", { count, operationId, reason: canvasLanding.reason }, locale)
      : desktopT("mcp.generation.cardOpened", { count, operationId }, locale);
  const nextAction = decidedByPolicy ? "observe" : "await_user";
  const builtPayload = deps.buildResult(toolName, args, {
    ...record,
    operationId,
    ...(projectId ? { projectId } : {}),
    nextAction,
  });
  const structuredContent = builtPayload.structuredContent && typeof builtPayload.structuredContent === "object"
    ? (builtPayload.structuredContent as Record<string, unknown>) : {};
  const existingOutcome = structuredContent.nomiOutcome && typeof structuredContent.nomiOutcome === "object"
    ? (structuredContent.nomiOutcome as Record<string, unknown>) : {};
  deps.reply(id, {
    ...builtPayload,
    content: [{ type: "text", text }],
    structuredContent: {
      ...structuredContent,
      nomiOutcome: {
        ...existingOutcome,
        operationId,
        ...(projectId ? { projectId } : {}),
        nextAction,
        ...(shots ? { shots } : {}),
        ...(canvasLanding ? { canvasLanding } : {}),
        ...(decidedByPolicy ? { spendDecision: { decidedBy: "policy:full_auto" } } : {}),
      },
    },
  });
}
