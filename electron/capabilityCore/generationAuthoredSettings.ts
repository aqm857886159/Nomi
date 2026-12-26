// A draft may adapt a supported setting. Nothing reaches pricing until the normal contract accepts the resulting candidate.
import { WRITTEN_SHOT_IDS, type GenerationEditEffect } from "../shared/agentLane/draftCanvasLanding";
import { resolutionTier } from "../shared/modelArchetypes/channelFacts";
import { admitNumber, admitParamValue, isFiniteNumber, SECONDS_KEYS } from "../shared/videoCapabilities/paramValue";
import { ContractCompilationError, type PlanCandidate } from "./executionContract";
import { GenerationRefusal } from "./transportFailure";
import { generationProblemNextActionEn } from "../shared/generationProblem";
import { generationPlanningHintType } from "./generationPlanningParameters";
import type { StoryboardAuthorFields } from "../shared/agentCapabilities/generationPlanSchemas";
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
};
export type AuthorInput = { role?: string; storyboard?: StoryboardAuthorFields };
export type AuthoredCandidate = { candidate: PlanCandidate; storyboard?: StoryboardAuthorFields; adjustments: DraftParameterAdjustment[]; clearedParameters: string[] };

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
    if ((key === "keyframe" && generationShotKind({ candidate, role }) === "image")
      || (role !== "anchor" && key in planAnchorSchema.shape && !(key in planShotSchema.shape))) {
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
  const requested = candidate.parameters[written[0]!];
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
    applied = Math.ceil(applied - 0.5);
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
  if (!isFiniteNumber(value) || field.autoValue === value) return { value };
  const step = field.type === "integer" ? Math.ceil(value - 0.5) : value;
  const applied = Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, step));
  return applied === value ? { value } : { value: applied, reason: "nearest allowed value" };
}

/** The declared controls, the in-app planning hints, and this shot's request are the only inputs. */
export function admitAuthoredSettings(base: AuthoredCandidate, fields: Schema): AuthoredCandidate {
  if (!Object.keys(base.candidate.parameters).length) return base;
  const duration = admitAuthoredDurationWithAdjustment(base.candidate, fields);
  const adjustments = [...base.adjustments, ...(duration.adjustment ? [duration.adjustment] : [])];
  const clearedParameters = [...base.clearedParameters, ...(duration.cleared ? [duration.cleared] : [])];
  const { candidate } = duration;
  const parameters = { ...candidate.parameters };
  for (const [key, requested] of Object.entries(parameters)) {
    if (requested == null || SECONDS_KEYS.some(name => key === name)) continue;
    const field = Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : undefined;
    if (!field) {
      if (generationPlanningHintType(key)) continue;
      delete parameters[key];
      clearedParameters.push(key);
      continue;
    }
    const { value, reason } = authoredOption(field, admittedValue(field, requested));
    if (reason) adjustments.push({ field: key, requested, applied: value, reason });
    if (value === null) delete parameters[key];
    else parameters[key] = value;
  }
  return { candidate: { ...candidate, parameters }, adjustments, clearedParameters };
}

export type DraftIssue = { index: number; shotId?: string; error: unknown };

/** Keep the domain code and structured admission facts. Never forward an unclassified host exception as user input. */
export function rejectInvalidShots(issues: DraftIssue[]): void {
  if (!issues.length) return;
  const sorted = issues.sort((a, b) => a.index - b.index);
  const lines = sorted.map(({ index, shotId, error }) => {
    if (!(error instanceof GenerationRefusal || error instanceof ContractCompilationError)) throw error;
    const problem = error.problem;
    const field = problem?.field ?? (error instanceof ContractCompilationError ? error.rejection?.path : undefined);
    const path = field?.replace(/^candidate\.modelId$/, "model");
    const target = `shots[${index}]${path ? "." + path : ""}${shotId ? " (" + shotId + ")" : ""}`;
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
    reason: "Some cards could not be linked. Use visual card IDs from the same draft and pass its operationId.",
  }];
}

