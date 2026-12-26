import { describe, expect, it } from "vitest";
import {
  capabilityProjectionSpecFor,
  formatCapabilityDiagnosticsSummary,
  hasCapabilityErrorProjection,
  inferTargetSurfaceForTool,
  projectForModel,
  sanitizeCapabilityErrorText,
  toolFailureAdvice,
} from "./capabilityErrorProjection";
import { buildToolErrorOutcome } from "../../capabilityCore/mcpToolErrorResults";
import { TIMELINE_TOOLS } from "../timeline/timelineTools";
import { enLibraries, zhLibraries } from "../../../src/i18n/locales/libraries";

describe("capabilityErrorProjection (single owner for model semantics & MCP projection)", () => {
  it("projects domain, transport, and lane codes consistently across model and MCP zh-CN/en", () => {
    const codes = [
      "document_position_unavailable",
      "timeline_plan_invalid",
      "move_overlap",
      "stale_revision",
      "timeline_edited_since_seen",
      "clip_not_found",
      "text_clip_not_found",
      "media_not_found",
      "undo_stale_revision",
      "skill_invalid",
      "tool_retry_stopped",
      "surface_port_unavailable",
    ] as const;

    for (const code of codes) {
      const model = projectForModel({
        code,
        toolName: "apply_edit_plan",
        diagnostics: code === "move_overlap"
          ? [{ path: "operations.0.startFrame", code: "move_overlap", message: "Overlaps clip-b at frame 24" }]
          : undefined,
      });
      const mcpZh = buildToolErrorOutcome("move_clips", Object.assign(new Error(code), { code }), "zh-CN");
      const mcpEn = buildToolErrorOutcome("move_clips", Object.assign(new Error(code), { code }), "en");

      expect(hasCapabilityErrorProjection(code)).toBe(true);
      expect(capabilityProjectionSpecFor(code)).toBeDefined();
      expect(model.code).toBe(code);
      expect(model.message.length).toBeGreaterThan(0);
      expect(model.nextAction.length).toBeGreaterThan(0);

      expect(mcpZh.outcome.errorCode).toBe(code);
      expect(mcpZh.text).toContain(code);
      expect(mcpZh.text).not.toContain(zhLibraries.skill.unknownError);
      expect(mcpEn.outcome.errorCode).toBe(code);
      expect(mcpEn.text).toContain(code);
      expect(mcpEn.text).not.toContain(enLibraries.skill.unknownError);
    }
  });

  it("defaults unknown error codes strictly to feedback (never retry-turn)", () => {
    const unknown = projectForModel({
      code: "completely_unknown_domain_error",
      toolName: "write_script",
    });
    expect(unknown.code).toBe("completely_unknown_domain_error");
    expect(unknown.recoveryAction).toBe("feedback");
  });

  it("keeps '不要重复提交' verbatim for paid tools with ambiguous/unknown outcome", () => {
    expect(toolFailureAdvice("generation_execution_failed", {}, "zh-CN", "generate").nextAction).toContain("不要重复提交");
    expect(toolFailureAdvice("completely_unknown_domain_error", {}, "zh-CN", "generate").nextAction).toContain("不要重复提交");
    expect(buildToolErrorOutcome("generate", Object.assign(new Error("x"), { code: "capability_receipt_unresolved" }), "zh-CN").text).toContain("不要重复提交");
  });

  it("guides document_position_unavailable toward a fresh selection without widening edits", () => {
    const docPos = projectForModel({
      code: "document_position_unavailable",
      toolName: "insert_at_cursor",
    });
    expect(docPos.recoveryAction).toBe("feedback");
    expect(docPos.targetSurface).toBe("creation");
    expect(docPos.nextAction).toContain("read_script");
    expect(docPos.nextAction).toContain("write_script");
    expect(docPos.nextAction).toContain("select the text");
    expect(docPos.nextAction).toContain("where end");
    expect(docPos.nextAction).not.toContain("append/replace");
    for (const locale of ["zh-CN", "en"] as const) {
      expect(buildToolErrorOutcome("write_script", Object.assign(new Error("x"), { code: "document_position_unavailable" }), locale).text).toContain('where="end"');
    }

    for (const name of [...Object.keys(TIMELINE_TOOLS), "read_timeline", "undo_timeline_edit"]) expect(inferTargetSurfaceForTool(name), name).toBe("preview");
    expect(inferTargetSurfaceForTool("create_canvas_nodes")).toBe("generation");
    expect(inferTargetSurfaceForTool("patch_shots")).toBe("storyboard");
    expect(formatCapabilityDiagnosticsSummary([
      { path: "operations.0.startFrame", code: "move_overlap", message: "Overlap at 24" },
    ])).toContain("operations.0.startFrame (move_overlap)");
  });

  it("redacts local paths and bearer tokens from diagnostic text", () => {
    const syntheticHomePath = `${"/User"}${"s"}/creator/Projects/secret.mp4`;
    const dirty = `Failed at ${syntheticHomePath} with Bearer top-secret-token-value and http://127.0.0.1:9000/internal`;
    const clean = sanitizeCapabilityErrorText(dirty);
    expect(clean).not.toContain(syntheticHomePath);
    expect(clean).not.toContain("top-secret-token-value");
    expect(clean).not.toContain("127.0.0.1:9000");
  });
});
