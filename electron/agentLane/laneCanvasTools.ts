import { laneNextAction } from '../shared/agentLane/laneToolNextAction';
import type { LaneToolFailureShape } from '../shared/agentLane/laneToolContract';
import { seenFirstText } from "../shared/agentCapabilities/seenWrite";
// Agent lane · `canvas.read` / `canvas.write` 的**执行那一半**，以及 3D-BOX `director.write` 唯一共享的回执/拒绝格式化。
//
// 说明书那一半是 `verbs/readVerbs.ts` 的 `look_at_canvas` 与 `verbs/writeVerbs.ts` 的
// `link_canvas_nodes` / `make_artifact` / `write_node_text`，以及延迟组 `"maintenance"` 的 `tidy_canvas`
// 和延迟组 `"director"` 的 `stage_scene` / `stage_cast` / `stage_camera`（`verbs/directorVerbs.ts`）。
// 延迟组工具默认不在本模块重复装配（统一由 `laneExtendedTools.ts` + `laneExtendedDesktopPorts.ts` 路由）；
// 独立单测如需直接绑定导演工具，可显式传 `{ includeDeferred: true }`。
// 动词参数 → 契约输入的翻译住在声明上，这里只执行。
// 造生成类节点的入口**不在这里**——那只归 `add_shots` / `add_anchors`；画布写动词的 `prepareArguments` 已在 ajv 之前
// 把这种意图按 `wrong_verb` 拒掉。
import { canvasReadResultSchema, type CanvasReadResult } from "../shared/agentCapabilities/canvasRead";
import { type CanvasWriteInput, type CanvasWriteResult } from "../shared/agentCapabilities/canvasWrite";
import { specsForCapability } from "../shared/agentCapabilities/modelFacingToolRegistry";
import { projectsToProfile, toSemanticInput } from "../shared/agentCapabilities/modelFacingTools";
import { projectCanvasForAgent, type AgentPricedOverview } from "../shared/agentCapabilities/canvasReadCompact";
import { bindLaneTool, type LaneToolDescriptor, type LaneToolExecutionContext } from "./laneRuntimePort";
import { DIRECTOR_WRITE_CAPABILITY, type DirectorWriteInput, type DirectorWriteResult } from "../shared/agentCapabilities/directorWrite";
import { LaneDomainFailure, type LaneToolNextAction } from "../shared/agentLane/laneToolContract";

import { sentCanvasSelection } from './laneModelContext'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'

/** 领域侧。lane 不认识 React Flow，只认识「读一次画布」和「提一次可撤销的改动」。 */
export interface CanvasLanePort {
  context?(): Pick<LaneComposerContext, 'target' | 'contextSnapshot'>;
  read(context: LaneToolExecutionContext): Promise<unknown>;
  readPricedOverview?(context: LaneToolExecutionContext): Promise<AgentPricedOverview | null>;
  write(input: CanvasWriteInput, context: LaneToolExecutionContext): Promise<CanvasWriteResult>;
  /**
   * 3D-BOX：同一个渲染端写口，契约 `director.write`。仅在显式 `includeDeferred: true` 的独立测试夹具使用；
   * 生产路径走延迟组 `laneExtendedDesktopPorts` → `canvasWrite`。
   */
  writeDirector?(input: DirectorWriteInput, context: LaneToolExecutionContext): Promise<DirectorWriteResult>;
}

