// A draft may adapt a supported setting. Nothing reaches pricing until the normal contract accepts the resulting candidate.
import { WRITTEN_SHOT_IDS, type GenerationEditEffect } from "../shared/agentLane/draftCanvasLanding";
import { resolutionTier } from "../shared/modelArchetypes/channelFacts";
import { admitNumber, admitParamValue, isFiniteNumber, SECONDS_KEYS } from "../shared/videoCapabilities/paramValue";
import { nearestWhole } from "../shared/videoCapabilities/paramConstraints";
import { ContractCompilationError, formatAllowedModelOptions, matchesNumericAuto, type PlanCandidate } from "./executionContract";
import { modelHandleOf } from "../shared/agentCapabilities/modelHandle";
import { GenerationRefusal } from "./transportFailure";
import { generationProblemNextActionEn } from "../shared/generationProblem";
import { generationPlanningHintType } from "./generationPlanningParameters";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import type { ShotAddress, ShotRevision, StoryboardAuthorFields } from "../shared/agentCapabilities/generationPlanSchemas";
import { planAnchorSchema, planShotSchema } from "../shared/storyboard/storyboardPlanSchema";
import { generationShotKind } from "../shared/generationShotKind";
import type { ParameterField } from "./moduleManifest";

type Schema = Readonly<Record<string, ParameterField>>;
export type DraftParameterAdjustment = Readonly<{
  shotId?: string;
  field: string;
  requested: unknown;
  applied: unknown;
  allowed?: readonly (string | number | boolean)[];
  min?: number;
  max?: number;
  reason: string;
}>;
/** Hold validated edits until every addressed draft has been checked. */
export type DraftStage = (apply: (saved: (shotId: string) => void) => Promise<DraftSettingReceipt & Record<string, unknown>>) => void;
export type DraftSettingReceipt = {
  [WRITTEN_SHOT_IDS]?: readonly string[];
  editEffects?: readonly GenerationEditEffect[];
  adjustments?: readonly DraftParameterAdjustment[];
  clearedParameters?: readonly string[];
  availableOptions?: Readonly<Record<string, string>>;
};
export type AuthorInput = { role?: string; storyboard?: StoryboardAuthorFields };
export type AuthoredCandidate = {
  candidate: PlanCandidate;
  storyboard?: StoryboardAuthorFields;
  adjustments: DraftParameterAdjustment[];
  clearedParameters: string[];
  availableOptions?: Readonly<Record<string, string>>;
  /** 文稿的一行存的那一份：方式只留点过名的，参考写明落哪一格。 */
  row?: PlanCandidate;
};

function closest<T>(items: readonly T[], target: number, rank: (item: T) => number | undefined): T | undefined {
  let chosen: T | undefined, distance = Infinity, best = Infinity;
  for (const item of items) {
    const value = rank(item);
    if (value === undefined) continue;
    const delta = Math.abs(value - target);
    if (delta < distance || (delta === distance && value < best)) {
      chosen = item;
      distance = delta;
      best = value;
    }
  }
  return chosen;
}

const seconds = (raw: unknown) => {
  const n = admitNumber(raw);
  return n !== undefined && n > 0 ? n : null;
};

/** Leave editorial fields with the story. A duration must have just one owner before admission. */
export function authorInputs(candidate: PlanCandidate, { role, storyboard }: AuthorInput = {}) {
  const clearedParameters: string[] = [];
  if (!storyboard) return { candidate, clearedParameters };
  const { durationSec, ...kept } = storyboard;
  if (durationSec !== undefined) {
    if (SECONDS_KEYS.some(key => candidate.parameters[key] != null && admitNumber(candidate.parameters[key]) !== durationSec)) {
      throw new ContractCompilationError("durationSec: two different durations. Next: specify one durationSec.");
    }
    candidate = { ...candidate, parameters: { ...candidate.parameters, duration: durationSec } };
  }
  for (const key of Object.keys(kept) as (keyof typeof kept)[]) {
    const allowedLegacyKeyframe = role !== "anchor" && key === "keyframe" && generationShotKind({ candidate, role }) !== "image";
    if ((key === "keyframe" && generationShotKind({ candidate, role }) === "image")
      || (!allowedLegacyKeyframe && !(key in (role === "anchor" ? planAnchorSchema : planShotSchema).shape))) {
      delete kept[key];
      clearedParameters.push(key);
    }
  }
  return { candidate, storyboard: kept, clearedParameters };
}

