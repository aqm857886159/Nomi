import type { LaneToolPublicIssue } from "../agentLane/laneToolFailureEnvelope";
import { generationProblemOf, type GenerationProblem } from "../generationProblem";
import { MCP_READ_TOOL_NAME } from "./mcpTransportNames";
import { isTimelineTool } from "../timeline/timelineTools";
import { redactKernel } from "../redaction/redactKernel";
import { DOCUMENT_POSITION_UNAVAILABLE_ADVICE } from "../surfacePortBinding";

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
  | "document_position_unavailable"
  | "timeline_plan_invalid"
  | "move_overlap"
  | "stale_revision"
  | "timeline_edited_since_seen"
  | "clip_not_found"
  | "text_clip_not_found"
  | "media_not_found"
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
  /** Same decision, with the wording used by each external host locale. */
  external: { zhLine: string; enLine: string; zhSteps: readonly string[]; enSteps: readonly string[] };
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
  if (isTimelineTool(name) || /timeline|export|edit_plan/.test(name)) return "preview";
  if (/storyboard|propose_storyboard_plan|patch_shots/.test(name)) return "storyboard";
  if (/canvas|shot|generate|director|node_text|artifact/.test(name)) return "generation";
  if (/document|script|append_to_end|insert_at_cursor/.test(name)) return "creation";
  return undefined;
}

export function sanitizeCapabilityErrorText(text: string | undefined, maxLength = 400, urls?: (url: string) => string): string {
  if (typeof text !== "string" || !text) return "";
  // A validator dump is never a sentence. Only its structured fields may cross the boundary.
  if (/\b(?:Zod(?:Error|Issue)?|AJV|JSON[- ]?Schema|JSONType|TypeError|SyntaxError|ReferenceError|RangeError|ENOENT|EACCES|stack|invalid_\w+|unrecognized_keys|additionalProperties|instancePath|schemaPath)\b/i.test(text)
    || /\b[A-Za-z]*Error:\s|"(?:\$schema|additionalProperties|properties|schemaPath|instancePath)"\s*:|Invalid input: expected /i.test(text)
    || /(?:^|\s)at (?:async )?[^\n]*(?:\(|:\d+:\d+)|\bdata(?:\/\S*)? must\b|\bExpected [^\n]*received |Received arguments:|must (?:match|have required property|NOT have additional properties)|Cannot read propert(?:y|ies) of|Unexpected token/i.test(text)) return "";
  const scrubbed = redactKernel(text, { mask: "[redacted]", pathMask: "<path>", urls })
    .replace(/Nomi-service/gi, "[service]")
    // eslint-disable-next-line no-control-regex -- Strip control chars before projecting to model or UI.
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return scrubbed.slice(0, maxLength);
}

/** A schema path or identifier is one fact, never an arbitrary property name or prose. */
export function toolField(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.[\]-]{1,120}$/.test(value)) return "";
  return sanitizeCapabilityErrorText(value) === value ? value : "";
}

/** Public field names and catalog values have the same limits on both transports. */
export function safeGenerationProblem(value: unknown): GenerationProblem | undefined {
  const problem = generationProblemOf(value);
  if (!problem) return undefined;
  return {
    ...problem,
    ...(problem.field ? { field: toolField(problem.field) || "(root)" } : {}),
    ...(problem.nearest ? { nearest: sanitizeCapabilityErrorText(problem.nearest) } : {}),
    ...(problem.allowed ? { allowed: problem.allowed.map(item => sanitizeCapabilityErrorText(item)).filter(Boolean) } : {}),
  };
}

export type ToolFailureAdvice = Readonly<{ message: string; nextAction: string }>;

/** The shared last step for domain decisions, thrown errors and serialized failures.
 * Prefer the owner's decision. Never recommend replay when submission is uncertain. */
