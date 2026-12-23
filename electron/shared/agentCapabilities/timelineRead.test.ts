import { describe, expect, it } from "vitest";

import {
  TIMELINE_READ_CAPABILITY,
  answersPreview,
  timelineOperationSchema,
  timelineEditPlanModelSchema,
  timelineEditPlanSchema,
  projectTimelineReadResult,
  timelineReadResultSchema,
  timelineReadInputForAlias,
  timelineReadPiInputSchemaForAlias,
} from "./timelineRead";

describe("timeline.read capability contract", () => {
  it("owns the four strict Pi projections", () => {
    expect(TIMELINE_READ_CAPABILITY.id).toBe("timeline.read");
    expect(TIMELINE_READ_CAPABILITY.effect).toBe("read");
    expect(TIMELINE_READ_CAPABILITY.effectClass).toBe("reversible_local");
    expect(TIMELINE_READ_CAPABILITY.aliases.pi).toBe("read_timeline");
    expect(TIMELINE_READ_CAPABILITY.additionalAliases.pi).toEqual(["preview_timeline"]);
    expect(timelineReadInputForAlias("preview_timeline", {})).toEqual({ operation: "preview_timeline" });
    expect(timelineReadInputForAlias("preview_timeline", { startFrame: 0, endFrame: 9 })).toEqual({ operation: "preview_timeline", startFrame: 0, endFrame: 9 });
    expect(() => timelineReadInputForAlias("preview_timeline", { startFrame: 0 })).toThrow("give both startFrame and endFrame, or neither");
    expect(() => timelineReadInputForAlias("preview_timeline", { frame: 0 })).toThrow();
    expect(TIMELINE_READ_CAPABILITY.additionalAliases.method).toEqual([
      "propose_edit_plan",
    ]);
    expect(timelineReadInputForAlias("read_timeline", {})).toEqual({ operation: "read_timeline" });
    expect(
      timelineReadInputForAlias("inspect_timeline_range", { startFrame: 12, endFrame: 24 }),
    ).toEqual({ operation: "inspect_timeline_range", startFrame: 12, endFrame: 24 });
    expect(timelineReadPiInputSchemaForAlias("read_timeline")?.safeParse({ extra: true }).success).toBe(false);
  });

  it("看成片：收到片尾的算答对，换了一截的不算", () => {
    const answers = (asked: { startFrame?: number; endFrame?: number }, startFrame: number, endFrame: number) =>
      answersPreview({ operation: "preview_timeline", ...asked }, { startFrame, endFrame });
    expect([answers({}, 0, 90), answers({ startFrame: 60, endFrame: 900 }, 60, 90), answers({ startFrame: 900, endFrame: 930 }, 60, 90)]).toEqual([true, true, true]);
    expect([answers({}, 30, 90), answers({ startFrame: 30, endFrame: 60 }, 0, 60), answers({ startFrame: 30, endFrame: 60 }, 30, 90)]).toEqual([false, false, false]);
  });

  it("validates a bounded plan preview without accepting unknown operation fields", () => {
    const schema = timelineReadPiInputSchemaForAlias("propose_edit_plan");
    const plan = {
      planId: "plan-a",
      baseRevision: "deadbeef",
      summary: "Move the second clip",
      operations: [{ kind: "move", clipId: "clip-b", startFrame: 72 }],
    };
    expect(schema?.safeParse(plan).success).toBe(true);
    expect(schema?.safeParse({ ...plan, operations: [{ ...plan.operations[0], hidden: true }] }).success).toBe(false);
    expect(schema?.safeParse({ ...plan, operations: [] }).success).toBe(false);
  });

  it('accepts the transition, text, and audio operation vocabulary with their field guards', () => {
    const schema = timelineReadPiInputSchemaForAlias('propose_edit_plan')
    const base = { planId: 'plan-three-kinds', baseRevision: 'deadbeef', summary: 'Three edits' }
    expect(schema?.safeParse({ ...base, operations: [
      { kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
      { kind: 'clip-audio', clipId: 'a', audio: { gainDb: -6, fadeOutFrames: 15 } },
    ] }).success).toBe(true)
    expect(schema?.safeParse({ ...base, operations: [{ kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b' }] }).success).toBe(false)
    expect(schema?.safeParse({ ...base, operations: [{ kind: 'clip-audio', clipId: 'a', audio: {} }] }).success).toBe(false)
    expect(schema?.safeParse({ ...base, operations: [{ kind: 'text', action: 'time', clipId: 'caption-2', startFrame: 10 }] }).success).toBe(false)
  });

  it('uses the semantic plan directly for publication and keeps all valid remove forms', () => {
    expect(timelineEditPlanModelSchema).toBe(timelineEditPlanSchema)
    for (const ids of [{ clipId: 'a' }, { clipIds: ['b'] }, { clipId: 'a', clipIds: ['b'] }]) {
      const operation = { kind: 'remove', ...ids, ripple: true }
      expect(timelineOperationSchema.parse(operation)).toEqual(operation)
    }
  })

  it('enforces framing and action-specific text fields in nested plans', () => {
    const add = { kind: 'text', action: 'add', id: 'c', text: 'Intro', style: 'title', startFrame: 0, endFrame: 10 }
    const layout = { kind: 'text', action: 'layout', clipId: 'c' }
    const frame = (framing: unknown) => ({ kind: 'clip-framing', clipId: 'v', framing })
    const valid = [
      frame({ fit: 'cover', scale: 0.25, offsetY: -1.2 }), frame({ scale: 4 }),
      { ...layout, action: 'edit', text: 'Updated' }, { ...layout, action: 'style', style: 'caption' },
      { ...layout, action: 'time', startFrame: 0, endFrame: 10 },
      { ...add, sourceNodeId: 'source', position: { x: 0, y: 1 }, scale: 0.2, fontFamily: 'default' },
      { ...layout, fontFamily: 'serif-en' }, { ...layout, scale: 5 }, { ...layout, action: 'remove' },
    ]
    const plan = { planId: 'visual', baseRevision: 'rev', summary: 'Visuals', operations: valid }
    expect(timelineEditPlanModelSchema.parse(plan)).toEqual(plan)
    for (const op of [
      frame({}), frame({ fit: 'stretch' }), frame({ scale: 4.1 }), frame({ offsetX: Infinity }), frame({ y: 0 }),
      layout, { ...layout, scale: 0.19 }, { ...layout, scale: 5.1 }, { ...layout, position: { x: 1.1, y: 0 } },
      { ...layout, position: { y: 0.2 } }, { ...layout, fontFamily: 'Arial, sans-serif' },
      { ...layout, text: 'ignore', scale: 1 }, { ...add, clipId: 'c' }, { ...add, fontFamily: 'Georgia' },
      { ...layout, action: 'style', style: 'title', position: { x: 0, y: 0 } },
      { ...layout, action: 'time', startFrame: 1, endFrame: 5, scale: 1 },
      { ...layout, action: 'edit', text: 'X', id: 'c' }, { ...layout, action: 'remove', fontFamily: 'kaiti' },
      { kind: 'text', action: 'remove' }, { kind: 'add-clip', clipId: 'c' },
    ]) {
      expect(timelineOperationSchema.safeParse(op).success, JSON.stringify(op)).toBe(false)
      expect(timelineEditPlanModelSchema.safeParse({ ...plan, operations: [...valid, op] }).success).toBe(false)
    }
  })

  it("keeps public Timeline results strict and bound to the requested operation", () => {
    const result = {
      operation: "read_timeline" as const,
      revision: "deadbeef",
      fps: 30,
      scale: 1,
      playheadFrame: 0,
      durationFrames: 24,
      valid: true,
      tracks: [{
        id: "video-track",
        type: "video" as const,
        label: "Video",
        clips: [{
          id: "clip-a",
          type: "video" as const,
          trackId: "video-track",
          sourceNodeId: "node-a",
          label: "A",
          startFrame: 0,
          endFrame: 24,
          durationFrames: 24,
          sourceWindow: { startFrame: 0, endFrame: 24 },
          sourceAvailable: true,
        }],
      }],
      textClips: [],
      transitions: [],
    };
    expect(projectTimelineReadResult(result, "read_timeline")).toEqual(result);
    expect(timelineReadResultSchema.safeParse({ ...result, path: "/private/project" }).success).toBe(false);
    expect(timelineReadResultSchema.safeParse({
      ...result,
      tracks: [{ ...result.tracks[0], clips: [{ ...result.tracks[0].clips[0], url: "file:///private.mp4" }] }],
    }).success).toBe(false);
    expect(() => projectTimelineReadResult({
      operation: "inspect_timeline_range",
      revision: "deadbeef",
      startFrame: 0,
      endFrame: 24,
      tracks: [],
      textClips: [],
    }, "read_timeline")).toThrow("timeline operation mismatch");
  });
});