export function admitAuthoredDurationWithAdjustment(
  candidate: PlanCandidate, parameterSchema: Schema,
): { candidate: PlanCandidate; adjustment?: DraftParameterAdjustment; cleared?: string } {
  const written = SECONDS_KEYS.filter(key => Object.prototype.hasOwnProperty.call(candidate.parameters, key) && candidate.parameters[key] != null);
  if (!written.length) return { candidate };
  const durationKey = written[0]!;
  const requested = candidate.parameters[durationKey];
  // 只接受这个键明列的自动值；不能借另一个时长键的声明，也不能同时指定秒数。
  const selected = parameterSchema[durationKey];
  if (written.length === 1 && (matchesNumericAuto(selected, requested)
    || (requested === "auto" && selected?.type === "enum" && selected.enum?.includes(requested)))) return { candidate };
  const value = seconds(requested);
  const allowedKeys = Object.keys(parameterSchema).sort();
  const model = `${candidate.providerId}/${candidate.modelId}`;
  if (value === null) {
    throw new ContractCompilationError(
      `时长要写成正的秒数（durationSec），收到的是 ${JSON.stringify(requested)}。`,
      { code: "parameter_type_mismatch", path: "durationSec", expectedType: "number", allowedKeys },
    );
  }
  if (written.some(key => seconds(candidate.parameters[key]) !== value)) {
    throw new ContractCompilationError("durationSec: two different durations. Next: specify one durationSec.");
  }
  const fieldKey = SECONDS_KEYS.find(key => parameterSchema[key] !== undefined);
  const rest = { ...candidate.parameters };
  for (const key of written) delete rest[key];
  if (!fieldKey) return { candidate: { ...candidate, parameters: rest }, cleared: "durationSec" };
  const field = parameterSchema[fieldKey]!;
  if (field.enum && field.enum.length > 0) {
    const matched = field.enum.find((option) => seconds(option) === value);
    if (matched !== undefined) {
      return { candidate: { ...candidate, parameters: { ...rest, [fieldKey]: matched } } };
    }
    const numericOptions = field.enum
      .map((raw) => ({ raw, sec: seconds(raw) }))
      .filter((entry): entry is { raw: string | number | boolean; sec: number } => entry.sec !== null);
    const maxOptionSec = numericOptions.length > 0 ? Math.max(...numericOptions.map((item) => item.sec)) : 0;
    if (numericOptions.length === 0 || value > maxOptionSec * 2) {
      const allowed = field.enum.map((option) => String(option));
      throw new ContractCompilationError(
        `${model} 只支持 ${allowed.join(" / ")} 秒，收到 ${value} 秒。请从这几档里选一个写进 durationSec，或者拆成多镜。`,
        { code: "parameter_not_in_enum", path: "durationSec", allowedValues: [...field.enum], allowedKeys },
        { code: "duration_not_in_mode", field: "durationSec", model, value, allowed },
      );
    }
    const nearest = closest(numericOptions, value, entry => entry.sec)!;
    const allowedNums = numericOptions.map((item) => item.sec);
    return {
      candidate: { ...candidate, parameters: { ...rest, [fieldKey]: nearest.raw } },
      adjustment: {
        field: "durationSec",
        requested: value,
        applied: nearest.sec,
        allowed: allowedNums,
        reason: `${model} supports ${allowedNums.join("/")}s; snapped requested ${value}s to nearest valid ${nearest.sec}s. Tell the user the clip duration was adjusted to ${nearest.sec}s.`,
      },
    };
  }
  if (field.max !== undefined && value > field.max * 2) {
    throw new ContractCompilationError(
      `${model} 的单镜时长只能在 ${field.min ?? "不限"}～${field.max} 秒之间，收到 ${value} 秒。请改成这个范围里的单镜秒数，或拆成多个镜头。`,
      {
        code: "parameter_out_of_range", path: "durationSec",
        ...(field.min !== undefined ? { min: field.min } : {}),
        max: field.max,
        allowedKeys,
      },
      {
        code: "duration_not_in_mode", field: "durationSec", model, value,
        ...(field.min !== undefined ? { min: field.min } : {}),
        max: field.max,
      },
    );
  }
  let applied = value;
  if (field.min !== undefined && applied < field.min) applied = field.min;
  if (field.max !== undefined && applied > field.max) applied = field.max;
  if (field.type === "integer" && !Number.isInteger(applied)) {
    applied = nearestWhole(applied);
    if (field.min !== undefined && applied < field.min) applied = field.min;
    if (field.max !== undefined && applied > field.max) applied = field.max;
  }
  const storedValue = field.type === "string" ? String(applied) : applied;
  if (applied !== value) {
    const rangeLabel = `${field.min ?? 1}–${field.max ?? "∞"}s`;
    return {
      candidate: { ...candidate, parameters: { ...rest, [fieldKey]: storedValue } },
      adjustment: {
        field: "durationSec",
        requested: value,
        applied,
        ...(field.min !== undefined ? { min: field.min } : {}),
        ...(field.max !== undefined ? { max: field.max } : {}),
        reason: `${model} supports ${rangeLabel}; snapped requested ${value}s to nearest valid ${applied}s. Tell the user the clip duration was adjusted to ${applied}s.`,
      },
    };
  }
  return { candidate: { ...candidate, parameters: { ...rest, [fieldKey]: storedValue } } };
}

