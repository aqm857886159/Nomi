import { isDeepStrictEqual } from "node:util";
import { deepFreeze } from "../jsonUtils";
import type { GenerationConnectionPreview, GenerationRecommendationSnapshot } from "../shared/contracts/generationRecommendationContract";
import { GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS } from "../shared/contracts/generationRecommendationHealth";
import { GENERATION_DEFAULT_TASK_KINDS, GENERATION_MODEL_KEY_MAX_LENGTH } from "../shared/contracts/generationModelDefaultsContract";
import { isCredentialReason } from "../shared/modelAvailability";
import { derivePublishedExecution } from "../shared/modelPublication";
import { readGenerationModelDefaults } from "../settings/generationModelDefaultsSettings";
import { readVendorPreferenceSettings } from "../settings/vendorPreferenceSettings";
import { createCatalogAvailability } from "./catalogModelAvailability";
import { modelNameSourceKey, modelNameSourceTable } from "./modelNameSource";
import { buildGenerationRecommendations, type GenerationRecommendationRow, type ModelAilingProbe } from "./generationRecommendationPolicy";
import type { KeyStatusProbe } from "./secrets";
import type { CatalogState, Model } from "./types";

/** The recommendation input and model catalog use the same availability and publication projection. */
export function projectRecommendationRows(state: CatalogState, keyStatusProbe?: KeyStatusProbe, models = state.models) {
  const availability = createCatalogAvailability(state, keyStatusProbe);
  const nameSources = modelNameSourceTable(state);
  return models.map((model) => ({
    ...model,
    ...derivePublishedExecution(model, { mappings: state.mappings }),
    availability: availability.of(model),
    modelNameSource: nameSources.get(modelNameSourceKey(model.vendorKey, model.modelKey)) ?? "row" as const,
  }));
}

const exactKey = ({ vendorKey, modelKey }: Pick<Model, "vendorKey" | "modelKey">) => JSON.stringify([vendorKey, modelKey]);
let ailingUntilByIdentity = new Map<string, number>();
let expiryTimer: ReturnType<typeof setTimeout> | undefined;

function activeIdentities(now: number): readonly string[] {
  return [...ailingUntilByIdentity.entries()].filter(([, until]) => until > now).map(([key]) => key).sort();
}

function sameIdentities(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

function scheduleExpiry(onChange: () => void): void {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = undefined;
  if (!ailingUntilByIdentity.size) return;
  const next = Math.min(...ailingUntilByIdentity.values());
  expiryTimer = setTimeout(() => {
    const now = Date.now();
    let changed = false;
    for (const [key, until] of ailingUntilByIdentity) {
      if (until > now) continue;
      ailingUntilByIdentity.delete(key);
      changed = true;
    }
    scheduleExpiry(onChange);
    if (changed) onChange();
  }, Math.max(0, next - Date.now()));
  expiryTimer.unref?.();
}

/** The trusted workbench reports the entire current avoid-list. Only exact addresses and bounded expiry may enter it. */
export function replaceGenerationRecommendationHealth(value: unknown, onChange: () => void): void {
  if (!Array.isArray(value)) return;
  const now = Date.now();
  const previous = [...ailingUntilByIdentity.keys()].sort();
  const next = new Map<string, number>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { vendorKey, modelKey, until } = item as Record<string, unknown>;
    if (typeof vendorKey !== "string" || !vendorKey.trim() || vendorKey.length > GENERATION_MODEL_KEY_MAX_LENGTH
      || typeof modelKey !== "string" || !modelKey.trim() || modelKey.length > GENERATION_MODEL_KEY_MAX_LENGTH
      || typeof until !== "number" || !Number.isFinite(until) || until <= now || until > now + GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS) continue;
    const key = exactKey({ vendorKey, modelKey });
    next.set(key, Math.max(next.get(key) ?? 0, until));
  }
  ailingUntilByIdentity = next;
  scheduleExpiry(onChange);
  if (!sameIdentities(previous, activeIdentities(now))) onChange();
}

/** Freeze the policy inputs for one host draft or one catalog snapshot. No health history crosses the boundary. */
export function readGenerationRecommendationInputs() {
  const defaults = readGenerationModelDefaults();
  const orderedVendorKeys = readVendorPreferenceSettings().orderedVendorKeys;
  const identities = activeIdentities(Date.now());
  const ailing = new Set(identities);
  const isAiling: ModelAilingProbe = (row) => ailing.has(exactKey(row));
  return { defaults, orderedVendorKeys, isAiling, signature: JSON.stringify([defaults, orderedVendorKeys, identities]) };
}

/** Read the one ranked observation for a catalog version and its dynamic recommendation inputs. */
const recommendationsByCatalog = new WeakMap<CatalogState, { signature: string; data: GenerationRecommendationSnapshot }>();

export function recommendationsForCatalog(
  state: CatalogState,
  inputs: ReturnType<typeof readGenerationRecommendationInputs>,
  projectedRows?: readonly GenerationRecommendationRow[],
): GenerationRecommendationSnapshot {
  const cached = recommendationsByCatalog.get(state);
  if (cached?.signature === inputs.signature) return cached.data;
  const data = deepFreeze(buildGenerationRecommendations({
    rows: projectedRows ?? projectRecommendationRows(state), mappings: state.mappings, ...inputs,
  }));
  recommendationsByCatalog.set(state, { signature: inputs.signature, data });
  return data;
}

/** Separate memo for the read-only post-connection observation; it must never replace the live result. */
const connectionPreviews = new WeakMap<CatalogState, { signature: string; vendorKey: string; data: GenerationConnectionPreview }>();

export function connectionPreviewForCatalog(
  state: CatalogState,
  inputs: ReturnType<typeof readGenerationRecommendationInputs>,
  projectedRows: readonly GenerationRecommendationRow[],
  vendorKey: string,
  live: GenerationRecommendationSnapshot,
): GenerationConnectionPreview {
  const cached = connectionPreviews.get(state);
  if (cached?.signature === inputs.signature && cached.vendorKey === vendorKey) return cached.data;
  const availability = createCatalogAvailability(state);
  let changedAvailability = false;
  const rows = projectedRows.map((row) => {
    if (row.vendorKey !== vendorKey || (row.kind !== "image" && row.kind !== "video")
      || row.availability.usable || !isCredentialReason(row.availability.reason)) return row;
    changedAvailability = true;
    return { ...row, availability: availability.ofAfterCredentialConnection(row, vendorKey) };
  });
  const changes: { -readonly [Task in typeof GENERATION_DEFAULT_TASK_KINDS[number]]?: GenerationRecommendationSnapshot[Task] } = {};
  if (changedAvailability) {
    const preview = buildGenerationRecommendations({ rows, mappings: state.mappings, ...inputs });
    for (const task of GENERATION_DEFAULT_TASK_KINDS) {
      if (!isDeepStrictEqual(preview[task], live[task])) changes[task] = preview[task];
    }
  }
  const data = deepFreeze({ vendorKey, changes });
  connectionPreviews.set(state, { signature: inputs.signature, vendorKey, data });
  return data;
}