export function toolFailureAdvice(
  code: string | undefined, proposed: Partial<ToolFailureAdvice>, locale: "zh-CN" | "en" | "lane" = "lane",
  toolName = "Nomi",
): ToolFailureAdvice {
  const spec = capabilityProjectionSpecFor(code);
  const zh = locale === "zh-CN";
  const message = locale === "lane" ? spec?.modelMessage(toolField(toolName) || "Nomi")
    : zh ? spec?.external.zhLine : spec?.external.enLine;
  const next = locale === "lane" ? spec?.nextAction : zh ? spec?.external.zhSteps[0] : spec?.external.enSteps[0];
  const blocked = isBlockedAction(code);
  const scrubbed = sanitizeCapabilityErrorText(proposed.message, 1800);
  const clean = scrubbed.includes("<path>") ? "" : scrubbed;
  const action = sanitizeCapabilityErrorText(proposed.nextAction, 900);
  return {
    message: (!blocked && clean && clean !== code ? clean : message)
      || (zh ? "Nomi 无法核实这一步的结果。" : "Nomi could not verify the result of this action."),
    nextAction: (!blocked && action ? action : next)
      || (zh ? "先读取当前项目或原任务的状态，核对结果前不要重复提交。" : "Read the current project or original task status. Do not resubmit until the result is known."),
  };
}

export function isBareCodeMessage(message: string | undefined, code: string | undefined): boolean {
  const text = (message ?? "").trim();
  if (!text) return true;
  return Boolean(code && text === code.trim());
}

/**
 * Exhaustive semantic projection specs for capability, transport, and lane failures.
 * UI strings live exclusively in renderer i18n (`agentPanelV4`) and `mcpToolErrorResults`.
 */
const BLOCKED_ACTIONS = {
  confirmation_required: {
    external: { zhLine: "这一步需要用户确认。", enLine: "This action needs user confirmation.", zhSteps: ["请用户在 Nomi 确认后再继续"], enSteps: ["Ask the user to confirm in Nomi before continuing."] },
    modelMessage: () => "This action needs user confirmation (confirmation_required).",
    nextAction: "Ask the user to confirm in Nomi before continuing.",
    recoveryAction: "feedback",
  },
  gate_denied: {
    external: { zhLine: "这次操作未获批准。", enLine: "The action was not approved.", zhSteps: ["停止操作，等待用户的新指令"], enSteps: ["Stop and wait for new instructions from the user."] },
    modelMessage: () => "The action was not approved (gate_denied).",
    nextAction: "Stop and wait for new instructions from the user.",
    recoveryAction: "feedback",
  },
  spend_blocked: {
    external: { zhLine: "本次付费请求受限。", enLine: "The spending request was blocked.", zhSteps: ["请用户在 Nomi 核对授权与已有任务，勿自动重发"], enSteps: ["Ask the user to review authorization and existing jobs in Nomi. Do not resubmit."] },
    modelMessage: () => "The spending request was blocked (spend_blocked).",
    nextAction: "Ask the user to review authorization and existing jobs in Nomi. Do not resubmit.",
    recoveryAction: "feedback",
  },
} as const satisfies Record<string, CapabilityProjectionSpec>;

export function isBlockedAction(code: string | undefined): code is keyof typeof BLOCKED_ACTIONS {
  return Boolean(code && Object.prototype.hasOwnProperty.call(BLOCKED_ACTIONS, code));
}

/** The model-list facts come from the specific plan whose approval the owner refused. */
export function externalPlanModelScopeAdvice(allowed: string | undefined, missing: readonly string[], locale: "zh-CN" | "en"): ToolFailureAdvice {
  const target = missing.join(locale === "zh-CN" ? "、" : ", ");
  if (locale === "zh-CN") {
    const requested = target ? `模型 ${target}` : "请求的模型";
    return {
      message: `${allowed ? `这份计划只批准了模型 ${allowed}，` : ""}${requested} 不在这份计划的模型名单中。`,
      nextAction: `用 nomi_operation_plan 为${requested} 另起一份新草稿，并请用户重新确认。`,
    };
  }
  const requested = target ? `model${missing.length > 1 ? "s" : ""} ${target}` : "the requested model";
  const subject = target ? `Model${missing.length > 1 ? "s" : ""} ${target}` : "The requested model";
  return {
    message: `${allowed ? `This plan only authorizes model ${allowed}. ` : ""}${subject} ${missing.length > 1 ? "are" : "is"} outside this plan's model list.`,
    nextAction: `Create a new draft for ${requested} with nomi_operation_plan and obtain a new confirmation from the user.`,
  };
}

const planModelScopeZh = externalPlanModelScopeAdvice(undefined, [], "zh-CN");
const planModelScopeEn = externalPlanModelScopeAdvice(undefined, [], "en");

