import type { LaneToolPublicIssue } from "../agentLane/laneToolFailureEnvelope";
import type { GenerationProblem } from "../generationProblem";
import { redactKernel } from "../redaction/redactKernel";

export type CapabilityRecoveryAction =
  | "open-settings"
  | "refresh-state"
  | "re-auth"
  | "retry-turn"
  | "feedback";

export type CapabilityTargetSurface = "creation" | "storyboard" | "generation" | "preview";

export type CapabilityDiagnosticEntry = Readonly<{
  code: string;
  path: string;
  message: string;
  operationIndex?: number;
}>;

export type CapabilityProjectedCode =
  | "surface_authority_denied"
  | "document_position_unavailable"
  | "timeline_plan_invalid"
  | "move_overlap"
  | "stale_revision"
  | "clip_not_found"
  | "text_clip_not_found"
  | "undo_stale_revision"
  | "undo_token_invalid"
  | "undo_conflict"
  | "plan_id_conflict"
  | "project_scope_required"
  | "skill_invalid"
  | "tool_retry_stopped"
  | "surface_port_unavailable"
  | "surface_port_stale"
  | "surface_port_suspended"
  | "capability_input_invalid"
  | "tool_arguments_invalid"
  | "generation_input_invalid"
  | "capability_target_stale"
  | "capability_unsupported"
  | "capability_surface_unavailable"
  | "generation_surface_unavailable"
  | "generation_provider_unavailable"
  | "capability_receipt_unresolved"
  | "capability_authority_invalid"
  | "capability_cancelled"
  | "capability_timeout"
  | "capability_execution_failed"
  | "tool_execution_failed"
  | "tool_timed_out"
  | "wrong_verb";

export interface CapabilityErrorProjectionInput {
  readonly code: string | undefined;
  readonly subCode?: string;
  readonly toolName: string;
  readonly message?: string;
  readonly issues?: readonly LaneToolPublicIssue[];
  readonly problem?: GenerationProblem;
  readonly diagnostics?: readonly CapabilityDiagnosticEntry[];
  readonly submissionStarted?: boolean;
  readonly rawDetail?: string;
  readonly targetSurface?: CapabilityTargetSurface;
}

export interface CapabilityModelProjection {
  readonly code: string;
  readonly message: string;
  readonly nextAction: string;
  readonly issues?: readonly LaneToolPublicIssue[];
  readonly allowed?: readonly string[];
  readonly problem?: GenerationProblem;
  readonly recoveryAction: CapabilityRecoveryAction;
  readonly targetSurface?: CapabilityTargetSurface;
}

export type CapabilityProjectionSpec = Readonly<{
  modelMessage: (toolName: string) => string;
  nextAction: string;
  recoveryAction: CapabilityRecoveryAction;
  defaultSurface?: CapabilityTargetSurface;
}>;

const SURFACE_ALIASES: Readonly<Record<string, CapabilityTargetSurface>> = {
  creation: "creation",
  document: "creation",
  storyboard: "storyboard",
  generation: "generation",
  canvas: "generation",
  preview: "preview",
  timeline: "preview",
  export: "preview",
};

export function normalizeCapabilityTargetSurface(surface: string | undefined): CapabilityTargetSurface | undefined {
  if (!surface) return undefined;
  return SURFACE_ALIASES[surface.trim().toLowerCase()];
}

export function inferTargetSurfaceForTool(
  toolName?: string,
  explicit?: string,
): CapabilityTargetSurface | undefined {
  const normalized = normalizeCapabilityTargetSurface(explicit);
  if (normalized) return normalized;
  if (!toolName) return undefined;
  const name = toolName.toLowerCase();
  if (/timeline|export|edit_plan|undo_timeline/.test(name)) return "preview";
  if (/storyboard|propose_storyboard_plan|patch_shots/.test(name)) return "storyboard";
  if (/canvas|shot|generate|director|node_text|artifact/.test(name)) return "generation";
  if (/document|script|append_to_end|insert_at_cursor/.test(name)) return "creation";
  return undefined;
}

export function sanitizeCapabilityErrorText(text: string | undefined, maxLength = 400): string {
  if (!text) return "";
  const scrubbed = redactKernel(text, { mask: "[redacted]", pathMask: "<path>" })
    .replace(/Nomi-service/gi, "[service]")
    // eslint-disable-next-line no-control-regex -- Strip control chars before projecting to model or UI.
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.slice(0, maxLength);
}

