/** Translate model vocabulary only. Selection, admission and spending stay in the generation owner. */
import type { z } from "zod";

import { generationPlanInputSchema, type ShotArrangement, type ShotRevision, type StoryboardAuthorFields } from "../generationPlanSchemas";
import { resolveModelForTask, resolvedModelNameOf, type ModelHandleRow, type ModelIdentity, type ResolvedModelName } from "../modelHandle";
import { resolveShotTaskKind } from "../../generationShotKind";
import { modelKindForTaskKind } from "../../capabilityModeManifest";
import { GENERATION_DEFAULT_TASK_KINDS, type GenerationDefaultTaskKind } from "../../contracts/generationModelDefaultsContract";
import { LaneDomainFailure, toolArgumentsRejected } from "../../agentLane/laneToolContract";
import type { ToolInputIssue } from "../../agentLane/toolInputIssues";
import { admitNumber, SECONDS_KEYS } from "../../videoCapabilities/paramValue";
import { ASPECT_RATIO_SEMANTIC_KEY, sameAspectRatio } from "../../aspectRatioValue";
import { generationProblemFrom } from "../../generationProblem";
import { GENERATION_INPUT_INVALID_CODE } from "../admissionRejectionHints";
import { filmAndClipSeconds, planModelChoiceOf } from "../../storyboard/storyboardPlan";
import type { InAppWord } from "../../storyboard/shotFields";
import type { ShotWrite } from "../isShotWrite";
import { addAnchorsSchema, addShotsSchema, arrangeShotsSchema, updateShotsSchema } from "./writeVerbs";

export type { ResolvedModelName };
export type DraftShotModelDefaults = Readonly<Partial<Record<GenerationDefaultTaskKind, ModelIdentity>>>;
export type DraftShotModelIdentity = Readonly<{ providerId?: string; modelId: string; modeId?: string; variantId?: string }>;
type Plan = z.infer<typeof generationPlanInputSchema>;
type PlanShot = NonNullable<Extract<Plan, { operation: "create" }>["shots"]>[number];
type Update = z.infer<typeof updateShotsSchema>["items"][number];
type Add = z.infer<typeof addShotsSchema>;
type AddWord = Exclude<keyof Add, "shots" | "operationId" | "beforeShotId"> | keyof Add["shots"][number];
// `SHOT_FIELDS` 说软件里的助手能用这个词写一镜 → 它写镜头和改镜头的两个工具都得有这个词；反过来，工具里有的词下面 `project` 都得接住。
void ((word: InAppWord): AddWord & Exclude<keyof Update, "shotId" | "kind"> => word);
type LaneModelRow = ModelHandleRow & Readonly<{ kind?: string }>;
type Input = Omit<Update, "shotId"> & Pick<Add, "filmTableId" | "filmNote"> & Pick<Add["shots"][number], "filmRowIds"> & { kind?: StoryboardAuthorFields["kind"] };
const LIST_MODELS_NEXT = "Copy a full name exactly as list_models or the model index prints it.";

function modelNameRejected(tool: ShotWrite, issues: readonly ToolInputIssue[], unknown: Readonly<{ path: string; written: string; nearest?: string }> | undefined): LaneDomainFailure {
  const rejected = toolArgumentsRejected(tool, issues);
  if (!unknown) return new LaneDomainFailure(issues.every(issue => issue.allowed) ? { ...rejected, nextAction: LIST_MODELS_NEXT } : rejected);
  return new LaneDomainFailure({
    ...rejected,
    code: GENERATION_INPUT_INVALID_CODE,
    message: `${tool} could not complete the requested action (${GENERATION_INPUT_INVALID_CODE}): model ${unknown.written} is not in the model list for this message; nothing ran and nothing was charged.`,
    nextAction: LIST_MODELS_NEXT,
    problem: generationProblemFrom({ code: "unknown_model", field: unknown.path, ...(unknown.nearest ? { nearest: unknown.nearest } : {}) }),
  });
}