// Tool receipts have recovery instructions even when no renderer error card is involved.
const TOOL_ONLY_SPECS = {
  ...BLOCKED_ACTIONS,
  external_plan_model_scope: {
    external: {
      zhLine: planModelScopeZh.message, enLine: planModelScopeEn.message,
      zhSteps: [planModelScopeZh.nextAction], enSteps: [planModelScopeEn.nextAction],
    },
    modelMessage: () => planModelScopeEn.message,
    nextAction: planModelScopeEn.nextAction,
    recoveryAction: "feedback",
  },
  project_not_found: {
    external: {
      zhLine: "找不到项目，请核对项目 ID。",
      enLine: "The project was not found. Check the project ID.",
      zhSteps: [`用 ${MCP_READ_TOOL_NAME}(target="projects") 查找目标项目，将其 id 填入 projectId。工具要求 leaseHandle 时保留该项目的有效会话，缺少时用 nomi_session_open 获取`],
      enSteps: [`Call ${MCP_READ_TOOL_NAME}(target="projects") and use the intended project's id as projectId. If leaseHandle is required, keep a valid one for that project or obtain one with nomi_session_open.`],
    },
    modelMessage: (toolName) => `${toolName} could not find the requested project (project_not_found).`,
    nextAction: "Verify the intended project and use its current project ID.",
    recoveryAction: "refresh-state",
  },
} as const satisfies Record<string, CapabilityProjectionSpec>;