function isBareCode(message: string | undefined, code: string | undefined): boolean {
  const text = (message ?? "").trim();
  if (!text) return true;
  return Boolean(code && text === code.trim());
}

/**
 * Exhaustive semantic projection specs for capability, transport, and lane failures.
 * UI strings live exclusively in renderer i18n (`agentPanelV4`) and `mcpToolErrorResults`.
 */
const PROJECTION_SPECS = {
  surface_authority_denied: {
    modelMessage: (toolName) => `${toolName} cannot run from the current workspace surface (surface_authority_denied).`,
    nextAction: "Ask the user to switch to the required workspace surface and send the action again.",
    recoveryAction: "feedback",
  },
  document_position_unavailable: {
    modelMessage: () => "The user is not on the creation page, so the script has no selection or cursor position right now (document_position_unavailable).",
    nextAction: "Do not ask for it again. If the user means the script, call read_script without scope (whole script) or write_script with where append/replace; if \"this\" means something on the page they are on, read that page instead (look_at_canvas / read_timeline); if still unclear, ask the user.",
    recoveryAction: "feedback",
    defaultSurface: "creation",
  },
  timeline_plan_invalid: {
    modelMessage: (toolName) => `${toolName} rejected the timeline edit plan (timeline_plan_invalid).`,
    nextAction: "Inspect the diagnostic paths and messages, call read_timeline to verify current clips and revision, fix the operations, and retry.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  move_overlap: {
    modelMessage: (toolName) => `${toolName} could not move the clip because it would overlap another clip on the track (move_overlap).`,
    nextAction: "Call read_timeline to check clip startFrame/endFrame ranges on the track, pick a non-overlapping startFrame (or ripple/trim neighboring clips first), and retry.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  stale_revision: {
    modelMessage: (toolName) => `${toolName} failed because baseRevision or expectedRevision is stale (stale_revision).`,
    nextAction: "Call read_timeline (or the matching read tool) to read the latest revision, then retry with that exact revision.",
    recoveryAction: "refresh-state",
  },
  clip_not_found: {
    modelMessage: (toolName) => `${toolName} could not find the requested clipId on the timeline (clip_not_found).`,
    nextAction: "Call read_timeline to list current clipIds, then retry using an existing clipId.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  text_clip_not_found: {
    modelMessage: (toolName) => `${toolName} could not find the requested text clip on the timeline (text_clip_not_found).`,
    nextAction: "Call read_timeline to list current textClips and their ids, then retry using an existing text clip id.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  undo_stale_revision: {
    modelMessage: (toolName) => `${toolName} could not undo because the timeline changed after that edit (undo_stale_revision).`,
    nextAction: "Call read_timeline to inspect the current timeline revision and inform the user that newer edits prevent automatic undo.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  undo_token_invalid: {
    modelMessage: (toolName) => `${toolName} could not undo because the changeId or undoToken is invalid for this project (undo_token_invalid).`,
    nextAction: "Use the exact changeId returned by the write in this project; do not fabricate an undo token.",
    recoveryAction: "refresh-state",
  },
  undo_conflict: {
    modelMessage: (toolName) => `${toolName} could not safely undo because the same object changed afterward (undo_conflict).`,
    nextAction: "Read the current surface state with the matching read tool and ask the user how to proceed.",
    recoveryAction: "refresh-state",
  },
  plan_id_conflict: {
    modelMessage: (toolName) => `${toolName} rejected a reused planId with different operations (plan_id_conflict).`,
    nextAction: "Retry with a new unique planId for the updated operations.",
    recoveryAction: "retry-turn",
    defaultSurface: "preview",
  },
  project_scope_required: {
    modelMessage: (toolName) => `${toolName} requires an active project scope (project_scope_required).`,
    nextAction: "Verify the active project context before retrying.",
    recoveryAction: "refresh-state",
  },
  skill_invalid: {
    modelMessage: (toolName) => `${toolName} rejected the skill package because SKILL.md or frontmatter validation failed (skill_invalid).`,
    nextAction: "Fix the named SKILL.md frontmatter or file path errors (quote strings containing colons, provide non-empty name and description) and call save_skill again.",
    recoveryAction: "retry-turn",
  },
  tool_retry_stopped: {
    modelMessage: (toolName) => `${toolName} was stopped because it reached the repeated failure limit (tool_retry_stopped).`,
    nextAction: "Tell the user plainly what kept failing and ask what they would like to do next.",
    recoveryAction: "feedback",
  },
  surface_port_unavailable: {
    modelMessage: (toolName) => `${toolName} could not reach the target page because that surface is not open right now (surface_port_unavailable).`,
    nextAction: "Ask the user to open or switch to the target surface before retrying.",
    recoveryAction: "refresh-state",
  },
  surface_port_stale: {
    modelMessage: (toolName) => `${toolName} failed because the surface target changed (surface_port_stale).`,
    nextAction: "Read the current surface again and use its current identifiers and revision before retrying.",
    recoveryAction: "refresh-state",
  },
  surface_port_suspended: {
    modelMessage: (toolName) => `${toolName} could not run because the target surface is suspended (surface_port_suspended).`,
    nextAction: "Ask the user to open the target page so it can accept edits, then retry.",
    recoveryAction: "refresh-state",
  },
  capability_input_invalid: {
    modelMessage: (toolName) => `${toolName} rejected invalid input arguments (capability_input_invalid).`,
    nextAction: "Fix the rejected fields listed above and call the tool again with the same intent.",
    recoveryAction: "retry-turn",
  },
  tool_arguments_invalid: {
    modelMessage: (toolName) => `${toolName} rejected invalid tool arguments (tool_arguments_invalid).`,
    nextAction: "Fix the listed fields and call the tool again with the same intent.",
    recoveryAction: "retry-turn",
  },
  generation_input_invalid: {
    modelMessage: (toolName) => `${toolName} rejected invalid generation parameters (generation_input_invalid).`,
    nextAction: "Fix the rejected generation fields or model selection and retry.",
    recoveryAction: "retry-turn",
  },
  capability_target_stale: {
    modelMessage: (toolName) => `${toolName} failed because the target changed before execution (capability_target_stale).`,
    nextAction: "Re-read the current surface state and retry with the updated identifiers and revision.",
    recoveryAction: "refresh-state",
  },
  capability_unsupported: {
    modelMessage: (toolName) => `${toolName} could not complete the requested action (capability_unsupported).`,
    nextAction: "Do not repeat the same call. Use a different tool that this surface supports, or ask the user which page or object they mean.",
    recoveryAction: "feedback",
  },
  capability_surface_unavailable: {
    modelMessage: (toolName) => `${toolName} failed because the target surface is unavailable right now (capability_surface_unavailable).`,
    nextAction: "Ask the user to open or switch to the target surface before retrying.",
    recoveryAction: "refresh-state",
  },
  generation_surface_unavailable: {
    modelMessage: (toolName) => `${toolName} failed because the generation surface is unavailable right now (generation_surface_unavailable).`,
    nextAction: "Ask the user to open the generation canvas before requesting generation.",
    recoveryAction: "refresh-state",
    defaultSurface: "generation",
  },
  generation_provider_unavailable: {
    modelMessage: () => "The configured generation provider cannot perform this action (generation_provider_unavailable).",
    nextAction: "Check provider configuration and query any existing task before requesting a new paid submission.",
    recoveryAction: "open-settings",
  },
  capability_receipt_unresolved: {
    modelMessage: () => "The change may or may not have landed: its outcome could not be confirmed (capability_receipt_unresolved).",
    nextAction: "Read the current state with the matching read tool and compare it with what you meant to change before retrying.",
    recoveryAction: "refresh-state",
  },
  capability_authority_invalid: {
    modelMessage: (toolName) => `${toolName} failed authorization verification (capability_authority_invalid).`,
    nextAction: "Re-read the current state and request a fresh action rather than reusing stale approval.",
    recoveryAction: "refresh-state",
  },
  capability_cancelled: {
    modelMessage: () => "The action was cancelled (capability_cancelled).",
    nextAction: "Wait for a new user instruction before starting another action.",
    recoveryAction: "retry-turn",
  },
  capability_timeout: {
    modelMessage: (toolName) => `${toolName} timed out before finishing (capability_timeout).`,
    nextAction: "Read the current state to verify whether anything landed, then retry with a narrower scope.",
    recoveryAction: "refresh-state",
  },
  capability_execution_failed: {
    modelMessage: (toolName) => `${toolName} could not complete the requested action (capability_execution_failed).`,
    nextAction: "Review the failure and current state with the matching read tool before deciding whether to retry.",
    recoveryAction: "feedback",
  },
  tool_execution_failed: {
    modelMessage: (toolName) => `${toolName} could not complete the requested action (tool_execution_failed).`,
    nextAction: "Re-read the current state with the matching read tool and retry with updated values. Do not resend the identical call.",
    recoveryAction: "feedback",
  },
  tool_timed_out: {
    modelMessage: (toolName) => `${toolName} timed out before completion (tool_timed_out).`,
    nextAction: "Do not resend the identical call. Read the current state and narrow the request.",
    recoveryAction: "refresh-state",
  },
  wrong_verb: {
    modelMessage: (toolName) => `${toolName} is not the right tool for this action (wrong_verb).`,
    nextAction: "Call the suggested tool instead with the same intent.",
    recoveryAction: "retry-turn",
  },
} as const satisfies Record<CapabilityProjectedCode, CapabilityProjectionSpec>;