export function createCanvasLaneTools(
  port: CanvasLanePort,
  options?: { readonly includeDeferred?: boolean },
): LaneToolDescriptor[] {
  const includeDeferred = options?.includeDeferred === true;
  const specs = [
    ...specsForCapability("canvas.read"),
    ...specsForCapability("canvas.write"),
    ...(includeDeferred ? specsForCapability(DIRECTOR_WRITE_CAPABILITY.id) : []),
  ].filter((spec) => projectsToProfile(spec, "internal") && (includeDeferred || !spec.internalGroup));
  return specs.map((spec) => {
    if (spec.contractId === "canvas.read") {
      return bindLaneTool(spec, async (args, context) => {
        const sent = port.context && sentCanvasSelection(port.context());
        const result: CanvasReadResult = canvasReadResultSchema.parse(await port.read(context));
        if (sent) {
          const nodes = new Map(result.nodes.map(node => [node.id, node]));
          for (const { targetId, canvasResult } of sent.subjects) {
            const node = nodes.get(targetId);
            if (node?.currentResultId !== canvasResult.resultId && !node?.resultIds?.includes(canvasResult.resultId)) {
              throw new LaneDomainFailure({ code: "capability_target_stale",
                message: "The selected canvas version is no longer available in this view.",
                nextAction: "Ask the user to reselect the version. Do not substitute the current image." });
            }
          }
          result.selectedNodeIds = [...sent.ids].filter(id => nodes.has(id));
        }
        const priced = port.readPricedOverview ? await port.readPricedOverview(context).catch(() => null) : null;
        const projection = projectCanvasForAgent(result, (args as { nodeIds?: string[] }).nodeIds, sent?.subjects, priced);
        return { ok: true, text: projection.text, observed: projection.observed, details: { nodeCount: result.nodes.length, selection: projection.selection } };
      });
    }
    if (spec.contractId === DIRECTOR_WRITE_CAPABILITY.id) {
      return bindLaneTool(spec, async (args, context) => {
        const input = toSemanticInput(spec, args as Record<string, unknown>) as DirectorWriteInput;
        if (!port.writeDirector) {
          throw new LaneDomainFailure({
            code: "capability_unsupported",
            message: `This host has no 3D-BOX director surface, so ${spec.name} cannot update a preview here.`,
            nextAction: "Tell the user the 3D-BOX preview is not available in this session. Nothing was changed.",
          });
        }
        const result = await port.writeDirector(input, context);
        if (!result.applied) throw new LaneDomainFailure(directorRejection(result, spec.name));
        return { ok: true, text: directorReceiptText(result), details: result, nextAction: directorNextAction(result) };
      });
    }
    return bindLaneTool(spec, async (args, context) => {
      const input = toSemanticInput(spec, args as Record<string, unknown>) as CanvasWriteInput;
      const receipt = await port.write(input, context);
      return { ok: true, text: canvasWriteReceiptText(input, receipt), details: receipt, nextAction: canvasWriteNextAction(input, receipt) };
    });
  });
}

export function canvasWriteNextAction(input: CanvasWriteInput, receipt: CanvasWriteResult): LaneToolNextAction {
  if (seenFirstText(receipt)) return laneNextAction({ outcome: "unchanged", userSees: "Nothing changed on the canvas." });
  if ("cancelled" in receipt) return laneNextAction({ outcome: "unchanged", userSees: "Nothing changed: the user declined the proposal." });
  if (receipt.operation === "connect_canvas_edges" && receipt.connectedCount === 0) return laneNextAction({ outcome: "unchanged", userSees: "Nothing changed on the canvas: no reference link was added." });
  const what = input.operation === "connect_canvas_edges" ? "the new reference links"
    : input.operation === "tidy_canvas" ? "the tidied layout"
      : input.operation === "set_node_text" ? "the new text in the node (the node is marked as edited by you in the change card)"
        : input.operation === "create_canvas_nodes" ? "the new artifact node"
          : "the new director reference node next to the shot";
  return laneNextAction({ outcome: "done", userSees: `The canvas shows ${what}`, undo: { by: "key", platform: process.platform }, after: "Nothing was generated and nothing was spent.",
    ...(receipt.changeId ? { changeId: receipt.changeId } : {}) });
}

/**
 * 模型看到的是一张**收据**，不是被写进去的正文——正文它自己刚写的，回显一遍只是在烧上下文。
 */
