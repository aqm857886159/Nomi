import {
  GENERATION_DEFAULT_TASK_KINDS,
  type GenerationDefaultTaskKind,
  type GenerationModelDefault,
  type StarterVideoResolution,
} from "./generationModelDefaultsContract";

/** Creation tasks that can request the host's model recommendation. Special actions are separate from ordinary editing. */
export const GENERATION_RECOMMENDATION_TASK_KINDS = [
  ...GENERATION_DEFAULT_TASK_KINDS,
  "upscale", "layer_split", "text_to_audio", "image_to_audio", "text_to_3d", "image_to_3d",
] as const;

export type GenerationRecommendationTaskKind = (typeof GENERATION_RECOMMENDATION_TASK_KINDS)[number];
export type GenerationRecommendationIdentity = Readonly<GenerationModelDefault>;

/** An automatic choice, in its exact catalog row. Only a starter choice carries a starter tier. */
export type GenerationRecommendationChoice = Readonly<GenerationRecommendationIdentity & {
  variantId?: string;
  starterResolution?: StarterVideoResolution;
  ladderRank?: number;
}>;

export type GenerationTaskRecommendation = Readonly<{
  /** An executable identity explicitly saved in settings. A recommendation never fills this field. */
  saved: GenerationRecommendationIdentity | null;
  /** Ranked eligible identities for a short clip (or an action without a duration). */
  short: readonly GenerationRecommendationChoice[];
  /** Ranked eligible identities for a clip longer than the starter's maximum; otherwise the same as short. */
  long: readonly GenerationRecommendationChoice[];
  /** The layer split diagnostic required by the quick action when scripts block all eligible rows. */
  blockedByCustomScript?: boolean;
  /** Providers with a working specialist route, including those whose credentials still need connecting. */
  eligibleVendorKeys?: readonly string[];
}>;

/** Read-only catalog projection. It contains model addresses and capability facts, never credentials or health records. */
export type GenerationRecommendationSnapshot = Readonly<Record<GenerationRecommendationTaskKind, GenerationTaskRecommendation>>;

/** Read-only quote preview after one exact connection receives a valid credential.
 * Unchanged task recommendations use the live recommendations of the same snapshot. */
export type GenerationConnectionPreview = Readonly<{
  vendorKey: string;
  changes: Readonly<Partial<Pick<GenerationRecommendationSnapshot, GenerationDefaultTaskKind>>>;
}>;