export function hasCapabilityErrorProjection(code: string | undefined): code is CapabilityProjectedCode {
  return Boolean(code && Object.prototype.hasOwnProperty.call(PROJECTION_SPECS, code));
}

export function capabilityProjectionSpecFor(
  code: string | undefined,
  subCode?: string,
): CapabilityProjectionSpec | undefined {
  if (subCode && hasCapabilityErrorProjection(subCode)) {
    return PROJECTION_SPECS[subCode];
  }
  return hasCapabilityErrorProjection(code) ? PROJECTION_SPECS[code] : undefined;
}

export function formatCapabilityDiagnosticsSummary(
  diagnostics: readonly CapabilityDiagnosticEntry[] | undefined,
): string {
  if (!diagnostics || diagnostics.length === 0) return "";
  return diagnostics
    .slice(0, 6)
    .map((diag) => {
      const path = sanitizeCapabilityErrorText(diag.path, 120) || "(root)";
      const msg = sanitizeCapabilityErrorText(diag.message, 200);
      return `${path} (${sanitizeCapabilityErrorText(diag.code, 64)}): ${msg}`;
    })
    .join("; ");
}

function issuesFromDiagnostics(
  diagnostics: readonly CapabilityDiagnosticEntry[] | undefined,
): LaneToolPublicIssue[] | undefined {
  if (!diagnostics || diagnostics.length === 0) return undefined;
  return diagnostics.slice(0, 8).map((diag) => ({
    path: sanitizeCapabilityErrorText(diag.path, 120) || "(root)",
    kind: "invalid" as const,
  }));
}