function kindFor(rows: readonly Pick<LaneModelRow, "kind">[], hasReferences: boolean) {
  const modelModes = GENERATION_DEFAULT_TASK_KINDS.filter(task => rows.some(row => row.kind === modelKindForTaskKind(task)));
  const result = resolveShotTaskKind({ modelModes, hasReferences });
  return result.ok ? result.taskKind : undefined;
}

export function projectShotWrite(tool: ShotWrite, args: unknown, rows: readonly LaneModelRow[], defaults: DraftShotModelDefaults) {
  const issues: ToolInputIssue[] = [], resolved: ResolvedModelName[] = [];
  let unknown: { path: string; written: string; nearest?: string } | undefined;
  const lookup = (written: string | undefined, path: string, taskKindOf: (matches: readonly LaneModelRow[]) => GenerationDefaultTaskKind | undefined, media?: Input["media"]): (DraftShotModelIdentity & { kind?: string }) | undefined => {
    if (written === undefined) return undefined;
    const hit = resolveModelForTask(rows, written, { taskKindOf, defaultFor: (taskKind) => defaults[taskKind] });
    if (hit.ok) {
      if (media && hit.row.kind && hit.row.kind !== media) {
        const other = hit.row.kind;
        const next = other === "image" || other === "video"
          ? `write media ${other}, or choose a model for ${media}` : `choose a model for ${media} from list_models`;
        if (!issues.some(issue => issue.path === path)) issues.push({ path, kind: "not_allowed", note: `${written} makes ${other}. Next: ${next}.` });
      }
      const name = resolvedModelNameOf(written, hit);
      if (name && !resolved.some(entry => entry.written === written && entry.model === name.model)) resolved.push(name);
      return {
        ...(hit.row.vendor && { providerId: hit.row.vendor }), modelId: hit.row.modelId, kind: hit.row.kind,
        ...(hit.modeId ? { modeId: hit.modeId } : {}),
        ...(hit.variantId ? { variantId: hit.variantId } : {}),
      };
    }
    const allowed = hit.reason === "ambiguous" ? hit.handles : hit.nearest;
    if (hit.reason !== "ambiguous" && !unknown) unknown = { path, written, ...(allowed[0] ? { nearest: allowed[0] } : {}) };
    if (!issues.some(issue => issue.path === path)) issues.push({ path, kind: "not_allowed", received: written, allowed,
      note: hit.reason === "ambiguous" ? "several vendors carry this model id and none is the user's default for this kind of task; pick one full name"
        : allowed.length ? "no model with this full name" : "no model with this name; call list_models for full names" });
    return undefined;
  };
  const project = (item: Input, index: number): ShotRevision["items"][number]["patch"] => {
    const { title, prompt, media, references, anchorIds, model, modeId, variantId, options, reset, aspectRatio, durationSec,
      firstFramePrompt, firstFrameModel, sceneId, kind, filmTableId, filmRowIds, filmNote, ...unhandled } = item;
    void (unhandled satisfies Record<string, never>);
    const path = tool === "update_shots" ? `items[${index}].` : "";
    const refs = Boolean(references?.length);
    const taskKind = media && kindFor([{ kind: media }], refs);
    const { kind: modelKind, ...identity } = lookup(model, path + "model", (matches) => taskKind ?? kindFor(matches, refs), media) ?? {};
    // A named video model may only take stills. Let the host choose its actual mode for an empty draft.
    const chooseMode = !refs && modelKind === media && tool === "add_shots";
    const still = lookup(firstFramePrompt || tool === "update_shots" ? firstFrameModel : undefined, path + "firstFrameModel", () => kindFor([{ kind: "image" }], refs));
    const parameters: Record<string, string | number | null> = Object.fromEntries([
      ...(reset ?? []).map(key => [key === "durationSec" ? "duration" : key, null]),
      ...(options ?? []).map(({ name, value }) => [name, value]),
    ]);
    // 照着一条拆过的片子写：每一镜都记得归哪张表（没写行号 = 原片没有、自己加的），剧本的秒数留给剪辑，拍的时候往上取整。
    const film = filmTableId
      ? filmAndClipSeconds({ tableNodeId: filmTableId, rowIds: filmRowIds ?? [], ...(filmNote && { note: filmNote }) }, durationSec)
      : undefined;
    const at = path || (kind ? `anchors[${index}].` : `shots[${index}].`);
    if (durationSec !== undefined) {
      if (SECONDS_KEYS.some(key => parameters[key] != null && admitNumber(parameters[key]) !== durationSec)) {
        issues.push({ path: at + "durationSec", kind: "not_allowed", note: "Conflicting lengths. Next: keep one durationSec and remove the length from options." });
      }
      parameters.duration = film?.clipSeconds ?? durationSec;
    }
    if (aspectRatio !== undefined) {
      const other = parameters[ASPECT_RATIO_SEMANTIC_KEY];
      if (other != null && other !== aspectRatio && !sameAspectRatio(aspectRatio, other)) {
        issues.push({ path: path + "aspectRatio", kind: "not_allowed", note: "Conflicting ratios. Next: keep one aspectRatio and remove the ratio from options." });
      }
      parameters[ASPECT_RATIO_SEMANTIC_KEY] = aspectRatio;
    }
    if (filmRowIds?.length && !filmTableId) {
      issues.push({ path: at + "filmRowIds", kind: "not_allowed", note: "Row ids need the table they belong to. Next: add filmTableId, the shot table's node id from look_at_canvas." });
    }
    const storyboard: StoryboardAuthorFields = {
      ...(kind && { kind }), ...(anchorIds && { anchorIds }), ...(sceneId && { sceneId }),
      ...(film && { learnedFrom: film.learnedFrom }),
      ...(firstFramePrompt || still ? { keyframe: {
        ...(firstFramePrompt && { enabled: true, prompt: firstFramePrompt }),
        ...(still && planModelChoiceOf({ modelKey: still.modelId, modelVendor: still.providerId, modeId: still.modeId, variantId: still.variantId })),
      } } : {}),
    };
    return {
      ...identity, ...(modeId && { modeId }), ...(variantId && { variantId }), ...(taskKind && !chooseMode && { taskKind }),
      ...(title && { title }), ...(prompt !== undefined && { prompt }), ...(references && { references: references.map(assetId => ({ assetId })) }),
      ...(Object.keys(storyboard).length && { storyboard }), ...(Object.keys(parameters).length && { parameters }),
    };
  };
  let params: Plan | ShotRevision | ShotArrangement;
  if (tool === "arrange_shots") {
    const { operationId, remove, move, duplicate, title } = arrangeShotsSchema.parse(args);
    params = {
      operation: "patch",
      ...(operationId && { operationId }),
      arrange: {
        ...(remove?.length && { remove }),
        ...(move && { move }),
        ...(duplicate && { duplicate }),
        ...(title && { title }),
      },
    };
  } else if (tool === "update_shots") {
    const { operationId, items } = updateShotsSchema.parse(args);
    params = { operation: "patch", ...(operationId && { operationId }),
      items: items.map(({ shotId, ...fields }, i) => ({ shotId, patch: project(fields, i) })) };
  } else {
    const { operationId, ...input } = tool === "add_shots" ? addShotsSchema.parse(args) : addAnchorsSchema.parse(args);
    let shots: PlanShot[];
    let beforeShotId: string | undefined;
    if ("shots" in input) {
      const { shots: batch, beforeShotId: before, ...settings } = input;
      beforeShotId = before;
      shots = batch.map((row, i) => ({ ...project({ ...settings, ...row }, i), role: "shot" }));
    } else {
      const { anchors, ...settings } = input;
      shots = anchors.map((card, i) => ({ ...project({ ...settings, media: "image", ...card }, i), role: "anchor" }));
    }
    params = operationId && operationId !== "new"
      ? { operation: "extend", operationId, shots, ...(beforeShotId && { beforeShotId }) }
      : { operation: "create", shots, cardHidden: true, ...(operationId && { newPlan: true }), ...(beforeShotId && { beforeShotId }) };
  }
  if (issues.length) throw modelNameRejected(tool, issues, unknown);
  return { params, resolved };
}
