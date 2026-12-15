import type { GenerationProviderCapabilities } from "../capabilityCore/generationRuntimeAdapter";
import type { Mapping } from "./types";

export function deriveMappingCapabilities(
  mappings: readonly Mapping[],
  options?: { materialize?: boolean },
): GenerationProviderCapabilities {
  const enabled = mappings.filter(mapping => mapping.enabled !== false);
  const query = enabled.some(mapping => Boolean(mapping.query));
  return {
    submitIdempotency: enabled.some(mapping => Boolean(mapping.create?.idempotency)),
    query,
    reconcile: query,
    cancel: enabled.some(mapping => mapping.abandon?.via === "cancel-operation"),
    ...(options?.materialize ? { materialize: true } : {}),
  };
}