const PROJECTION_SPECS = {
  document_position_unavailable: {
    external: {
      zhLine: '这次请求需要的文稿选区或光标位置不可用。',
      enLine: 'The requested script selection or cursor is unavailable.',
      zhSteps: ['在创作页选中文字或放好光标，再发送请求。'],
      enSteps: ['Select the text or place the cursor on the creation page, then send a new request.'],
    },
    modelMessage: () => DOCUMENT_POSITION_UNAVAILABLE_ADVICE.message,
    nextAction: DOCUMENT_POSITION_UNAVAILABLE_ADVICE.nextAction,
    recoveryAction: "feedback",
    defaultSurface: "creation",
  },
  timeline_plan_invalid: {
    external: {
      zhLine: '时间轴编辑计划里有一项参数或操作对不上，没有执行。',
      enLine: 'The timeline edit plan contains invalid operations, so nothing was applied.',
      zhSteps: ['先调用 nomi_read (target="timeline") 核对当前片段与 revision，再修正计划重试'],
      enSteps: ['Call nomi_read (target="timeline") to check current clips and revision, then fix the plan and retry'],
    },
    modelMessage: (toolName) => `${toolName} rejected the timeline edit plan (timeline_plan_invalid).`,
    nextAction: "Inspect the diagnostic paths and messages, call read_timeline to verify current clips and revision, fix the operations, and retry.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  move_overlap: {
    external: {
      zhLine: '移动后的片段会和同一轨道上的其他片段重叠，这一步没有执行。',
      enLine: 'Moving that clip would overlap another clip on the same track, so nothing was changed.',
      zhSteps: ['调用 nomi_read (target="timeline") 查看同轨片段起止帧，避开重叠区间后重试'],
      enSteps: ['Call nomi_read (target="timeline") to inspect clip ranges and retry with a non-overlapping startFrame'],
    },
    modelMessage: (toolName) => `${toolName} could not move the clip because it would overlap another clip on the track (move_overlap).`,
    nextAction: "Call read_timeline to check clip startFrame/endFrame ranges on the track, pick a non-overlapping startFrame (or ripple/trim neighboring clips first), and retry.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  stale_revision: {
    external: {
      zhLine: '时间轴或目标内容在这期间已经更新，版本已过期，这一步没有执行。',
      enLine: 'The target changed in the meantime (stale revision), so nothing was changed.',
      zhSteps: ['重新读取当前状态拿到最新 revision 后再重试'],
      enSteps: ['Re-read current state to get the latest revision and retry'],
    },
    modelMessage: (toolName) => `${toolName} changed nothing: what you last read is no longer how it is (stale_revision).`,
    nextAction: "Call read_timeline (or the matching read tool) to see it as it is now, then send what still fits. Where a tool takes a revision, copy it from that read.",
    recoveryAction: "refresh-state",
  },
  clip_not_found: {
    external: {
      zhLine: '时间轴上找不到要改的那段片段，这一步没有执行。',
      enLine: 'The requested clip was not found on the timeline, so nothing was changed.',
      zhSteps: ['先调用 nomi_read (target="timeline") 核对最新 clipId，再重试'],
      enSteps: ['Call nomi_read (target="timeline") to fetch valid clipIds and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not find the requested clipId on the timeline (clip_not_found).`,
    nextAction: "Call read_timeline to list current clipIds, then retry using an existing clipId.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  text_clip_not_found: {
    external: {
      zhLine: '时间轴上找不到对应的字幕片段，这一步没有执行。',
      enLine: 'The requested text clip was not found on the timeline, so nothing was changed.',
      zhSteps: ['先调用 nomi_read (target="timeline") 核对最新字幕片段 id，再重试'],
      enSteps: ['Call nomi_read (target="timeline") to list current text clip ids and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not find the requested text clip on the timeline (text_clip_not_found).`,
    nextAction: "Call read_timeline to list current textClips and their ids, then retry using an existing text clip id.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  timeline_edited_since_seen: {
    external: {
      zhLine: '你刚改过时间轴，这一步没有执行；它会照现在的样子再来一次。',
      enLine: 'You just edited the timeline, so nothing was changed; it will try again on what is there now.',
      zhSteps: ['照现在的时间轴再改一次'],
      enSteps: ['Make the edit again on the timeline as it is now'],
    },
    modelMessage: () => "The user edited the timeline after you last saw it. Nothing was changed. This is how it is now:",
    nextAction: "No new read is needed. If the call still makes sense on this timeline, send it again unchanged; otherwise adjust it first. Keep what the user did.",
    recoveryAction: "retry-turn",
    defaultSurface: "preview",
  },
  media_not_found: {
    external: {
      zhLine: '素材库里没有这个编号。',
      enLine: 'The media library has nothing with this id.',
      zhSteps: ['画布镜头的编号不用在这里查，放上时间轴时直接写进 sourceId。要找素材就按名字搜'],
      enSteps: ['A canvas shot needs no lookup here: write its id as sourceId when you put it on the timeline. To find media, search by name'],
    },
    modelMessage: (toolName) => `${toolName} has no library media with this id (media_not_found).`,
    nextAction: "Do not look this id up again. Use the guidance above, or search by name with query.",
    recoveryAction: "retry-turn",
  },
  undo_stale_revision: {
    external: {
      zhLine: '那次改动之后时间轴又被改过，不能按旧版本自动撤销。',
      enLine: 'The timeline changed after that edit, so it cannot be undone at the old revision.',
      zhSteps: ['调用 nomi_read (target="timeline") 查看现状，不要重试撤销；告诉用户：在时间轴上按 ⌘Z / Ctrl+Z，先退掉他后来的手动改动，再按一次退掉 Agent 那一轮'],
      enSteps: ['Call nomi_read (target="timeline") to see the current state and do not retry the undo. Tell the user: press Cmd+Z / Ctrl+Z on the timeline, first to take back their later edit, then again for the Agent turn'],
    },
    modelMessage: (toolName) => `${toolName} could not undo because the timeline changed after that edit (undo_stale_revision).`,
    nextAction: "Do not call undo again. The timeline was edited after that change, and undo will not overwrite that. Tell the user: pressing Cmd+Z / Ctrl+Z on the timeline takes back their later edit first, and pressing it again takes back the Agent turn.",
    recoveryAction: "refresh-state",
    defaultSurface: "preview",
  },
  undo_token_invalid: {
    external: {
      zhLine: '找不到对应的撤销记录，没有改动任何内容。',
      enLine: 'No matching undo record was found for this project, so nothing was undone.',
      zhSteps: ['只用本项目这次写入返回的 changeId；对不上就别重试，告诉用户可按 ⌘Z / Ctrl+Z'],
      enSteps: ['Use only the changeId this project returned; if it does not match, stop and tell the user Cmd+Z / Ctrl+Z still works'],
    },
    modelMessage: (toolName) => `${toolName} took nothing back: that change is already undone, or newer changes are on top of it (undo_token_invalid).`,
    nextAction: "Do not try the same change again; tell the user it can no longer be undone here. Pressing Cmd+Z / Ctrl+Z steps back through later edits first.",
    recoveryAction: "refresh-state",
  },
  undo_conflict: {
    external: {
      zhLine: '这项改动之后同一对象又被改过，不能安全撤销。',
      enLine: 'The same object changed after this action, so it was not safely undone.',
      zhSteps: ['先读取当前状态再决定后续修改'],
      enSteps: ['Read the current state before making further edits'],
    },
    modelMessage: (toolName) => `${toolName} could not safely undo because the same object changed afterward (undo_conflict).`,
    nextAction: "Read the current surface state with the matching read tool and ask the user how to proceed.",
    recoveryAction: "refresh-state",
  },
  plan_id_conflict: {
    external: {
      zhLine: '编辑计划编号和之前的计划重复了，这一步没有执行。',
      enLine: 'That edit plan reused an earlier planId with different operations, so it did not run.',
      zhSteps: ['换用新的 planId 重新提交编辑计划'],
      enSteps: ['Retry with a fresh planId'],
    },
    modelMessage: (toolName) => `${toolName} rejected a reused planId with different operations (plan_id_conflict).`,
    nextAction: "Retry with a new unique planId for the updated operations.",
    recoveryAction: "retry-turn",
    defaultSurface: "preview",
  },
  project_scope_required: {
    external: {
      zhLine: '当前没有可操作的项目上下文，请重新打开项目后再试。',
      enLine: 'An active project is required for this step; reopen the project and retry.',
      zhSteps: ['确认当前已打开项目后重试'],
      enSteps: ['Ensure the target project is open and retry'],
    },
    modelMessage: (toolName) => `${toolName} requires an active project scope (project_scope_required).`,
    nextAction: "Verify the active project context before retrying.",
    recoveryAction: "refresh-state",
  },
  skill_invalid: {
    external: {
      zhLine: '技能文件的格式或前置信息校验没通过，没有保存。',
      enLine: 'The skill package failed SKILL.md validation and was not saved.',
      zhSteps: ['按错误提示修正 SKILL.md frontmatter 后重新保存'],
      enSteps: ['Fix the SKILL.md frontmatter errors and save the skill again'],
    },
    modelMessage: (toolName) => `${toolName} rejected the skill package because SKILL.md or frontmatter validation failed (skill_invalid).`,
    nextAction: "Fix the named SKILL.md frontmatter or file path errors (quote strings containing colons, provide non-empty name and description) and call save_skill again.",
    recoveryAction: "retry-turn",
  },
  tool_retry_stopped: {
    external: {
      zhLine: '同一步连续失败已达上限，这一轮先停在这里，这一步没有执行。',
      enLine: 'It kept retrying a failing step, so this turn stopped here and nothing ran.',
      zhSteps: ['向用户说明阻塞原因并等待下一条指令'],
      enSteps: ['Explain what failed and wait for the user next instruction'],
    },
    modelMessage: (toolName) => `${toolName} was stopped because it reached the repeated failure limit (tool_retry_stopped).`,
    nextAction: "Tell the user plainly what kept failing and ask what they would like to do next.",
    recoveryAction: "feedback",
  },
  surface_port_unavailable: {
    external: {
      zhLine: '要改的那个页面没开着，打开它再让它做。',
      enLine: 'The page it needs to change is not open. Open it, then ask again.',
      zhSteps: ['打开或切换到对应页面后再试'],
      enSteps: ['Open or switch to the target surface and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not reach the target page because that surface is not open right now (surface_port_unavailable).`,
    nextAction: "Ask the user to open or switch to the target surface before retrying.",
    recoveryAction: "refresh-state",
  },
  surface_port_stale: {
    external: {
      zhLine: '刚才那一步针对的位置已经变了，没有执行。回到那个页面再让它做一次。',
      enLine: 'What that step targeted has changed, so nothing ran. Go back to that page and ask again.',
      zhSteps: ['重新读取当前页面状态后重试'],
      enSteps: ['Re-read the surface state and retry'],
    },
    modelMessage: (toolName) => `${toolName} failed because the surface target changed (surface_port_stale).`,
    nextAction: "Read the current surface again and use its current identifiers and revision before retrying.",
    recoveryAction: "refresh-state",
  },
  surface_port_suspended: {
    external: {
      zhLine: '那个页面现在不接受改动，先把它打开再让它做。',
      enLine: 'That page is not accepting changes right now. Open it, then ask again.',
      zhSteps: ['切换到对应页面后重试'],
      enSteps: ['Switch to that page and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not run because the target surface is suspended (surface_port_suspended).`,
    nextAction: "Ask the user to open the target page so it can accept edits, then retry.",
    recoveryAction: "refresh-state",
  },
  capability_input_invalid: {
    external: {
      zhLine: '它给的参数不对，这一步没有执行。',
      enLine: 'It passed the wrong arguments, so the step did not run.',
      zhSteps: ['按报错字段名修正入参后重试'],
      enSteps: ['Fix the listed fields and retry'],
    },
    modelMessage: (toolName) => `${toolName} rejected invalid input arguments (capability_input_invalid).`,
    nextAction: "Fix the rejected fields listed above and call the tool again with the same intent.",
    recoveryAction: "retry-turn",
  },
  tool_arguments_invalid: {
    external: {
      zhLine: '它这次的参数没填对，这一步没有执行。',
      enLine: 'It passed the wrong arguments, so the step did not run.',
      zhSteps: ['按报错字段名修正入参后重试'],
      enSteps: ['Fix the listed fields and retry'],
    },
    modelMessage: (toolName) => `${toolName} rejected invalid tool arguments (tool_arguments_invalid).`,
    nextAction: "Fix the listed fields and call the tool again with the same intent.",
    recoveryAction: "retry-turn",
  },
  generation_input_invalid: {
    external: {
      zhLine: '这个模型不接受这组参数，这一步没有执行。',
      enLine: 'This model does not accept these settings, so the step did not run.',
      zhSteps: ['按模型支持的参数范围修正后重试'],
      enSteps: ['Adjust parameters to match the selected model and retry'],
    },
    modelMessage: (toolName) => `${toolName} rejected invalid generation parameters (generation_input_invalid).`,
    nextAction: "Fix the rejected generation fields or model selection and retry.",
    recoveryAction: "retry-turn",
  },
  capability_target_stale: {
    external: {
      zhLine: '它针对的那个对象已经变了，这一步没有执行。',
      enLine: 'What it targeted has changed, so the step did not run.',
      zhSteps: ['重新读取当前状态与版本后重试'],
      enSteps: ['Re-read current identifiers and revision before retrying'],
    },
    modelMessage: (toolName) => `${toolName} failed because the target changed before execution (capability_target_stale).`,
    nextAction: "Re-read the current surface state and retry with the updated identifiers and revision.",
    recoveryAction: "refresh-state",
  },
  capability_unsupported: {
    external: {
      zhLine: '这件事在当前页面做不了，需要到对应的页面再试一次。',
      enLine: 'That cannot be done on the current page; try again from the page it belongs to.',
      zhSteps: ['切换到对应工作区后重试'],
      enSteps: ['Switch to the matching workspace and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not complete the requested action (capability_unsupported).`,
    nextAction: "Do not repeat the same call. Use a different tool that this surface supports, or ask the user which page or object they mean.",
    recoveryAction: "feedback",
  },
  capability_surface_unavailable: {
    external: {
      zhLine: '当前工作区页面暂时不可用，打开对应页面后再试。',
      enLine: 'The target workspace surface is unavailable right now. Open it and retry.',
      zhSteps: ['打开对应工作区页面后重试'],
      enSteps: ['Open the target surface and retry'],
    },
    modelMessage: (toolName) => `${toolName} failed because the target surface is unavailable right now (capability_surface_unavailable).`,
    nextAction: "Ask the user to open or switch to the target surface before retrying.",
    recoveryAction: "refresh-state",
  },
  generation_surface_unavailable: {
    external: {
      zhLine: '生成面现在用不了，打开画布再让它生成。',
      enLine: 'Generation is unavailable right now. Open the canvas, then ask it to generate.',
      zhSteps: ['打开画布页面后重试'],
      enSteps: ['Open the generation canvas and retry'],
    },
    modelMessage: (toolName) => `${toolName} failed because the generation surface is unavailable right now (generation_surface_unavailable).`,
    nextAction: "Ask the user to open the generation canvas before requesting generation.",
    recoveryAction: "refresh-state",
    defaultSurface: "generation",
  },
  generation_provider_unavailable: {
    external: {
      zhLine: '当前生成服务无法执行这一步。请检查服务设置，并先核对已有任务。',
      enLine: 'The generation service cannot perform this action. Check its settings and reconcile existing tasks first.',
      zhSteps: ['前往设置检查模型服务配置'],
      enSteps: ['Check provider configuration in Model settings'],
    },
    modelMessage: () => "The configured generation provider cannot perform this action (generation_provider_unavailable).",
    nextAction: "Check provider configuration and query any existing task before requesting a new paid submission.",
    recoveryAction: "open-settings",
  },
  capability_receipt_unresolved: {
    external: {
      zhLine: '这一步不确定做成了没有。先看一眼改动在不在，再决定要不要让它重做。',
      enLine: 'Not sure whether that step went through. Check whether the change is there before asking it to redo it.',
      zhSteps: ['先读取当前状态核对改动是否已经生效'],
      enSteps: ['Read current state to verify whether the change landed'],
    },
    modelMessage: () => "The change may or may not have landed: its outcome could not be confirmed (capability_receipt_unresolved).",
    nextAction: "Read the current state with the matching read tool and compare it with what you meant to change before retrying.",
    recoveryAction: "refresh-state",
  },
  capability_authority_invalid: {
    external: {
      zhLine: '这次调用没有通过权限校验，什么都没改。',
      enLine: 'That call was not authorized. Nothing was changed.',
      zhSteps: ['重新发起请求并确认'],
      enSteps: ['Issue a fresh request rather than reusing an old approval'],
    },
    modelMessage: (toolName) => `${toolName} failed authorization verification (capability_authority_invalid).`,
    nextAction: "Re-read the current state and request a fresh action rather than reusing stale approval.",
    recoveryAction: "refresh-state",
  },
  capability_cancelled: {
    external: {
      zhLine: '这一步被中断了，没有改动。',
      enLine: 'That step was interrupted. Nothing was changed.',
      zhSteps: ['等待用户确认后继续'],
      enSteps: ['Wait for user instruction before retrying'],
    },
    modelMessage: () => "The action was cancelled (capability_cancelled).",
    nextAction: "Wait for a new user instruction before starting another action.",
    recoveryAction: "retry-turn",
  },
  capability_timeout: {
    external: {
      zhLine: '这一步等太久被停掉了，可能没做完。看一眼当前状态再决定要不要重来。',
      enLine: 'That step took too long and was stopped; it may be half-done. Check the current state before retrying.',
      zhSteps: ['先读取当前状态，再缩小范围重试'],
      enSteps: ['Check current state and retry with a narrower scope'],
    },
    modelMessage: (toolName) => `${toolName} timed out before finishing (capability_timeout).`,
    nextAction: "Read the current state to verify whether anything landed, then retry with a narrower scope.",
    recoveryAction: "refresh-state",
  },
  capability_execution_failed: {
    external: {
      zhLine: '这一步没做成。看一眼当前状态，再让它重试。',
      enLine: 'That step did not go through. Check the current state, then ask it to retry.',
      zhSteps: ['读取当前状态核对后重试'],
      enSteps: ['Review current state and retry'],
    },
    modelMessage: (toolName) => `${toolName} could not complete the requested action (capability_execution_failed).`,
    nextAction: "Review the failure and current state with the matching read tool before deciding whether to retry.",
    recoveryAction: "feedback",
  },
  tool_execution_failed: {
    external: {
      zhLine: '这一步没做成。看一眼当前状态，再让它重试。',
      enLine: 'That step did not go through. Check the current state, then ask it to retry.',
      zhSteps: ['核对当前状态并调整参数后重试'],
      enSteps: ['Check current state and retry with updated arguments'],
    },
    modelMessage: (toolName) => `${toolName} could not complete the requested action (tool_execution_failed).`,
    nextAction: "Re-read the current state with the matching read tool and retry with updated values. Do not resend the identical call.",
    recoveryAction: "feedback",
  },
  tool_timed_out: {
    external: {
      zhLine: '这一步等太久被停掉了。看一眼当前状态再决定要不要重来。',
      enLine: 'That step took too long and was stopped. Check the current state before retrying.',
      zhSteps: ['检查状态并拆小范围重试'],
      enSteps: ['Check current state and retry with a narrower scope'],
    },
    modelMessage: (toolName) => `${toolName} timed out before completion (tool_timed_out).`,
    nextAction: "Do not resend the identical call. Read the current state and narrow the request.",
    recoveryAction: "refresh-state",
  },
  wrong_verb: {
    external: {
      zhLine: '它用错了方式，这一步没有执行——它会换一种再来。',
      enLine: 'It used the wrong action, so nothing ran — it will try a different one.',
      zhSteps: ['改用推荐的对应工具重试'],
      enSteps: ['Call the suggested tool instead'],
    },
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
  if (code && Object.prototype.hasOwnProperty.call(TOOL_ONLY_SPECS, code)) {
    return TOOL_ONLY_SPECS[code as keyof typeof TOOL_ONLY_SPECS];
  }
  if (subCode && hasCapabilityErrorProjection(subCode)) {
    return PROJECTION_SPECS[subCode];
  }
  return hasCapabilityErrorProjection(code) ? PROJECTION_SPECS[code] : undefined;
}

/** 说的是某一格填错了。点名到第几个操作的、说整条时间轴的，句子自己已经说全，不再说「哪个字段不对」。 */
export const namesAField = ({ operationIndex, path }: Pick<CapabilityDiagnosticEntry, "operationIndex" | "path">) => operationIndex === undefined && path !== "timeline";

export function formatCapabilityDiagnosticsSummary(
  diagnostics: readonly CapabilityDiagnosticEntry[] | undefined,
): string {
  if (!diagnostics || diagnostics.length === 0) return "";
  return diagnostics
    .slice(0, 6)
    .map((diag) => {
      const where = namesAField(diag) ? `${toolField(diag.path) || "(root)"} (${toolField(diag.code) || "invalid"}): ` : "";
      const msg = sanitizeCapabilityErrorText(diag.message);
      return msg ? `${where}${msg}` : "";
    })
    .filter(Boolean)
    .join(" ");
}

function issuesFromDiagnostics(
  diagnostics: readonly CapabilityDiagnosticEntry[] | undefined,
): LaneToolPublicIssue[] | undefined {
  const unnamed = diagnostics?.filter(namesAField) ?? [];
  if (unnamed.length === 0) return undefined;
  return unnamed.slice(0, 8).map((diag) => ({
    path: toolField(diag.path) || "(root)",
    kind: "invalid" as const,
  }));
}

export function projectForModel(input: CapabilityErrorProjectionInput): CapabilityModelProjection {
  const code = toolField(input.subCode || input.code) || "capability_execution_failed";
  const spec = capabilityProjectionSpecFor(code, input.subCode);
  const diagText = formatCapabilityDiagnosticsSummary(input.diagnostics);
  const rawMessage = isBareCodeMessage(input.message, input.code) ? "" : sanitizeCapabilityErrorText(input.message);
  const rawDetail = sanitizeCapabilityErrorText(input.rawDetail);
  const detailParts = [diagText, rawMessage !== diagText ? rawMessage : "", rawDetail].filter(Boolean);
  const detailSuffix = detailParts.length > 0 ? ` ${detailParts[0]}` : "";
  const baseMessage = diagText ? "Nothing was changed."
    : spec ? spec.modelMessage(input.toolName || "tool")
    : `${input.toolName || "tool"} could not complete the requested action (${code}).`;
  // 点名到第几个操作的拒绝，句子里已经带着自己那句下一步，这里不再给第二句。
  const nextAction = input.diagnostics?.some(({ operationIndex }) => operationIndex !== undefined) ? "Fix everything named above, then send the whole call again." : undefined;
  const message = `${baseMessage}${detailSuffix}`;
  const issues = input.issues && input.issues.length > 0
    ? input.issues
    : issuesFromDiagnostics(input.diagnostics);
  const allowed = issues?.find((issue) => issue.kind === "not_allowed" && issue.allowed && issue.allowed.length > 0)?.allowed;
  const targetSurface = inferTargetSurfaceForTool(input.toolName, input.targetSurface) ?? spec?.defaultSurface;
  const recoveryAction: CapabilityRecoveryAction = spec?.recoveryAction ?? "feedback";
  return {
    code,
    ...toolFailureAdvice(code, { message, nextAction }, "lane", input.toolName),
    ...(issues ? { issues } : {}),
    ...(allowed ? { allowed } : {}),
    ...(input.problem ? { problem: input.problem } : {}),
    recoveryAction,
    ...(targetSurface ? { targetSurface } : {}),
  };
}