function admittedValue(field: ParameterField, raw: unknown) {
  if (field.type === "boolean" && typeof raw === "string" && /^(true|false)$/i.test(raw)) return raw.toLowerCase() === "true";
  return admitParamValue({ type: field.type === "enum" ? "select" : field.type, options: field.enum?.map(value => ({ value })) }, raw);
}

function authoredOption(field: ParameterField, value: unknown): { value: unknown; reason?: string } {
  if (field.enum?.length) {
    const exact = field.enum.find(x => Object.is(x, value)) ?? field.enum.find(x =>
      typeof value === "string" && String(x).toLowerCase() === value.toLowerCase());
    if (exact !== undefined) return { value: exact };
    const rank = resolutionTier(value) ? (item: unknown) => resolutionTier(item)?.weight : admitNumber;
    const wanted = rank(value);
    const nearest = wanted === undefined ? undefined : closest(field.enum, wanted, rank);
    if (nearest !== undefined) return { value: nearest, reason: "nearest offered setting" };
    const preset = field.enum.find(item => Object.is(item, field.default));
    return { value: preset ?? null, reason: "not an offered option, reset to the model default" };
  }
  if (!isFiniteNumber(value) || matchesNumericAuto(field, value)) return { value };
  const step = field.type === "integer" ? nearestWhole(value) : value;
  const applied = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, step));
  return applied === value ? { value } : { value: applied, reason: "nearest allowed value" };
}

function modelOptionsLabel(candidate: Pick<PlanCandidate, "providerId" | "modelId" | "variantId" | "modeId">): string {
  const handle = modelHandleOf({ vendor: candidate.providerId, modelId: candidate.modelId });
  const variant = candidate.variantId ? ` (variant=${candidate.variantId})` : "";
  const mode = candidate.modeId ? ` [mode=${candidate.modeId}]` : "";
  return `${handle}${variant}${mode}`;
}

/** The declared controls, the in-app planning hints, and this shot's request are the only inputs. */
export function admitAuthoredSettings(base: AuthoredCandidate, fields: Schema): AuthoredCandidate {
  if (!Object.keys(base.candidate.parameters).length) return base;
  const duration = admitAuthoredDurationWithAdjustment(base.candidate, fields);
  const adjustments = [...base.adjustments, ...(duration.adjustment ? [duration.adjustment] : [])];
  const clearedParameters = [...base.clearedParameters, ...(duration.cleared ? [duration.cleared] : [])];
  const { candidate } = duration;
  const parameters = { ...candidate.parameters };
  let optionMismatch = false;
  for (const [key, requested] of Object.entries(parameters)) {
    if (requested == null || SECONDS_KEYS.some(name => key === name)) continue;
    const field = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
    if (!field) {
      if (generationPlanningHintType(key)) continue;
      delete parameters[key];
      clearedParameters.push(key);
      optionMismatch = true;
      continue;
    }
    const { value, reason } = authoredOption(field, admittedValue(field, requested));
    if (reason) {
      adjustments.push({ field: key, requested, applied: value, reason });
      optionMismatch = true;
    }
    if (value === null) delete parameters[key];
    else parameters[key] = value;
  }
  const availableOptions = optionMismatch
    ? { ...base.availableOptions, [modelOptionsLabel(candidate)]: formatAllowedModelOptions(fields) }
    : base.availableOptions;
  return { candidate: { ...candidate, parameters }, adjustments, clearedParameters, ...(availableOptions ? { availableOptions } : {}) };
}

export type DraftIssue = { index: number; shotId?: string; error: unknown };

/** Keep the domain code and structured admission facts. Never forward an unclassified host exception as user input. */
export function rejectInvalidShots(issues: DraftIssue[], list: "shots" | "nodes" = "shots"): void {
  if (!issues.length) return;
  const sorted = issues.sort((a, b) => a.index - b.index);
  const lines = sorted.map(({ index, shotId, error }) => {
    if (!(error instanceof GenerationRefusal || error instanceof ContractCompilationError)) throw error;
    const problem = error.problem;
    const field = problem?.field ?? (error instanceof ContractCompilationError ? error.rejection?.path : undefined);
    const path = field?.replace(/^candidate\.modelId$/, "model");
    const target = `${list}[${index}]${path ? "." + path : ""}${shotId ? " (" + shotId + ")" : ""}`;
    const allowed = problem?.allowed?.length ? `Use one of: ${problem.allowed.join(", ")}.` : undefined;
    const next = generationProblemNextActionEn(problem) ?? allowed ?? "Correct this field as indicated and retry the draft.";
    return `${target}: ${error.message}${error.message.includes("Next:") ? "" : " Next: " + next}`;
  });
  const first = sorted[0]!.error as GenerationRefusal | ContractCompilationError;
  first.message = lines.join("\n");
  throw first;
}

