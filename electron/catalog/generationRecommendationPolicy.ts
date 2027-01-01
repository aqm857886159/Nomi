import { CANONICAL_MODEL_IDS } from "../shared/modelCanonicalIds";
import { compareVendorLanding } from "../shared/contracts/vendorPreference";
import { pickSavedGenerationModel, type GenerationModelDefaults } from "../shared/contracts/generationModelDefaultsContract";
import { GENERATION_RECOMMENDATION_TASK_KINDS, type GenerationRecommendationChoice, type GenerationRecommendationSnapshot, type GenerationRecommendationTaskKind, type GenerationTaskRecommendation } from "../shared/contracts/generationRecommendationContract";
import { pickStarterVideoModels, STARTER_SHORT_MAX_SECONDS } from "../shared/generationAutoPolicy";
import { resolveModelArchetype } from "../shared/modelArchetypes";
import { isLayerSplitMode, layerSplitModeOf, layerSplitWireReady } from "../shared/modelArchetypes/modeForInputs";
import type { ModelNameSource } from "../shared/modelArchetypes/modelNameSource";
import { modelKindForTaskKind } from "../shared/capabilityModeManifest";
import { modeDurationRange } from "../shared/videoCapabilities/paramConstraints";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { rowServesMode, type PublishedExecution } from "../shared/modelPublication";
import type { ModelAvailability } from "../shared/modelAvailability";
import { resolveCustomCallExecution } from "./customCallMode";
import { bodyReferencedParamKeys } from "./paramTranslate";
import { selectTaskMapping, type Mapping, type Model } from "./types";

/** The model ladders belong to the host's recommendation policy, not to a model menu. */
export const IMAGE_AUTO_MODEL_LADDER = [
  "gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst",
  "gemini-nano-banana-2.1", "gemini-nano-banana-2.1-ext", "gemini-3-pro-image-preview",
  "doubao-seedream-5-0-pro", "gpt-image-2.5-flare", "gpt-image-2", "nano-banana-2", "doubao-seedream-4.5",
] as const;

export const VIDEO_AUTO_MODEL_LADDER = [
  "doubao-seedance-2.5", "doubao-seedance-2.0", "wan3.0-video", "kling-v4", "MiniMax-H3", "kling-3.0-turbo",
  "kling-v3", "wan2.7", "veo3.1-fast", "MiniMax-Hailuo-2.3", "viduq3-pro", "viduq3",
] as const;

const DEFAULT_SOUND_MODEL_KEY = "seed-audio-1.5";

/** Rows have already passed the same publication and availability projection as the renderer catalog. */
export type GenerationRecommendationRow = Model & PublishedExecution & { availability: ModelAvailability; modelNameSource?: ModelNameSource };
export type ModelAilingProbe = (identity: Pick<Model, "vendorKey" | "modelKey">) => boolean;

function rankedKeys(ladder: readonly string[]): ReadonlyMap<string, number> {
  const ranks = new Map<string, number>();
  ladder.forEach((key, index) => {
    ranks.set(key, index);
    const canonical = CANONICAL_MODEL_IDS[key];
    if (canonical && !ranks.has(canonical)) ranks.set(canonical, index);
  });
  return ranks;
}
const IMAGE_RANKS = rankedKeys(IMAGE_AUTO_MODEL_LADDER);
const VIDEO_RANKS = rankedKeys(VIDEO_AUTO_MODEL_LADDER);

function ladderRank(row: GenerationRecommendationRow): number {
  const ranks = row.kind === "image" ? IMAGE_RANKS : VIDEO_RANKS;
  return Math.min(...[row.modelKey, row.modelAlias].flatMap((key) => key
    ? [ranks.get(key) ?? Number.MAX_SAFE_INTEGER, ranks.get(CANONICAL_MODEL_IDS[key] ?? "") ?? Number.MAX_SAFE_INTEGER]
    : [Number.MAX_SAFE_INTEGER]));
}

const identity = ({ vendorKey, modelKey }: GenerationRecommendationRow) => ({ vendorKey, modelKey });
const identityKey = ({ vendorKey, modelKey }: Pick<Model, "vendorKey" | "modelKey">) => JSON.stringify([vendorKey, modelKey]);

