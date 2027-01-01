import { ipcMain } from "electron";
import { assertTrustedSender } from "../ipcSenderGuard";
import {
  GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS,
  legacyModelHealthKey,
  type GenerationRecommendationHealthEntry,
  type GenerationRecommendationHealthIdentity,
} from "../shared/contracts/generationRecommendationHealth";

const MAX_ENTRIES = 10_000;

/** Old v2 string keys are matched to actual catalog identities, never split. */
export function resolveRecommendationHealthUpdate(
  payload: unknown,
  catalogIdentities: () => readonly GenerationRecommendationHealthIdentity[],
  now = Date.now(),
): GenerationRecommendationHealthEntry[] {
  if (!Array.isArray(payload) || payload.length > MAX_ENTRIES) throw new Error("Invalid model health update");
  const legacyEntries = new Map<string, number>();
  for (const raw of payload) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid model health entry");
    const { legacyKey, until } = raw as Record<string, unknown>;
    if (typeof legacyKey !== "string" || !legacyKey || typeof until !== "number" || !Number.isFinite(until) || until > now + GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS) throw new Error("Invalid model health entry");
    if (until > now) legacyEntries.set(legacyKey, until);
  }
  if (legacyEntries.size === 0) return [];
  const matches = new Map<string, GenerationRecommendationHealthIdentity | null>();
  for (const identity of catalogIdentities()) {
    const key = legacyModelHealthKey(identity);
    if (!legacyEntries.has(key)) continue;
    const previous = matches.get(key);
    if (previous === undefined) {
      matches.set(key, { vendorKey: identity.vendorKey, modelKey: identity.modelKey });
    } else if (previous && (previous.vendorKey !== identity.vendorKey || previous.modelKey !== identity.modelKey)) {
      matches.set(key, null);
    }
  }
  const entries: GenerationRecommendationHealthEntry[] = [];
  for (const [key, until] of legacyEntries) {
    const identity = matches.get(key);
    if (identity) entries.push({ ...identity, until });
  }
  return entries;
}

export function registerGenerationRecommendationHealthIpc(
  update: (value: unknown) => void,
  catalogIdentities: () => readonly GenerationRecommendationHealthIdentity[],
): void {
  ipcMain.handle("nomi:model-catalog:recommendation-health:update", (event, payload: unknown) => {
    assertTrustedSender(event);
    update(resolveRecommendationHealthUpdate(payload, catalogIdentities));
  });
}
