import { foreignFailureCode, type LaneFailureCode } from '../shared/agentLane/laneToolContract';
import { desktopT } from "../i18n";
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
import type { ListenResult } from "../shared/localSpeech/listenResult";
import { listenToProjectAsset } from "../video/transcriptListening";
import { RpcError } from "./rpcError";

export type PiTranscriptReadTransportAdapter = Readonly<{
  tryExecute(call: RuntimeToolCall, signal: AbortSignal, onNote?: (text: string) => void): Promise<RuntimeToolDecision | null>;
  dispose(): void;
}>;

function failure(code: LaneFailureCode, message: string = code): Extract<RuntimeToolDecision, { ok: false }> {
  return { ok: false, code, message };
}

export type TranscriptReadContext = Readonly<{
  signal?: AbortSignal;
  onNote?: (text: string) => void;
}>;

/** 没听完时给模型的那句话。「没听过」写在每一句里：没听过就不能说这段没有声音。 */
function notListenedNote(heard: Exclude<ListenResult, { state: "heard" }>): string {
  const lead = "Not listened to yet; do not claim there is no speech.";
  if (heard.state === "listening") return `${lead} Listening now, ${heard.secondsLeft > 0 ? `about ${heard.secondsLeft}s left` : "taking longer than estimated"}${heard.detail ? ` (${heard.detail})` : ""}. Call read_transcript again; do not ask the user to transcribe.`;
  if (heard.state === "paused") return `${lead} Listening is switched off while we repair it. Tell the user exactly this and do not call again or look for another way to transcribe: ${desktopT("feature.paused")}`;
  if (heard.state === "failed") return `${lead} Listening failed: ${heard.reason}`;
  return `${lead} The free on-device speech file is not downloaded: about ${heard.megabytes} MB, roughly ${heard.minutes} min. Ask the user once, then call read_transcript with allowDownload: true.`;
}

/**
 * Single execution core shared by Internal Lane and External MCP `transcript.read` transports.
 * 读一份没听过的素材 = 当场去听（本机、免费），听完接着给稿子。
 */
export async function executeTranscriptReadCapability(
  projectId: string,
  input: TranscriptReadInput,
  context: TranscriptReadContext = {},
): Promise<TranscriptReadResult> {
  if (input.operation === "read_transcript") {
    const query = { projectId, sourceAssetId: input.sourceAssetId, fromFrame: input.fromFrame, toFrame: input.toFrame, maxSegments: input.maxSegments };
    let result = readTranscript(query);
    if (result.status === "untranscribed") {
      const heard = await listenToProjectAsset({
        projectId,
        sourceAssetId: result.sourceAssetId,
        allowDownload: input.allowDownload,
        signal: context.signal,
        onNote: context.onNote,
      });
      result = heard.state === "heard" ? readTranscript(query) : { ...result, note: notListenedNote(heard) };
    }
    return projectTranscriptReadResult("read_transcript", result);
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
export async function dispatchTranscriptRead(
  projectId: string,
  params: Record<string, unknown>,
): Promise<TranscriptReadResult> {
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
    return await executeTranscriptReadCapability(projectId, parsed.data);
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
    async tryExecute(call, signal, onNote) {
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
        const result = await executeTranscriptReadCapability(projectId, semanticInput, { signal, onNote });
        return { ok: true, result, silent: true };
      } catch (error) {
        if (error instanceof TranscriptServiceError) {
          return failure(foreignFailureCode(error.code), error.message);
        }
        return failure(
          "tool_execution_failed",
          error instanceof Error ? error.message : String(error),
        );
      }
    },
    dispose() {
      disposed = true;
    },
  });
}