export function canvasWriteReceiptText(input: CanvasWriteInput, receipt: CanvasWriteResult): string {
  const shownFirst = seenFirstText(receipt);
  if (shownFirst) return shownFirst;
  if ("cancelled" in receipt) return `The user declined the ${input.operation} proposal. Nothing changed on the canvas.`;
  const lines = [`Applied directly (undoable).`];
  if ("clientIdToNodeId" in receipt) {
    lines.push(`Created ${Object.keys(receipt.clientIdToNodeId).length} node(s). Use look_at_canvas to inspect them before further edits.`);
  }
  if ("skippedEdges" in receipt && receipt.skippedEdges.length > 0) {
    lines.push(
      `${receipt.skippedEdges.length} reference edge(s) were skipped because the target model does not support them: `
      + [...new Set(receipt.skippedEdges.map((edge) => edge.reason))].join("; "),
    );
  }
  return lines.join("\n");
}

type DirectorRejected = Extract<DirectorWriteResult, { applied: false }>;
type DirectorApplied = Extract<DirectorWriteResult, { applied: true }>;

export function directorNextAction(result: DirectorApplied): LaneToolNextAction {
  if (result.unchanged) return laneNextAction({ outcome: "unchanged", userSees: "Nothing changed: the plan already says this.", changeId: result.changeId });
  return laneNextAction({ outcome: "done", userSees: "The 3D-BOX preview on the canvas is updating", undo: { by: "key", platform: process.platform },
    after: "Nothing was generated and nothing was spent.", changeId: result.changeId });
}

/** 领域拒绝 → 模型读得懂的失败：哪里不成立、当前修订号、下一步。画布在这种结果里一个字没动。 */
export function directorRejection(result: DirectorRejected, toolName = "stage_scene"): LaneToolFailureShape {
  const why = result.messages.join("; ");
  if (result.rejected === "stale_revision") {
    return {
      code: "capability_target_stale",
      message: `The 3D-BOX plan changed since you read it (baseRevision is stale${result.currentRevision ? `; current revision is ${result.currentRevision}` : ""}).`,
      nextAction: `Read it again with look_at_canvas or use the revision from the last 3D-BOX result, then call ${toolName} again with that baseRevision. Nothing was changed.`,
    };
  }
  if (result.rejected === "target_missing") {
    return {
      code: "capability_target_stale",
      message: `${toolName} could not apply to its target: ${why}.`,
      nextAction: "Read the canvas with look_at_canvas (or call stage_scene to create a new 3D-BOX preview). Nothing was changed.",
    };
  }
  return {
    code: "capability_input_invalid",
    message: `The director plan was not applied: ${why}.`,
    nextAction: `Fix exactly these points and call ${toolName} (or stage_scene to create a new preview) again. Nothing was changed.`,
  };
}

type PlanShotView = { id: string; index: number; size?: string };

function planShotsOf(plan: unknown): Map<string, PlanShotView> {
  const shots = (plan as { shots?: { id?: unknown; size?: unknown }[] } | null)?.shots;
  return new Map((Array.isArray(shots) ? shots : []).map((shot, index) => [String(shot.id ?? ""), { id: String(shot.id ?? ""), index: index + 1, ...(typeof shot.size === "string" ? { size: shot.size } : {}) }]));
}

/** 手调条目 `shot:<名>/camera.position` → 「shot 2 (over_shoulder) camera」，模型能原样复述给用户。 */
function overrideLabel(item: string, shots: ReadonlyMap<string, PlanShotView>): string {
  const camera = /^shot:(.+)\/camera(?:\.(.+))?$/.exec(item);
  if (camera) {
    const shot = shots.get(camera[1]);
    return `${shot ? `shot ${shot.index} (${camera[1]})` : camera[1]} camera${camera[2] ? ` ${camera[2]}` : ""}`;
  }
  return item;
}