/** Only a visual card on the addressed draft can feed an image slot. Report partial drops too. */
export function noteUnlinkedCards(receipt: DraftSettingReceipt, requested?: readonly string[], applied: readonly string[] = []): void {
  if (!requested?.some(id => !applied.includes(id))) return;
  receipt.adjustments = [...(receipt.adjustments ?? []), {
    field: "anchorIds", requested, applied,
    reason: "Some cards could not be linked. Name character, place or prop cards from the same draft and pass its operationId. A card without a picture sends nothing: write its words in this shot's prompt.",
  }];
}

export function settingReceipt(shots: readonly ({ shotId: string } & DraftSettingReceipt)[]): DraftSettingReceipt {
  const adjustments = shots.flatMap(({ shotId, adjustments }) => adjustments?.map(item => ({ ...item, shotId })) ?? []);
  const cleared = new Set(shots.flatMap(shot => shot.clearedParameters ?? []));
  const availableOptions: Record<string, string> = {};
  for (const shot of shots) {
    if (!shot.availableOptions) continue;
    for (const [model, spec] of Object.entries(shot.availableOptions)) availableOptions[model] = spec;
  }
  return {
    [WRITTEN_SHOT_IDS]: shots.map(shot => shot.shotId),
    ...(adjustments.length ? { adjustments } : {}),
    ...(cleared.size ? { clearedParameters: [...cleared] } : {}),
    ...(Object.keys(availableOptions).length ? { availableOptions } : {}),
  };
}

export type RevisionItem = ShotRevision["items"][number];

function mergeEdit(left: RevisionItem["patch"], right: RevisionItem["patch"]): RevisionItem["patch"] {
  const fields = { ...left.storyboard, ...right.storyboard };
  if (left.storyboard?.keyframe && right.storyboard?.keyframe) fields.keyframe = { ...left.storyboard.keyframe, ...right.storyboard.keyframe };
  return {
    ...left, ...right, ...(Object.keys(fields).length ? { storyboard: fields } : {}),
    ...(left.parameters || right.parameters ? { parameters: { ...left.parameters, ...right.parameters } } : {}),
  };
}

/** A node id is an address, never an instruction to pick the latest plan. */
export function collectShotEdits(revision: ShotRevision, target: GenerationInvocationContext["storyboardTarget"], options: ShotAddress[]) {
  const { items } = revision;
  const choices = options.filter(row => !revision.operationId || row.operationId === revision.operationId);
  const groups = new Map<string, { sourceDocumentId?: string; edits: Map<string, RevisionItem> }>();
  const unchanged: string[] = [], issues: string[] = [];
  for (const [index, { shotId: id, patch }] of items.entries()) {
    const matches = choices.filter(row => row.shotId === id || row.nodeIds.includes(id));
    const path = `items[${index}].shotId: ${id}`, hit = matches[0];
    if (!hit) {
      const known = [...new Set(choices.map(row => row.shotId))].slice(0, 40);
      issues.push(/^(shot|anchor)-\d+$/.test(id) || target
        ? `${path} is not in this plan. Next: use one of ${known.join(", ") || "the ids in the selected storyboard"}.`
        : `${path} has no matching draft. Next: change it on its card, or write a new one with add_shots.`);
    } else if (matches.length > 1) {
      issues.push(`${path} is in multiple plans. Next: add operationId ${matches.map(row => row.operationId + " (" + JSON.stringify(row.title ?? "") + ")").join(" or ")}.`);
    } else if (target?.shotIds && (target.designId !== hit.operationId || !target.shotIds.includes(hit.shotId))) {
      issues.push(`${path} is outside this selection. Next: use only ${target.shotIds.join(", ")}.`);
    } else if (Object.keys(patch).length === 0) {
      unchanged.push(id);
    } else {
      const { operationId, shotId, sourceDocumentId } = hit;
      const group = groups.get(operationId) ?? { sourceDocumentId, edits: new Map<string, RevisionItem>() };
      if (group.sourceDocumentId !== sourceDocumentId) issues.push(`${path} has conflicting plan addresses. Next: check the current plan before retrying.`);
      group.edits.set(shotId, { shotId, patch: mergeEdit(group.edits.get(shotId)?.patch ?? {}, patch) });
      groups.set(operationId, group);
    }
  }
  return { groups, unchanged, issues };
}
