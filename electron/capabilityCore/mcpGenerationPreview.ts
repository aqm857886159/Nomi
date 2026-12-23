import type { ExecutionContractV1, PlanCandidate } from "./executionContract";
import {
  projectMultiShotPreview,
  type MultiShotPreviewProjection,
} from "../productionRun/shotPricing";
import {
  candidatesForCurrentVideoModel,
  candidateHasCharacterReference,
  modelSupportsReferenceImage,
  normalizeVideoCandidate,
  shotDurationSeconds,
  videoRecommendationInput,
} from "./mcpGenerationVideoResolve";
import type { GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import { resolveProviderReadiness } from "./mcpGenerationProviderReadiness";
import { readinessReceiptFields } from "./generationGateProjections";

type PreviewOperation = Readonly<{
  shots?: ReadonlyArray<Readonly<{
    shotId: string;
    role?: "anchor" | "shot";
    included?: boolean;
    candidate: PlanCandidate;
  }>>;
}>;

type PreviewOptions = Readonly<Pick<GenerationPlanningCoreDependencies, "videoModelCandidates" | "resolveShotPrice">>;

/**
 * Build the provider-free preview for one semantic operation.  Multi-shot
 * previews use the same included video rows as the confirmation gate; the
 * top-level candidate is only the legacy single-shot fallback.
 */
export function projectGenerationOperationPreview(
  operation: PreviewOperation,
  fallbackCandidate: PlanCandidate,
  options: PreviewOptions,
): MultiShotPreviewProjection {
  const includedVideo = (operation.shots ?? [])
    .filter((shot) => shot.role !== "anchor" && shot.included !== false);
  const shots = includedVideo.length > 0
    ? includedVideo.map((shot) => {
      const candidate = normalizeVideoCandidate(shot.candidate, options.videoModelCandidates);
      return {
        shotId: shot.shotId,
        candidate,
        hasCharacter: candidateHasCharacterReference(candidate),
        supportsReferenceImage: modelSupportsReferenceImage(candidate, options.videoModelCandidates),
      };
    })
    : (() => {
      const candidate = normalizeVideoCandidate(fallbackCandidate, options.videoModelCandidates);
      return [{
        shotId: candidate.candidateId,
        candidate,
        hasCharacter: candidateHasCharacterReference(candidate),
        supportsReferenceImage: modelSupportsReferenceImage(candidate, options.videoModelCandidates),
      }];
    })();
  return projectMultiShotPreview({
    shots,
    resolveShotPrice: options.resolveShotPrice,
    durationSeconds: shotDurationSeconds,
    currency: "CNY",
  });
}

export function buildGenerationOperationPreviewReceipt(input: {
  deps: Pick<
    GenerationPlanningCoreDependencies,
    "videoModelCandidates" | "resolveShotPrice" | "registry" | "recommendVideoGeneration" | "providerReadiness"
  >;
  current: PreviewOperation & Readonly<{ candidate: PlanCandidate }>;
  projectId: string;
  operationId: string;
  storedLeftovers: readonly unknown[];
  compileContract: (candidate: PlanCandidate, projectId: string) => ExecutionContractV1;
}): unknown {
  const { deps, current, projectId, operationId, storedLeftovers, compileContract } = input;
  const candidate = normalizeVideoCandidate(current.candidate, deps.videoModelCandidates);
  const contract = compileContract(candidate, projectId);
  const readiness = resolveProviderReadiness(deps, candidate);
  const resolved = deps.registry.resolve({
    moduleId: candidate.moduleId,
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    mode: candidate.mode,
  });
  const recommendationInput = resolved.outputKinds.includes("video") ? videoRecommendationInput(candidate) : null;
  const recommendation = recommendationInput && deps.recommendVideoGeneration && deps.videoModelCandidates
    ? deps.recommendVideoGeneration(recommendationInput, candidatesForCurrentVideoModel(candidate, deps.videoModelCandidates))
    : undefined;
  const projection = projectGenerationOperationPreview(current, candidate, deps);
  return {
    operationId,
    candidateRevision: current.candidate.revision,
    contract,
    ...(storedLeftovers.length ? { clearedParameters: storedLeftovers } : {}),
    ...(recommendation ? { recommendation } : {}),
    pricing: projection,
    ...readinessReceiptFields(readiness),
    ...(readiness.providerReady ? { nextAction: "request_gate" } : { nextAction: "provider_configure" }),
  };
}
