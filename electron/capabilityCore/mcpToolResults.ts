// 工具结果收口（A2 结果重写 + A6 错误契约 · plan 2026-08-11-mcp-conversation-native-p0）。
//
// 这里产出的 text 是「模型转述的原材料」= 用户在 CLI 里真正读到的内容（R15 可见文字）：
// 首行=状态一句话（✓/✗ + 关键事实），次行=参数回显（获批样张①⑧：模型/比例/时长/预算一眼可读，
// Higgsfield chips 的文本版），尾行=下一步动作与深链。双语（zh-CN/en）按 locale 出一份，不混排。
// structuredContent.nomiOutcome 给模型稳定字段（runId/params/nextActions/error），不再让它从文本里抠 ID。
// 纯逻辑、不碰 electron —— 与 mcpProtocol 同边界，可裸 node 单测。

import { safeNomiDeepLink, buildArtifactBodyOutcome } from "./mcpToolResultsArtifact";
import { operationOutcome } from "./mcpOperationResult";
import { buildModelDetailOutcome, buildListModelsOutcome } from "./mcpToolResultsModelList";
import {
  L,
  rec,
  str,
  type ResultFormatContext,
  type ResultLocale,
  type ToolOutcome,
} from "./mcpToolResultsFormat";
import {
  buildArtifactSummaryOutcome,
  buildRunEventsOutcome,
  buildRunReadOutcome,
} from "./mcpToolResultsRunRead";
import {
  buildGateDecisionOutcome,
  buildRunControlOutcome,
  buildRunStartOutcome,
  buildStoryboardMaterializeOutcome,
} from "./mcpToolResultsRunActions";

export { sanitizeArtifactResource } from "./mcpToolResultsArtifact";
export { buildToolErrorOutcome } from "./mcpToolErrorResults";
export { buildCanonicalMcpToolResult, type CanonicalMcpToolResult } from "./mcpCanonicalToolResult";
export { buildProgressStartMessage } from "./mcpToolResultsProgress";
export type { ResultLocale, ToolOutcome } from "./mcpToolResultsFormat";

const OPERATION_TOOLS = new Set([
  "nomi_operation_plan",
  "nomi_operation_preview",
  "nomi_operation_gate",
  "nomi_operation_execute",
]);

/** A2 · 生产类工具结果 → 文本 + 稳定结构化字段。 */
export function buildToolOutcome(
  toolName: string,
  args: Record<string, unknown>,
  result: unknown,
  locale: ResultLocale = "zh-CN",
): ToolOutcome {
  const ctx: ResultFormatContext = { locale };
  const value = rec(result);
  const openInNomi = str(value.openInNomi);
  const runId = str(value.runId) || str(args.runId);
  const projectId = str(value.projectId) || str(args.projectId);
  const scope = {
    runId,
    projectId,
    openInNomi,
    openLine: openInNomi ? `\n${L(ctx, "在 Nomi 打开", "Open in Nomi")} ${openInNomi}` : "",
  };

  const readTarget = toolName === "nomi_read" ? str(args.target) : "";
  if (readTarget === "operation" || OPERATION_TOOLS.has(toolName)) {
    return operationOutcome(toolName, args, value, locale);
  }
  if (readTarget === "model") return buildModelDetailOutcome(ctx, value);
  if (readTarget === "projects" && Array.isArray(value.projects)) {
    const projects = value.projects;
    return { text: JSON.stringify({ projects }), outcome: { kind: "project_list", total: projects.length, projects } };
  }
  if (toolName === "nomi_canvas_edit" && (value.applied === true || value.cancelled === true)) {
    const count = Array.isArray(value.affectedNodeIds) ? value.affectedNodeIds.length : undefined;
    const userSees =
      value.cancelled === true
        ? L(ctx, "已取消，画布未变。", "Cancelled. The canvas is unchanged.")
        : count === undefined
          ? L(ctx, "画布修改已应用。", "Canvas edit applied.")
          : L(ctx, "画布修改已应用，涉及 " + count + " 个节点。", "Canvas edit applied to " + count + " node(s).");
    const outcome = { ...value, userSees };
    return { text: JSON.stringify(outcome), outcome };
  }
  if (toolName === "nomi_read" && readTarget === "models") return buildListModelsOutcome(ctx, value);
  if (toolName === "nomi_run_start") return buildRunStartOutcome(ctx, args, value, scope);
  if (toolName === "nomi_read" && readTarget === "run") return buildRunReadOutcome(ctx, value, scope);
  if (toolName === "nomi_read" && readTarget === "run_events") return buildRunEventsOutcome(ctx, value, scope);
  if (toolName === "nomi_read" && readTarget === "artifact") return buildArtifactSummaryOutcome(ctx, value, scope);
  if ((toolName === "nomi_read" && readTarget === "artifact_content") || toolName === "nomi_artifact_review") {
    return buildArtifactBodyOutcome(ctx, toolName, args, value, safeNomiDeepLink(openInNomi), runId, projectId);
  }
  if (toolName === "nomi_run_gate" && str(args.action) === "materialize") {
    return buildStoryboardMaterializeOutcome(ctx, args, value, scope);
  }
  if (toolName === "nomi_run_cancel") return buildRunControlOutcome(ctx, { ...args, action: "cancel" }, value, scope);
  if (toolName === "nomi_run_control") return buildRunControlOutcome(ctx, args, value, scope);
  if (toolName === "nomi_run_gate" && str(args.action) === "decide") {
    return buildGateDecisionOutcome(ctx, args, value, scope);
  }
  return { text: null, outcome: null };
}
