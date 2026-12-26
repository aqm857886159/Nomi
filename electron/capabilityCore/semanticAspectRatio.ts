// Translate an authored ratio only after resolving the mode. Keep exact pixel sizes and the current tier.
import {
  ASPECT_RATIO_SEMANTIC_KEY as path, isAutoOptionValue, readAspectRatioGeometry, resolveAspectRatioGeometryChoice,
} from "../shared/aspectRatioValue";
import { ContractCompilationError, type PlanCandidate } from "./executionContract";
import type { AuthoredCandidate } from "./generationAuthoredSettings";
import type { ParameterField } from "./moduleManifest";

function ratio(value: unknown): number | undefined {
  const size = readAspectRatioGeometry(value);
  return size ? size.width / size.height : undefined;
}

function smallest(values: readonly unknown[]): unknown {
  const area = (value: unknown) => {
    const size = readAspectRatioGeometry(value);
    return size ? size.width * size.height : Infinity;
  };
  return values.reduce((a, b) => area(a) <= area(b) ? a : b);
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
  const current = { ...tierReference, ...source };
  const choose = (value: string) => resolveAspectRatioGeometryChoice(value, controls, current);
  const choice = choose(requested);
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
  const apply = (value: unknown, changed = false): AuthoredCandidate => ({
    candidate: { ...candidate, parameters: { ...rest, [choice.key]: value } },
    adjustments: changed ? [{ field: path, requested, applied: value, reason: "nearest offered ratio with the same orientation" }] : [],
    clearedParameters: [],
  });
  if (choice.ok) return apply(choice.value);
  if (choice.reason === "several_sizes") return apply(smallest(choice.candidates));
  const allowed = choice.allowedValues.filter((v): v is string | number | boolean =>
    typeof v === "string" || typeof v === "number" || typeof v === "boolean");
  if (target !== undefined) {
    const ranked = allowed.flatMap(raw => {
      const value = ratio(raw);
      return value !== undefined && Math.sign(value - 1) === Math.sign(target - 1)
        ? [{ raw, distance: Math.abs(value - target) }] : [];
    }).sort((a, b) => a.distance - b.distance);
    if (ranked.length) {
      const nearest = choose(String(ranked[0]!.raw));
      if (nearest.ok) return apply(nearest.value, true);
      if (nearest.reason === "several_sizes") return apply(smallest(nearest.candidates), true);
    }
  }
  throw new ContractCompilationError(
    `${model} cannot make ${requested.trim()} in this mode. Its ratio choices (parameter ${choice.key}): ${allowed.join(", ")}. Pick one of them, or ask the user.`,
    { code: "parameter_not_in_enum", path, allowedValues: allowed, allowedKeys },
    { code: "ratio_not_in_mode", field: path, model, value: requested.trim(), allowed: allowed.map(String) },
  );
}