function attachmentSummary(preview: DirectorApplied["preview"]): string {
  if (!preview.targetNodeId) return "standalone";
  return preview.targetShotTitle
    ? `attached to video shot "${preview.targetShotTitle}" ${preview.targetNodeId}`
    : `attached to video shot ${preview.targetNodeId}`;
}

/**
 * 3D-BOX 唯一收据格式化（`laneCanvasTools` 与 `laneExtendedTools` 共用）：
 * 首行强制区分 `Created NEW` vs `Updated EXISTING` 与挂接镜头标题/standalone；
 * 其后列明被覆盖的手调、逐 cut 实测（与计划要求并排）、问题、预演状态与规范化完整计划。
 */
export function directorReceiptText(result: DirectorApplied): string {
  const shots = planShotsOf(result.plan);
  const attach = attachmentSummary(result.preview);
  const firstLine = result.unchanged
    ? `Unchanged: the plan already says this for EXISTING 3D-BOX node ${result.directorNodeId} (${attach}), revision ${result.revision}. No recompile, no new preview.`
    : result.operation === "create_director_plan"
      ? `Created NEW 3D-BOX node ${result.directorNodeId} (${attach}), revision ${result.revision} (undoable: undo with changeId ${result.changeId}).`
      : `Updated EXISTING 3D-BOX node ${result.directorNodeId} (${result.touched.length ? `${result.touched.join(", ")}; ` : ""}${attach}), revision ${result.revision} (undoable: undo with changeId ${result.changeId}).`;
  const lines = [firstLine];
  if (result.touched.length) lines.push(`Changed: ${result.touched.join(", ")}.`);
  if (result.reorderedOverrides.length) {
    lines.push(`Hand adjustments REPLACED by this edit: ${result.reorderedOverrides.map((item) => overrideLabel(item, shots)).join(", ")}. The user had adjusted these by hand; tell them in one sentence that this change replaced those adjustments and that undo brings them back.`);
  }
  if (result.changedEntities.length) lines.push(`Also moved by recompiling (the user's hand adjustments there are kept): ${result.changedEntities.map((item) => overrideLabel(item, shots)).join(", ")}.`);
  if (result.cuts.length) {
    lines.push("Measured cuts — what the 3D preview ACTUALLY frames. When you report framing to the user, report these measured values, never the plan's requested size:");
    for (const cut of result.cuts) {
      const shot = cut.shot === null ? undefined : shots.get(cut.shot);
      const name = shot ? `shot ${shot.index} (${cut.shot})` : cut.shot ?? "unmatched cut";
      const measured = cut.shotSize ?? "no measurable subject";
      const asked = shot?.size ? (shot.size === cut.shotSize ? `; plan asked ${shot.size}, matches` : `; plan asked ${shot.size}, measured differs — say so`) : "";
      lines.push(`- ${name} ${cut.start.toFixed(1)}-${cut.end.toFixed(1)}s: measured ${measured}, move ${cut.move}${asked}`);
    }
  }
  lines.push(result.issues.length
    ? `Issues (${result.issues.length}): ${result.issues.slice(0, 12).map((issue) => `[${issue.kind}] ${issue.message}`).join("; ")}`
    : "Issues: none.");
  const preview = result.preview;
  lines.push(preview.status === "rendering"
    ? `Preview: rendering${preview.targetNodeId ? ` for ${preview.targetNodeId}` : ""}; generation of that shot waits until it is attached.`
    : preview.status === "failed" ? `Preview: failed (${preview.reason ?? "unknown"}); generation of that shot stays blocked until it is retried.`
      : preview.status === "ready" ? `Preview: attached${preview.attach === "prompt_only" ? " as a text description only (this model takes no reference video; camera accuracy will be lower)" : " as reference video"}${preview.assetId ? `; preview asset id ${preview.assetId}` : ""}.`
        : "Preview: standalone (no shot attached).");
  lines.push(`Plan at ${result.revision} (base for the next edits; its "size" fields are REQUESTS, not measurements): ${JSON.stringify(result.plan)}`);
  return lines.join("\n");
}
