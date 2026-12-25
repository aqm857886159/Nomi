import { describe, expect, it } from "vitest";
import { toPublishedJsonSchema } from "../agentCapabilities/modelVisibleJsonSchema";
import { timelineRangeArgs } from "../agentCapabilities/timelineRead";
import { closeKeys, closestKey, issuesFromToolError, renderToolInputIssue } from "./toolInputIssues";

describe("closeKeys / closestKey", () => {
  it("returns all matching candidates shortest-first from closeKeys while closestKey refuses ambiguity", () => {
    expect(closeKeys("frame", ["startFrame", "endFrame"])).toEqual(["endFrame", "startFrame"]);
    expect(closestKey("frame", ["startFrame", "endFrame"])).toBeUndefined();
  });

  it("stops on ambiguous prefixes even when one is a single edit away", () => {
    expect(closestKey("duration", ["durations", "durationSec"])).toBeUndefined();
  });

  it("counts distinct wire keys even when their folded spellings coincide", () => {
    expect(closestKey("ratio", ["aspectRatio", "aspectRatio"])).toBe("aspectRatio");
    expect(closestKey("ratio", ["aspectRatio", "aspect_ratio"])).toBeUndefined();
  });

  it.each([
    ["duration", "durationSec"],
    ["ratio", "aspectRatio"],
    ["aspect_ratio", "aspectRatio"],
    ["duratonSec", "durationSec"],
  ])("still suggests a unique correction for %s", (written, expected) => {
    expect(closestKey(written, ["durationSec", "aspectRatio"])).toBe(expected);
  });

  it("picks the strictly closer typo and refuses ties", () => {
    expect(closestKey("aodeId", ["modeId", "modelId"])).toBe("modeId");
    expect(closestKey("patces", ["patches", "patch"])).toBe("patches");
    expect(closestKey("moedlId", ["modeId", "modelId"])).toBeUndefined();
  });
});

it("lists the preview fields without suggesting a single endpoint for frame", () => {
  const args = { frame: 1 };
  const result = timelineRangeArgs.safeParse(args);
  if (result.success) throw new Error("frame must be rejected");
  const issues = issuesFromToolError(result.error, args, toPublishedJsonSchema(timelineRangeArgs));
  expect(issues.map(renderToolInputIssue)).toEqual([
    "  - frame: no such field here; remove it. Fields allowed here: startFrame, endFrame.",
  ]);
});
