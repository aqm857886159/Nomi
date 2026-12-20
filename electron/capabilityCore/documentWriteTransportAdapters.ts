import { safeTransportFailure, throwInputInvalid } from "./transportFailure";
import { CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODE_SET } from "../shared/surfacePortBinding";
import type { RuntimeToolCall, RuntimeToolDecision } from "../shared/agentCapabilities/transportContracts";
import {
  DOCUMENT_WRITE_CAPABILITY,
  documentWriteOperationForAlias,
  type DocumentWriteMutation,
} from "../shared/agentCapabilities/documentWrite";
import type { DocumentAnchorRef, PreconditionSet, TargetRef } from "../shared/capabilityTargeting";
import type { CapabilityExecutorRegistry } from "./capabilityExecutorRegistry";
import type { CanvasReadSurfaceRegistry, ProjectSurfaceSession } from "./canvasReadSurfaceRegistry";
import {
  createRendererDocumentWriteVerifiedInvocationFactory,
  type VerifiedCapabilityInvocation,
} from "./verifiedCapabilityInvocation";

export type PreparedDocumentWrite = Readonly<{
  call: RuntimeToolCall;
  invocation: VerifiedCapabilityInvocation<
    DocumentWriteMutation,
    Readonly<{ kind: "document"; documentId: string; anchor: DocumentAnchorRef }>
  >;
}>;

export type PiDocumentWriteTransportAdapter = Readonly<{
  prepare(
    call: RuntimeToolCall,
    input: Readonly<{ documentId: string; target: TargetRef; preconditions: PreconditionSet }>,
    signal: AbortSignal,
  ): Promise<PreparedDocumentWrite | null>;
  execute(prepared: PreparedDocumentWrite, signal: AbortSignal): Promise<RuntimeToolDecision>;
  dispose(): void;
}>;

// C4：放行清单从 owner 派生，不再手抄。这一份以前少了 `capability_target_stale`
// 与 `project_identity_unavailable`（documentRead 那份连 receipt_unresolved 也少——同一张表抄两遍抄出两个数）。
function safeFailure(error: unknown): Extract<RuntimeToolDecision, { ok: false }> {
  return safeTransportFailure(error, { allowedCodes: CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODE_SET, fallbackCode: "capability_execution_failed" });
}

/** Only a document target carries an authorized position for this turn. */
function documentAnchorForTurn(target: TargetRef, documentId: string): DocumentAnchorRef | null {
  if (target.kind !== "document") return null;
  if (target.documentId !== documentId) {
    throwInputInvalid(new Error("target.documentId mismatch"), {
      exactMessage: true,
      detail: "target.documentId does not match the active documentId",
      issues: [{ path: "target.documentId", kind: "invalid", note: "target.documentId does not match the active documentId" }],
    });
  }
  return target.anchor;
}

export function createPiDocumentWriteTransportAdapter(input: Readonly<{
  registry: CanvasReadSurfaceRegistry;
  session: ProjectSurfaceSession;
  requestId: string;
  executor: Pick<CapabilityExecutorRegistry, "execute">;
}>): PiDocumentWriteTransportAdapter {
  const factory = createRendererDocumentWriteVerifiedInvocationFactory({
    registry: input.registry,
    session: input.session,
    requestId: input.requestId,
  });
  let disposed = false;
  return Object.freeze({
    async prepare(call, context, signal) {
      const args = call.args && typeof call.args === "object" ? call.args as Record<string, unknown> : {};
      const operation = documentWriteOperationForAlias(call.toolName);
      if (!operation && call.toolName !== DOCUMENT_WRITE_CAPABILITY.aliases.mcp) return null;
      if (disposed) throw new Error("surface_port_unavailable");
      signal.throwIfAborted();
      const invocation = await factory.mint({
        toolCallId: call.toolCallId,
        documentId: context.documentId,
        anchor: documentAnchorForTurn(context.target, context.documentId),
        preconditions: context.preconditions,
        input: operation ? { operation, content: args.content } : args,
      });
      return Object.freeze({ call, invocation });
    },
    async execute(prepared, signal) {
      if (disposed) return { ok: false, code: "surface_port_unavailable", message: "surface_port_unavailable" };
      try {
        const result = await input.executor.execute(prepared.invocation, { signal });
        return { ok: true, result, silent: true };
      } catch (error) {
        return safeFailure(error);
      }
    },
    dispose() { disposed = true; },
  });
}