function specialize(row: GenerationRecommendationRow, mappings: Mapping[]) {
  const archetype = resolveModelArchetype(row, { variant: { variantId: undefined, modelId: row.modelKey } });
  const modes = archetype?.modes ?? [];
  const onlySpecialist = modes.length > 0 && modes.every((mode) => mode.id === "upscale" || isLayerSplitMode(mode));
  const sample = row.modelKey.toLowerCase().endsWith("-sample") || Boolean(archetype?.sampleOf);
  const upscaleMode = modes.find((mode) => mode.id === "upscale");
  const layerMode = layerSplitModeOf(archetype);
  const route = (modeId: string) => {
    const mapping = selectTaskMapping(mappings, row.vendorKey, "image_edit", row.modelKey, modeId);
    const script = Boolean(resolveCustomCallExecution(row, {
      kind: "image_edit", prompt: "", extras: { archetype: { id: archetype?.id, modeId } },
    }, mapping));
    return { mapping, script };
  };
  const upscale = upscaleMode ? route(upscaleMode.id) : null;
  const layers = layerMode ? route(layerMode.id) : null;
  const layerWire = Boolean(layers?.mapping && layerSplitWireReady(bodyReferencedParamKeys(layers.mapping.create.body)));
  return {
    recognized: Boolean(archetype), sample, onlySpecialist,
    longTasks: new Set(modes.filter((mode) => (modeDurationRange(mode)?.max ?? 0) > STARTER_SHORT_MAX_SECONDS)
      .map((mode) => modeTransportFor(mode, archetype, row.vendorKey))),
    dedicatedUpscale: modes.length > 0 && modes.every((mode) => mode.id === "upscale"),
    upscale: Boolean(upscale && (upscale.mapping || upscale.script)),
    layerWire, layerScript: Boolean(layers?.script), layerLimit: layerMode?.layerSplit?.maxLayers ?? 0,
  };
}

type RankedRow = ReturnType<typeof specialize> & {
  row: GenerationRecommendationRow;
  index: number;
  ailing: boolean;
  rank: number;
};

