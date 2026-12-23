import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { agentToolFailedProps } from "../../telemetry/agentToolFailureTelemetry";
import { hasAgentToolFailedKeys } from "../../telemetry/telemetryEvents";
import { laneFailureFromDecision } from "./laneFailureFromDecision";
import { laneToolFailureToRpc, laneToolPublicFailure, renderLaneToolFailure } from "./laneToolContract";
import { laneToolFailureOf } from "./laneToolFailureEnvelope";
import { TIMELINE_FAILURE_CAUSES, timelineFailureRecordFrom } from "./timelineFailureRecord";

const failed = (toolName: string) => laneFailureFromDecision({
  toolName, code: "capability_execution_failed", message: "rejected", fallbackCode: "capability_execution_failed", nextAction: "Read again.",
  args: { operations: [{ kind: "trim" }, { kind: "move", clipId: "clip-secret" }] },
  diagnostics: [{ code: "move_overlap", path: "operations.1", message: "overlap", operationIndex: 1 }],
});

describe("edit_timeline 的失败记录", () => {
  it("记下哪种操作和真正的原因，遥测不再落成那个共用码", () => {
    const failure = failed("edit_timeline");
    expect(failure.record).toEqual({ operation: "move", cause: "move_overlap" });
    const stored = laneToolFailureOf({ laneFailure: laneToolPublicFailure(failure) }) ?? laneToolFailureOf(laneToolPublicFailure(failure));
    expect(stored?.record).toEqual(failure.record);
    const props = agentToolFailedProps({ toolName: "edit_timeline", code: failure.code, attempt: 1, breakerTripped: false, record: failure.record }, {});
    expect(props).toMatchObject({ failureCode: "move_overlap", operation: "move" });
    expect(hasAgentToolFailedKeys(props as unknown as Record<string, unknown>)).toBe(true);
  });

  it("模型和外部客户端看到的公开码与文字不变", () => {
    const failure = failed("edit_timeline");
    const { record: _record, ...withoutRecord } = failure;
    expect(failure.code).toBe("capability_execution_failed");
    expect(renderLaneToolFailure(failure)).toBe(renderLaneToolFailure(withoutRecord));
    expect(laneToolFailureToRpc(failure)).not.toHaveProperty("record");
  });

  it("别的工具不记；表外的字（自由文字、入参）进不去", () => {
    expect(failed("undo").record).toBeUndefined();
    expect(timelineFailureRecordFrom({ operation: "把开场删掉", cause: "用户写的一句话" })).toBeUndefined();
    const props = agentToolFailedProps({
      toolName: "edit_timeline", code: "capability_execution_failed", attempt: 1, breakerTripped: false,
      record: { operation: "clip-secret", cause: "free_text_reason" } as never,
    }, {});
    expect(props.failureCode).toBe("capability_execution_failed");
    expect(props).not.toHaveProperty("operation");
  });

  it("时间轴内核会说出的拒绝码都在词表里", () => {
    const dir = path.resolve(__dirname, "../../../src/workbench/timeline/kernel");
    const codes = readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.includes(".test."))
      .flatMap((name) => [...readFileSync(path.join(dir, name), "utf8")
        .matchAll(/(?:\b(?:refuse|reject|fail|diagnostic)\(|\bcode: )\s*'([a-z]+(?:_[a-z]+)+)'/g)].map((match) => match[1]));
    expect(codes.length).toBeGreaterThan(10);
    expect([...new Set(codes)].filter((code) => !(TIMELINE_FAILURE_CAUSES as readonly string[]).includes(code))).toEqual([]);
  });
});
