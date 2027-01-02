/** An ailing model connection, as observed by the renderer's existing health memory. */
export type GenerationRecommendationHealthIdentity = { vendorKey: string; modelKey: string };
export type GenerationRecommendationHealthEntry = GenerationRecommendationHealthIdentity & { until: number };

/** v2 persisted entries lack separate identity fields. Resolve these against real catalog identities. */
export type GenerationRecommendationHealthUpdate = { legacyKey: string; until: number };

export const GENERATION_RECOMMENDATION_HEALTH_WINDOW_MS = 24 * 60 * 60 * 1000;

export function legacyModelHealthKey(identity: GenerationRecommendationHealthIdentity): string {
  return `${identity.vendorKey.trim()}::${identity.modelKey.trim()}`;
}