/** Main-process policy: one ordered list of executable addresses per task and duration range. */
export function buildGenerationRecommendations(input: {
  rows: readonly GenerationRecommendationRow[];
  mappings: Mapping[];
  defaults: GenerationModelDefaults;
  orderedVendorKeys?: readonly string[];
  isAiling?: ModelAilingProbe;
}): GenerationRecommendationSnapshot {
  const { rows, mappings, defaults, orderedVendorKeys = [], isAiling = () => false } = input;
  const seen = new Set<string>();
  const ranked: RankedRow[] = [];
  for (const [index, row] of rows.entries()) {
    if (!row.vendorKey || !row.modelKey || seen.has(identityKey(row))) continue;
    seen.add(identityKey(row));
    // Layer-split onboarding also needs to know which disconnected providers have the required wire.
    if (row.availability.usable !== true && row.kind !== "image") continue;
    if (row.kind === "text") continue;
    ranked.push({ row, index, ailing: isAiling(row), rank: ladderRank(row), ...specialize(row, mappings) });
  }

  const vendorThenIndex = (a: RankedRow, b: RankedRow) => compareVendorLanding(a.row.vendorKey, b.row.vendorKey, orderedVendorKeys) || a.index - b.index;
  const byHealth = (a: RankedRow, b: RankedRow) => Number(a.ailing) - Number(b.ailing);
  const ordinary = (a: RankedRow, b: RankedRow) => byHealth(a, b) || Number(a.sample) - Number(b.sample) || a.rank - b.rank || vendorThenIndex(a, b);
  const nonVisual = (a: RankedRow, b: RankedRow) => {
    const runnable = (entry: RankedRow) => entry.recognized && !/image-to-image|img2img|i2i|image2video|edit|inpaint/i.test(`${entry.row.modelKey} ${entry.row.modelAlias ?? ""}`);
    const healthy = (entry: RankedRow) => runnable(entry) && !entry.ailing;
    const soundPreferred = (entry: RankedRow) => healthy(entry) && entry.row.modelKey === DEFAULT_SOUND_MODEL_KEY;
    return Number(healthy(b)) - Number(healthy(a)) || Number(soundPreferred(b)) - Number(soundPreferred(a))
      || Number(runnable(b)) - Number(runnable(a)) || Number(b.recognized) - Number(a.recognized) || vendorThenIndex(a, b);
  };
  const regularChoice = (entry: RankedRow): GenerationRecommendationChoice => ({
    ...identity(entry.row), ...(entry.row.kind === "image" || entry.row.kind === "video" ? { ladderRank: entry.rank } : {}),
  });

  const forTask = (task: GenerationRecommendationTaskKind): GenerationTaskRecommendation => {
    const specialist = task === "upscale" || task === "layer_split";
    const transport = specialist ? "image_edit" : task;
    const kind = transport === "image_to_audio" ? "audio" : modelKindForTaskKind(transport);
    const executable = ranked.filter((entry) => entry.row.kind === kind && rowServesMode(entry.row, transport));
    const eligible = task === "upscale" ? executable.filter((entry) => entry.upscale)
      : task === "layer_split" ? executable.filter((entry) => entry.layerWire && !entry.layerScript)
      : executable.filter((entry) => kind !== "image" || !entry.onlySpecialist);
    const compare = task === "upscale" ? (a: RankedRow, b: RankedRow) => Number(b.dedicatedUpscale) - Number(a.dedicatedUpscale) || byHealth(a, b) || vendorThenIndex(a, b)
      : task === "layer_split" ? (a: RankedRow, b: RankedRow) => b.layerLimit - a.layerLimit || byHealth(a, b) || vendorThenIndex(a, b)
      : kind === "image" || kind === "video" ? ordinary : nonVisual;
    const ordered = [...eligible].sort(compare);
    // A saved explicit selection is a separate fact. The usual image/video task contract preserves any published selection.
    const savedRows = specialist ? eligible : executable;
    const saved = savedRows.length > 0 && (kind === "image" || kind === "video")
      ? pickSavedGenerationModel(savedRows, defaults.byKind, kind, (entry) => entry.row)
      : undefined;
    const normal = ordered.map(regularChoice);
    // A long clip never borrows a short-only identity (including the Mini's ordinary catalog row).
    const longRows = kind === "video" ? ordered.filter((entry) => entry.longTasks.has(transport as "text_to_video" | "image_to_video")) : ordered;
    const normalLong = longRows.map(regularChoice);
    const longIdentities = new Set(normalLong.map(identityKey));
    // A user can explicitly choose Auto on a card while retaining a fixed default in settings.
    const starter = kind === "video" && eligible.length > 0 ? defaults.starterVideoResolution ?? null : null;
    const picked = starter ? pickStarterVideoModels(eligible.map(({ row }) => row), orderedVendorKeys, isAiling) : null;
    const withStarter = (picks: NonNullable<typeof picked>["rankedShort"], regular: readonly GenerationRecommendationChoice[]): readonly GenerationRecommendationChoice[] => {
      const prefix = picks.map(({ row, variantId }): GenerationRecommendationChoice => ({
        ...identity(row), ...(variantId ? { variantId } : {}), starterResolution: starter!, ladderRank: 0,
      }));
      const included = new Set(prefix.map(identityKey));
      return [...prefix, ...regular.filter((entry) => !included.has(identityKey(entry)))];
    };
    const short = picked ? withStarter(picked.rankedShort, normal) : normal;
    const longStarter = picked?.rankedLong.filter(({ row }) => longIdentities.has(identityKey(row))) ?? [];
    const long = longStarter.length ? withStarter(longStarter, normalLong) : normalLong;
    return {
      saved: saved ? identity(saved.row) : null, short, long,
      ...(task === "layer_split" ? {
        blockedByCustomScript: short.length === 0 && executable.some((entry) => entry.layerWire && entry.layerScript),
        eligibleVendorKeys: [...new Set(ranked.filter((entry) => entry.layerWire && !entry.layerScript).map(({ row }) => row.vendorKey))],
      } : {}),
    };
  };

  return Object.fromEntries(GENERATION_RECOMMENDATION_TASK_KINDS.map((task) => [task, forTask(task)])) as GenerationRecommendationSnapshot;
}
