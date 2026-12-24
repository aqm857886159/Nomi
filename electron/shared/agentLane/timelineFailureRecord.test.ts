import { describe, expect, it } from "vitest";

import { agentToolFailedProps } from "../../telemetry/agentToolFailureTelemetry";
import { isTelemetryProps } from "../../telemetry/telemetryEvents";
import { laneFailureFromDecision } from "./laneFailureFromDecision";
import { laneToolFailureToRpc, laneToolPublicFailure, renderLaneToolFailure } from "./laneToolContract";
import { laneToolFailureOf } from "./laneToolFailureEnvelope";
import { timelineFailureRecordFrom } from "./timelineFailureRecord";

const failed = (toolName: string) => laneFailureFromDecision({
  toolName, code: "capability_execution_failed", message: "rejected", fallbackCode: "capability_execution_failed", nextAction: "Read again.",
  args: { items: [{ clipId: "clip-a", durationFrames: 30 }, { clipId: "clip-secret", gainDb: -3 }] },
  diagnostics: [{ code: "clip_not_found", path: "operations.1", message: "missing", operationIndex: 1 }],
});

describe("改时间轴的失败记录", () => {
  it("记下它写的那一处转成了哪种操作、真正的原因，遥测不再落成那个共用码", () => {
    const failure = failed("set_clip_properties");
    expect(failure.record).toEqual({ operation: "clip-audio", cause: "clip_not_found" });
    const stored = laneToolFailureOf({ failure: laneToolPublicFailure(failure) });
    expect(stored?.record).toEqual(failure.record);
    const props = agentToolFailedProps({ toolName: "set_clip_properties", code: failure.code, attempt: 1, breakerTripped: false, record: failure.record }, {});
    expect(props).toMatchObject({ failureCode: "clip_not_found", operation: "clip-audio" });
    expect(isTelemetryProps(props, "agent.tool.failed")).toBe(true);
  });

  it("模型和外部客户端看到的公开码与文字不变", () => {
    const failure = failed("set_clip_properties");
    const { record: _record, ...withoutRecord } = failure;
    expect(failure.code).toBe("capability_execution_failed");
    expect(renderLaneToolFailure(failure)).toBe(renderLaneToolFailure(withoutRecord));
    expect(laneToolFailureToRpc(failure)).not.toHaveProperty("record");
  });

  it("别的工具不记；表外的字（自由文字、入参）进不去", () => {
    expect(failed("undo").record).toBeUndefined();
    expect(timelineFailureRecordFrom({ operation: "把开场删掉", cause: "用户写的一句话" })).toBeUndefined();
    const props = agentToolFailedProps({
      toolName: "set_clip_properties", code: "capability_execution_failed", attempt: 1, breakerTripped: false,
      record: { operation: "clip-secret", cause: "free_text_reason" } as never,
    }, {});
    expect(props.failureCode).toBe("capability_execution_failed");
    expect(props).not.toHaveProperty("operation");
  });

  it("操作表里新加的原因不用另外登记，失败记录就认得", () => {
    expect(timelineFailureRecordFrom({ operation: "place", cause: "source_not_ready" })).toEqual({ operation: "place", cause: "source_not_ready" });
    expect(timelineFailureRecordFrom({ cause: "undo_stale_revision" })).toEqual({ cause: "undo_stale_revision" });
  });
});
