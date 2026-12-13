import type { RuntimeToolCall, RuntimeToolDecision } from "../shared/agentCapabilities/transportContracts";
import {
  TRANSCRIPT_READ_ALIASES,
  projectTranscriptReadResult,
  transcriptReadInputForAlias,
  transcriptReadSemanticInputSchema,
  type TranscriptReadInput,
  type TranscriptReadResult,
} from "../shared/agentCapabilities/transcriptRead";
import { findTranscript, readTranscript, TranscriptServiceError } from "../video/understanding";
import { RpcError } from "./rpcError";

export type PiTranscriptReadTransportAdapter = Readonly<{
  tryExecute(call: RuntimeToolCall, signal: AbortSignal): Promise<RuntimeToolDecision | null>;
  dispose(): void;
}>;

function failure(code: string, message = code): Extract<RuntimeToolDecision, { ok: false }> {
  return { ok: false, code, message };
}

/**
 * Single execution core shared by Internal Lane and External MCP `transcript.read` transports.
 */
export function executeTranscriptReadCapability(
  projectId: string,
  input: TranscriptReadInput,
): TranscriptReadResult {
  if (input.operation === "read_transcript") {
    return projectTranscriptReadResult(
      "read_transcript",
      readTranscript({
        projectId,
        sourceAssetId: input.sourceAssetId,
        fromFrame: input.fromFrame,
        toFrame: input.toFrame,
        maxSegments: input.maxSegments,
      }),
    );
  }
  return projectTranscriptReadResult(
    "find_transcript",
    findTranscript({
      projectId,
      query: input.query,
      sourceAssetId: input.sourceAssetId,
      maxMatches: input.maxMatches,
    }),
  );
}

/**
 * MCP dispatcher entry for `transcript.read`: strips transport lease/projectId envelope and enforces
 * canonical Zod validation + structured `RpcError` mapping before calling `executeTranscriptReadCapability`.
 */
export function dispatchTranscriptRead(
  projectId: string,
  params: Record<string, unknown>,
): TranscriptReadResult {
  const { leaseHandle: _leaseHandle, projectId: _projectId, ...semanticParams } = params;
  const parsed = transcriptReadSemanticInputSchema.safeParse(semanticParams);
  if (!parsed.success) {
    throw new RpcError(parsed.error.issues.map((i) => i.message).join("; ") || "Invalid transcript.read input", 400, {
      code: "capability_input_invalid",
      nextAction: "Provide valid operation (read_transcript or find_transcript) and parameters",
      capability: "transcript.read" as never,
    });
  }
  try {
    return executeTranscriptReadCapability(projectId, parsed.data);
  } catch (error) {
    if (error instanceof TranscriptServiceError) {
      const code =
        error.code === "asset_not_found"
          ? "capability_target_stale"
          : error.code === "cancelled"
            ? "capability_cancelled"
            : error.code === "invalid_range" || error.code === "invalid_query" || error.code === "ambiguous_asset"
              ? "capability_input_invalid"
              : "capability_execution_failed";
      throw new RpcError(error.message, error.code === "asset_not_found" ? 404 : 400, {
        code,
        capability: "transcript.read" as never,
        details: { reasonCode: error.code },
      });
    }
    throw error;
  }
}

export function createPiTranscriptReadTransportAdapter(projectId: string): PiTranscriptReadTransportAdapter {
  let disposed = false;

  return Object.freeze({
    async tryExecute(call, signal) {
      if (disposed) return failure("capability_surface_unavailable");
      if (signal.aborted) return failure("capability_cancelled");
      if (call.toolName !== TRANSCRIPT_READ_ALIASES.read && call.toolName !== TRANSCRIPT_READ_ALIASES.find) {
        return null;
      }

      let semanticInput: TranscriptReadInput | undefined;
      try {
        semanticInput = transcriptReadInputForAlias(call.toolName, call.args);
      } catch (error) {
        return failure(
          "capability_input_invalid",
          error instanceof Error ? error.message : String(error),
        );
      }
      if (!semanticInput) return null;

      try {
        const result = executeTranscriptReadCapability(projectId, semanticInput);
        return { ok: true, result, silent: true };
      } catch (error) {
        if (error instanceof TranscriptServiceError) {
          return failure(error.code, error.message);
        }
        return failure(
          "transcript_read_failed",
          error instanceof Error ? error.message : String(error),
        );
      }
    },
    dispose() {
      disposed = true;
    },
  });
}
