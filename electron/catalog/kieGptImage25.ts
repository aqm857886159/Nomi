// Stored mappings still invoke this transform on the final KIE wire body.
import { KIE_GPT_IMAGE_25_ONE_K_ONLY_RATIOS } from "../shared/modelArchetypes/gptImage25";
import { registerRequestTransform, type RequestTransformContext } from "../tasks/requestTransforms";
import { desktopT } from "../i18n";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** kie 的 body 是 { model, input: {...} }——约束落在 input 里的两个键上。 */
export function validateKieGptImage25Body(body: unknown, _context?: RequestTransformContext): void {
  if (!isRecord(body)) return;
  const input = isRecord(body.input) ? body.input : undefined;
  if (!input) return;
  const ratio = typeof input.aspect_ratio === "string" ? input.aspect_ratio : "";
  const resolution = typeof input.resolution === "string" ? input.resolution.toUpperCase() : "";
  if (!ratio || !resolution) return;
  if (!(KIE_GPT_IMAGE_25_ONE_K_ONLY_RATIOS as readonly string[]).includes(ratio)) return;
  if (resolution === "1K") return;
  throw new Error(desktopT("vendor.kieGptImage25.ratioOneKOnly", { ratio }));
}

/** 校验通过即原样放行（这条闸只拒绝，不改写 body）。 */
function normalizeKieGptImage25Body(body: unknown, context: RequestTransformContext): unknown {
  validateKieGptImage25Body(body, context);
  return body;
}

export const KIE_GPT_IMAGE_25_TRANSFORM = "kie-gpt-image-2-5-contract";

registerRequestTransform(KIE_GPT_IMAGE_25_TRANSFORM, normalizeKieGptImage25Body, validateKieGptImage25Body);