const ON_SCREEN_TEXT_RE = /【\s*(?:字幕|Subtitle|屏幕文字|画面文字|On-screen text)\s*[:：][^】]+】/gi;
const DIALOGUE_LINE_RE = /(?:^|[\n。！？；;])\s*([^\n:：()（）【】]{1,24}?)\s*(?:[（(][^）)\n]{1,24}[）)])?\s*[:：]\s*([^\n]+)/gu;
const QUOTED_DIALOGUE_RE = /[“「"]([^”」"\n]{2,})[”」"]/g;
const NON_SPEAKER_LABEL_RE = /^(?:镜头|画面|景别|运镜|时长|比例|风格|场景|音乐|音效|备注|Shot|Camera|Style|Scene|Audio|SFX|BGM|Note|Action|Visual|Lighting|Prompt)$/i;

const compactText = (text: string): string => text.replace(/\s+/g, " ").trim();

export type PreservablePromptContent = Readonly<{
  dialogue: readonly string[];
  names: readonly string[];
  onScreenText: readonly string[];
}>;

/** Extract dialogue lines, speaker names, and on-screen text/subtitle tags from a shot prompt. */
export function extractPreservablePromptContent(prompt: string): PreservablePromptContent {
  if (!prompt || !prompt.trim()) return { dialogue: [], names: [], onScreenText: [] };
  const onScreenText = [...new Set((prompt.match(ON_SCREEN_TEXT_RE) ?? []).map(compactText))];
  const dialogue = new Set<string>();
  const names = new Set<string>();
  for (const match of prompt.matchAll(DIALOGUE_LINE_RE)) {
    const speaker = compactText(match[1] ?? "");
    const line = compactText(match[2] ?? "");
    if (!speaker || !line || NON_SPEAKER_LABEL_RE.test(speaker)) continue;
    names.add(speaker);
    dialogue.add(`${speaker}: ${line}`);
  }
  for (const match of prompt.matchAll(QUOTED_DIALOGUE_RE)) {
    const quoted = compactText(match[1] ?? "");
    if (quoted && ![...dialogue].some(item => item.includes(quoted))) dialogue.add(`"${quoted}"`);
  }
  return { dialogue: [...dialogue], names: [...names], onScreenText };
}

/**
 * When a prompt rewrite explicitly removes dialogue, speaker names, or on-screen text tags that
 * were present in the previous shot, record every dropped item loudly in the receipt instead of
 * letting it vanish silently. Untouched edits (no prompt change) never trigger a drop notice.
 */
export function noteDroppedPromptContent(
  receipt: DraftSettingReceipt,
  previousPrompt: string | undefined,
  nextPrompt: string | undefined,
  previousTitle?: string,
  nextTitle?: string,
): void {
  const dropped: string[] = [];
  if (typeof previousPrompt === "string" && typeof nextPrompt === "string" && previousPrompt !== nextPrompt) {
    const prior = extractPreservablePromptContent(previousPrompt);
    const nextCompact = compactText(nextPrompt);
    const nextLower = nextCompact.toLowerCase();
    for (const tag of prior.onScreenText) {
      if (!nextLower.includes(tag.toLowerCase())) dropped.push(`onScreenText ${tag}`);
    }
    for (const line of prior.dialogue) {
      const colonIdx = line.indexOf(":");
      const spoken = colonIdx >= 0 ? line.slice(colonIdx + 1).trim() : line.replace(/^[“「"]|[”」"]$/g, "");
      if (spoken && !nextLower.includes(spoken.toLowerCase())) dropped.push(`dialogue ${line}`);
    }
    for (const name of prior.names) {
      if (!nextLower.includes(name.toLowerCase())) dropped.push(`name ${name}`);
    }
  }
  if (previousTitle && nextTitle !== undefined && compactText(nextTitle) !== compactText(previousTitle)) {
    if (!nextTitle.trim()) dropped.push(`name ${compactText(previousTitle)}`);
  }
  if (dropped.length === 0) return;
  receipt.adjustments = [...(receipt.adjustments ?? []), {
    field: "prompt",
    requested: dropped,
    applied: "removed",
    reason: `Explicitly dropped from shot: ${dropped.join("; ")}. Tell the user clearly if this removal was not requested.`,
  }];
}

export function settingReceipt(shots: readonly ({ shotId: string } & DraftSettingReceipt)[]): DraftSettingReceipt {
  const adjustments = shots.flatMap(({ shotId, adjustments }) => adjustments?.map(item => ({ ...item, shotId })) ?? []);
  const cleared = new Set(shots.flatMap(shot => shot.clearedParameters ?? []));
  return {
    [WRITTEN_SHOT_IDS]: shots.map(shot => shot.shotId),
    ...(adjustments.length ? { adjustments } : {}),
    ...(cleared.size ? { clearedParameters: [...cleared] } : {}),
  };
}