export function projectForModel(input: CapabilityErrorProjectionInput): CapabilityModelProjection {
  const code = (input.subCode || input.code || "capability_execution_failed").trim() || "capability_execution_failed";
  const spec = capabilityProjectionSpecFor(code, input.subCode);
  const diagText = formatCapabilityDiagnosticsSummary(input.diagnostics);
  const rawMessage = isBareCode(input.message, input.code) ? "" : sanitizeCapabilityErrorText(input.message);
  const rawDetail = sanitizeCapabilityErrorText(input.rawDetail);
  const detailParts = [diagText, rawMessage !== diagText ? rawMessage : "", rawDetail].filter(Boolean);
  const detailSuffix = detailParts.length > 0 ? ` ${detailParts[0]}` : "";
  const baseMessage = spec
    ? spec.modelMessage(input.toolName || "tool")
    : `${input.toolName || "tool"} could not complete the requested action (${code}).`;
  const message = `${baseMessage}${detailSuffix}`;
  const issues = input.issues && input.issues.length > 0
    ? input.issues
    : issuesFromDiagnostics(input.diagnostics);
  const allowed = issues?.find((issue) => issue.kind === "not_allowed" && issue.allowed && issue.allowed.length > 0)?.allowed;
  const targetSurface = inferTargetSurfaceForTool(input.toolName, input.targetSurface) ?? spec?.defaultSurface;
  const recoveryAction: CapabilityRecoveryAction = spec?.recoveryAction ?? "feedback";
  return {
    code,
    message,
    nextAction: spec?.nextAction ?? "Read the current state with the matching read tool and retry with updated arguments.",
    ...(issues ? { issues } : {}),
    ...(allowed ? { allowed } : {}),
    ...(input.problem ? { problem: input.problem } : {}),
    recoveryAction,
    ...(targetSurface ? { targetSurface } : {}),
  };
}
