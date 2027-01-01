import type { CatalogState } from "../catalog/types";
import { buildGenerationRecommendations, type ModelAilingProbe } from "../catalog/generationRecommendationPolicy";
import { projectRecommendationRows, readGenerationRecommendationInputs, recommendationsForCatalog } from "../catalog/generationRecommendations";
import { readCatalog } from "../catalog/catalogStore";
import type { KeyStatusProbe } from "../catalog/secrets";
import { SINGLE_SHOT_GENERATION_MODULE_ID } from "../shared/generationModuleId";
import { needsLongClip, starterVideoResolutionOf } from "../shared/generationAutoPolicy";
import type { GenerationDefaultTaskKind, GenerationModelDefaults, StarterVideoResolution } from "../shared/contracts/generationModelDefaultsContract";
import type { GenerationRecommendationIdentity, GenerationRecommendationChoice, GenerationRecommendationSnapshot } from "../shared/contracts/generationRecommendationContract";

/** The candidate identity consumed by the semantic storyboard planner. */
export type GenerationStoryboardDefault = Readonly<{
  moduleId: typeof SINGLE_SHOT_GENERATION_MODULE_ID;
  providerId: string;
  modelId: string;
  mode: GenerationDefaultTaskKind;
  /** 新装的人视频走「自动」：这一条到底用哪个按它的时长答（`starterVideoModelFor`）。 */
  starter?: GenerationStarterDefault;
}>;

type StarterDefaultModel = Readonly<{ providerId: string; modelId: string; variantId?: string }>;
export type GenerationStarterDefault = Readonly<{
  resolution: StarterVideoResolution;
  short: StarterDefaultModel;
  long: StarterDefaultModel | null;
}>;

/** Suggestions can fill a new draft's missing identity. They cannot stand in for the user's declared default in a named-model query. */
export type GenerationDraftRecommendation = Omit<GenerationStoryboardDefault, "starter"> & Readonly<{
  variantId?: string;
  starterResolution?: StarterVideoResolution;
}>;
export type GenerationDraftRecommendationResolver = (taskKind: GenerationDefaultTaskKind, parameters?: Record<string, unknown>) => GenerationDraftRecommendation | undefined;
export type GenerationDefaultModelResolver = ((taskKind: GenerationDefaultTaskKind) => GenerationStoryboardDefault | undefined) & {
  /** Optional for isolated planner fixtures and legacy callers. Production always supplies it. */
  recommendationForTaskKind?: GenerationDraftRecommendationResolver;
};
type MainDefaultResolver = GenerationDefaultModelResolver & { recommendationForTaskKind: GenerationDraftRecommendationResolver };

export type GenerationDefaultModelResolverDeps = Readonly<{
  keyStatusProbe?: KeyStatusProbe;
  orderedVendorKeys?: () => readonly string[];
  isAiling?: ModelAilingProbe;
}>;

const providerIdentity = ({ vendorKey, modelKey }: GenerationRecommendationIdentity) => ({ providerId: vendorKey, modelId: modelKey });
const starterIdentity = (choice: GenerationRecommendationChoice): StarterDefaultModel => ({
  ...providerIdentity(choice), ...(choice.variantId ? { variantId: choice.variantId } : {}),
});
const base = (taskKind: GenerationDefaultTaskKind, identity: GenerationRecommendationIdentity): Omit<GenerationStoryboardDefault, "starter"> => ({
  moduleId: SINGLE_SHOT_GENERATION_MODULE_ID, mode: taskKind, ...providerIdentity(identity),
});

/**
 * Both the declared default and the draft suggestion read the same host policy as the catalog.
 * The callable itself retains its existing saved-default and newcomer semantics, including undefined when no declared default is available.
 */
export function createGenerationDefaultModelResolver(
  state: CatalogState,
  defaults: GenerationModelDefaults,
  deps: GenerationDefaultModelResolverDeps = {},
): MainDefaultResolver {
  let snapshot: GenerationRecommendationSnapshot | undefined;
  return resolverFromRecommendations(() => snapshot ??= buildGenerationRecommendations({
    rows: projectRecommendationRows(state, deps.keyStatusProbe), mappings: state.mappings, defaults,
    orderedVendorKeys: deps.orderedVendorKeys?.() ?? [], isAiling: deps.isAiling,
  }), starterVideoResolutionOf(defaults));
}

function resolverFromRecommendations(recommendations: () => GenerationRecommendationSnapshot, starter: StarterVideoResolution | null): MainDefaultResolver {
  const resolveDefault = (taskKind: GenerationDefaultTaskKind): GenerationStoryboardDefault | undefined => {
    const task = recommendations()[taskKind];
    if (task.saved) return base(taskKind, task.saved);
    const short = task.short[0];
    if (!starter || !short?.starterResolution) return undefined;
    const long = task.long.find((choice) => choice.starterResolution);
    return {
      ...base(taskKind, short),
      starter: { resolution: short.starterResolution, short: starterIdentity(short), long: long ? starterIdentity(long) : null },
    };
  };
  const recommendationForTaskKind: GenerationDraftRecommendationResolver = (taskKind, parameters = {}) => {
    const task = recommendations()[taskKind];
    const picked = (needsLongClip(parameters) ? task.long : task.short)[0];
    if (!picked) return undefined;
    return {
      ...base(taskKind, picked),
      ...(picked.variantId ? { variantId: picked.variantId } : {}),
      ...(picked.starterResolution ? { starterResolution: picked.starterResolution } : {}),
    };
  };
  return Object.assign(resolveDefault, { recommendationForTaskKind });
}

/** Read the same persisted catalog/settings used by the Workbench. */
export function readGenerationDefaultModelResolver(): MainDefaultResolver {
  return generationDefaultModelResolverFor(readCatalog("shared"));
}

/** A frozen observation of both settings and the health input for the duration of one planning call. */
export function generationDefaultModelResolverFor(state: CatalogState): MainDefaultResolver {
  const inputs = readGenerationRecommendationInputs();
  let snapshot: GenerationRecommendationSnapshot | undefined;
  return resolverFromRecommendations(() => snapshot ??= recommendationsForCatalog(state, inputs), starterVideoResolutionOf(inputs.defaults));
}
