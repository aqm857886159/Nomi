// Agent lane · `timeline.read` 的**执行那一半**。
//
// Metadata and native frame reads share the verified timeline port.
import {
  projectTimelineReadResult, splitPreview,
  type TimelineReadInput,
  type TimelineReadResult,
} from "../shared/agentCapabilities/timelineRead";
import { specsForCapability } from "../shared/agentCapabilities/modelFacingToolRegistry";
import { toSemanticInput } from "../shared/agentCapabilities/modelFacingTools";
import { bindLaneTool, type LaneToolDescriptor, type LaneToolExecutionContext } from "./laneRuntimePort";

/** Resolve vision support at call time because the active model can change. */
export interface TimelineLanePort {
  imageInput?(): import("../ai/agentUserContent").ImageInputSupport;
  read(input: TimelineReadInput, context: LaneToolExecutionContext): Promise<unknown>;
}

export function createTimelineLaneTools(port: TimelineLanePort): LaneToolDescriptor[] {
  return specsForCapability("timeline.read").map((spec) =>
    bindLaneTool(spec, async (args, context) => {
      // 参数 → 契约 operation 的翻译住在声明上（`verbs/verbSemanticInput.ts`），两个 profile 同一张表。
      const input = toSemanticInput(spec, args as Record<string, unknown>) as TimelineReadInput;
      if (input.operation === "preview_timeline" && port.imageInput?.() === "unsupported") {
        return { ok: false, failure: {
          code: "capability_unsupported", message: "This model cannot receive images.",
          nextAction: "Use read_timeline for metadata or switch to a vision model.",
        } };
      }
      const result: TimelineReadResult = projectTimelineReadResult(await port.read(input, context), input.operation);
      if (result.operation === "preview_timeline") {
        if (input.operation !== result.operation || input.frame !== result.frame) throw new Error("timeline frame mismatch");
        const { metadata, images } = splitPreview(result);
        return { ok: true, text: JSON.stringify(metadata), details: metadata, images };
      }
      return { ok: true, text: JSON.stringify(result), details: { operation: input.operation, ...("revision" in result ? { revision: result.revision } : {}) } };
    }),
  );
}
