// Agent lane · `timeline.read` 的**执行那一半**。
//
// Metadata reads and looking at the film share the verified timeline port.
import {
  timelineObservation, answersPreview, projectTimelineReadResult, splitPreview,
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
      const result: TimelineReadResult = projectTimelineReadResult(await port.read(input, context), input.operation);
      if (result.operation === "preview_timeline") {
        if (!answersPreview(input, result)) throw new Error("timeline preview answers a different range");
        const { metadata, images } = splitPreview(result, port.imageInput?.() !== "unsupported");
        return { ok: true, text: JSON.stringify(metadata), details: metadata, images };
      }
      return { ok: true, text: JSON.stringify(result), observed: timelineObservation(result), details: { operation: input.operation, ...("revision" in result ? { revision: result.revision } : {}) } };
    }),
  );
}
