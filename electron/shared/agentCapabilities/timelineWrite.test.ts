import { describe, expect, it } from "vitest";

import { TIMELINE_TOOLS } from "../timeline/timelineTools";

import { toPublishedJsonSchema } from "./modelVisibleJsonSchema";
import { textLayoutPatchSchema, textLayoutSchema } from "./timelineVisuals";
import {
  TIMELINE_WRITE_CAPABILITY,
  projectTimelineWriteResult,
  timelineWriteResultSchema,
  timelineWriteInputForAlias,
  timelineWritePiInputSchemaForAlias,
} from "./timelineWrite";

describe("timeline.write capability contract", () => {
  it("owns apply and undo as proposal-approved reversible writes", () => {
    expect(TIMELINE_WRITE_CAPABILITY.id).toBe("timeline.write");
    expect(TIMELINE_WRITE_CAPABILITY.effect).toBe("reversible_write");
    expect(TIMELINE_WRITE_CAPABILITY.effectClass).toBe("reversible_local");
    expect([TIMELINE_WRITE_CAPABILITY.aliases.pi, ...TIMELINE_WRITE_CAPABILITY.additionalAliases.pi]).toEqual(["undo", ...Object.keys(TIMELINE_TOOLS)]);
    expect(TIMELINE_WRITE_CAPABILITY.additionalAliases.method).toEqual(["undo_timeline_edit"]);
  });

  it("derives the operation from the alias and keeps transport authority out of Pi input", () => {
    const apply = {
      planId: "plan-a",
      baseRevision: "deadbeef",
      summary: "Move a clip",
      operations: [{ kind: "move", clipId: "clip-a", startFrame: 24 }],
    };
    // 模型面名字在工具表里；契约的 operation 词表是方法名，lane 经 laneVerbTransport 翻过来。
    expect(timelineWriteInputForAlias("apply_edit_plan", apply)).toEqual({ operation: "apply_edit_plan", ...apply });
    expect(
      timelineWriteInputForAlias("undo_timeline_edit", {
        changeId: "timeline:v1:receipt-a",
        expectedRevision: "cafebabe",
      }),
    ).toEqual({
      operation: "undo_timeline_edit",
      changeId: "timeline:v1:receipt-a",
      expectedRevision: "cafebabe",
    });
    expect(
      timelineWritePiInputSchemaForAlias("undo_timeline_edit")?.safeParse({
        changeId: "timeline:v1:receipt-a",
        expectedRevision: "cafebabe",
        actionHash: "forged",
      }).success,
    ).toBe(false);
  });

  it("publishes the same text position description when editing just one coordinate", () => {
    const position = { x: 0 };
    expect(textLayoutPatchSchema.parse({ position })).toEqual({ position });
    expect(textLayoutPatchSchema.safeParse({ position: {} }).success).toBe(false);
    expect(toPublishedJsonSchema(textLayoutPatchSchema)).toMatchObject({
      properties: { position: { description: textLayoutSchema.shape.position.description } },
    });
  });

  it("rejects old undo keys even alongside a valid receipt", () => {
    for (const fields of [{}, { changeId: "timeline:v1:r" }]) {
      expect(() => timelineWriteInputForAlias("undo_timeline_edit", {
        ...fields, undoToken: "obsolete", expectedRevision: "rev",
      })).toThrow();
    }
  });

  it("exposes only strict scalar write receipts for the matching operation", () => {
    const result = {
      operation: "apply_edit_plan" as const,
      ok: true,
      revision: "cafebabe",
      applied: true,
      replayed: false,
      changeId: "timeline:v1:receipt-a",
    };
    expect(projectTimelineWriteResult(result, "apply_edit_plan")).toEqual(result);
    expect(timelineWriteResultSchema.safeParse({ ...result, timeline: { url: "file:///private.mp4" } }).success)
      .toBe(false);
    expect(timelineWriteResultSchema.safeParse({ ...result, path: "/private/project" }).success).toBe(false);
    expect(() => projectTimelineWriteResult({
      operation: "undo_timeline_edit",
      ok: true,
      undone: true,
      revision: "deadbeef",
    }, "apply_edit_plan")).toThrow("timeline operation mismatch");
  });
});
