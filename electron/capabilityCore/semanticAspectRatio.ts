// Translate an authored ratio only after resolving the mode. Keep exact pixel sizes and the current tier.
import {
  ASPECT_RATIO_SEMANTIC_KEY as path, isAutoOptionValue, landAspectRatio, readAspectRatioGeometry, resolveAspectRatioGeometryChoice,
} from "../shared/aspectRatioValue";
import { ContractCompilationError, type PlanCandidate } from "./executionContract";
import type { AuthoredCandidate } from "./generationAuthoredSettings";
import type { ParameterField } from "./moduleManifest";

function ratio(value: unknown): number | undefined {
  const size = readAspectRatioGeometry(value);
  return size ? size.width / size.height : undefined;
}

export function projectSemanticAspectRatio(
  candidate: PlanCandidate,
  parameterSchema: Readonly<Record<string, ParameterField>>,
  tierReference: Readonly<Record<string, unknown>> = {},
): AuthoredCandidate {
  const controls = Object.entries(parameterSchema).map(([key, field]) => ({
    key, options: (field.enum ?? []).map(value => ({ value })), defaultValue: field.default,
  }));
  const source = candidate.parameters;
  const original = { candidate, adjustments: [], clearedParameters: [] };
  const named = Object.prototype.hasOwnProperty.call(source, path) && source[path] != null;
  const key = named ? path : Object.keys(source).find(k => {
    const raw = source[k];
    if (typeof raw !== "string" || (!readAspectRatioGeometry(raw) && !isAutoOptionValue(raw))) return false;
    const match = resolveAspectRatioGeometryChoice(raw, controls, tierReference);
    return "key" in match && match.key === k;
  });
  if (!key) return original;
  const { [key]: requested, ...rest } = source;
  const model = `${candidate.providerId}/${candidate.modelId}`;
  const allowedKeys = Object.keys(parameterSchema).sort();
  if (typeof requested !== "string" || !requested.trim()) {
    throw new ContractCompilationError(
      `aspectRatio must be a ratio such as 16:9, or auto; got ${JSON.stringify(requested)}.`,
      { code: "parameter_type_mismatch", path, expectedType: "string", allowedKeys },
    );
  }
  const choice = landAspectRatio(requested, controls, { ...tierReference, ...source });
  if (!choice.ok && choice.reason === "no_ratio_control") {
    return { ...original, candidate: { ...candidate, parameters: rest }, clearedParameters: [path] };
  }
  if (!choice.ok && choice.reason === "ambiguous") {
    throw new ContractCompilationError(`${model} declares several ratio parameters (${choice.keys.join(", ")}). Leave aspectRatio out and set one in parameters.`,
      { code: "unknown_parameter", path, allowedKeys });
  }
  const target = ratio(requested);
  const direct = rest[choice.key];
  if (direct != null && !Object.is(direct, requested)
    && !(target !== undefined && ratio(direct) === target) && !(isAutoOptionValue(direct) && isAutoOptionValue(requested))) {
    throw new ContractCompilationError(
      `A shot names two different ratios: aspectRatio=${requested.trim()} and parameters.${choice.key}=${String(direct)}. `
      + `Ratio has one home: keep aspectRatio and drop parameters.${choice.key}.`,
    );
  }
  if (choice.ok) {
    return {
      candidate: { ...candidate, parameters: { ...rest, [choice.key]: choice.value } },
      adjustments: choice.nearest ? [{ field: path, requested, applied: choice.value, reason: "nearest offered ratio with the same orientation" }] : [],
      clearedParameters: [],
    };
  }
  const allowed = choice.allowedValues.filter((v): v is string | number | boolean =>
    typeof v === "string" || typeof v === "number" || typeof v === "boolean");
  throw new ContractCompilationError(
    `${model} cannot make ${requested.trim()} in this mode. Its ratio choices (parameter ${choice.key}): ${allowed.join(", ")}. Pick one of them, or ask the user.`,
    { code: "parameter_not_in_enum", path, allowedValues: allowed, allowedKeys },
    { code: "ratio_not_in_mode", field: path, model, value: requested.trim(), allowed: allowed.map(String) },
  );
}
