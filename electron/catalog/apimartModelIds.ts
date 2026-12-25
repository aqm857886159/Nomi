// APIMart's public model IDs are not always the same as historical catalog keys.
// Keep persisted keys stable, but canonicalize the outgoing wire value at the
// shared request boundary. This module also owns the model-specific Omni
// reference-cardinality guard used both before spend and immediately before HTTP.
import { registerRequestTransform, type RequestTransformContext } from "../tasks/requestTransforms";
import { desktopT } from "../i18n";

type JsonRecord = Record<string, unknown>;

const CANONICAL_MODEL_IDS: Record<string, string> = {
  "doubao-seedream-4.5": "seedream-4.5",
  "doubao-seedream-5-0-pro": "seedream-5-0-pro",
  "doubao-seedance-2.0": "seedance-2.0",
  "doubao-seedance-2-0": "seedance-2.0",
  "doubao-seedance-2.0-fast": "seedance-2.0-fast",
  "doubao-seedance-2-0-fast": "seedance-2.0-fast",
  "doubao-seedance-2.0-mini": "seedance-2.0-mini",
  "doubao-seedance-2-0-mini": "seedance-2.0-mini",
  "doubao-seedance-2.0-face": "seedance-2.0-face",
  "doubao-seedance-2-0-face": "seedance-2.0-face",
  "doubao-seedance-2.0-fast-face": "seedance-2.0-fast-face",
  "doubao-seedance-2-0-fast-face": "seedance-2.0-fast-face",
  "doubao-seedance-2.5": "seedance-2.5",
  "doubao-seedance-2-5": "seedance-2.5",
  // 样片行（同一个上游模型，样片 / 出高清靠 body 里的 draft / draft_task_id 区分）。
  "doubao-seedance-2.5-sample": "seedance-2.5",
  "grok-imagine-1.5-video-apimart": "grok-imagine-1.5-video-ext",
  "Omni-Flash-Ext": "gemini-omni-1.1-flash-ext",
};

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizeApimartCanonicalModelId(body: unknown): unknown {
  if (!isRecord(body) || typeof body.model !== "string") return body;
  const canonical = CANONICAL_MODEL_IDS[body.model];
  return canonical ? { ...body, model: canonical } : body;
}

function imageCount(body: JsonRecord): number {
  if (body.image_urls == null) return 0;
  if (!Array.isArray(body.image_urls)) throw new Error(desktopT("vendor.apimartOmni.imageUrlsArray"));
  return body.image_urls.length;
}

export function validateOmniFlashExtBody(body: unknown, _context?: RequestTransformContext): void {
  if (!isRecord(body)) return;
  const count = imageCount(body);
  if (count !== 0 && count !== 1 && count !== 3) {
    throw new Error(desktopT("vendor.apimartOmni.imageCount"));
  }
  if (count > 0 && body.generation_type !== "reference") {
    throw new Error(desktopT("vendor.apimartOmni.generationType"));
  }
}

function normalizeOmniFlashExtBody(body: unknown, context: RequestTransformContext): unknown {
  validateOmniFlashExtBody(body, context);
  return normalizeApimartCanonicalModelId(body);
}

/**
 * Nano Banana 3 masked editing contract (docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md):
 * when mask_url is provided, omit task, size, resolution, background, and both search fields.
 */
function normalizeNanoBanana3EditBody(body: unknown): unknown {
  if (!isRecord(body) || typeof body.mask_url !== "string" || !body.mask_url.trim()) return body;
  const next = { ...body };
  delete next.task;
  delete next.size;
  delete next.resolution;
  delete next.background;
  delete next.google_search;
  delete next.google_image_search;
  return next;
}

function validateGptImage26EditBody(body: unknown, _context?: RequestTransformContext): void {
  if (!isRecord(body)) return;
  const hasMask = typeof body.mask_url === "string" && body.mask_url.trim().length > 0;
  const hasMarkup = typeof body.markup_url === "string" && body.markup_url.trim().length > 0;
  if (hasMask && hasMarkup) {
    throw new Error(desktopT("vendor.apimartGpt26.maskMarkupConflict"));
  }
}

function normalizeGptImage26EditBody(body: unknown, context: RequestTransformContext): unknown {
  validateGptImage26EditBody(body, context);
  return body;
}

// 2026-12-25 核 https://docs.apimart.ai/en/api-reference/videos/veo3/generation.md：
// veo3.1-lite（别名 veo3.1-lite-ext）仅支持文生，请求须省略 generation_type / image_urls / official_fallback。
const VEO_31_LITE_MODELS = new Set(["veo3.1-lite", "veo3.1-lite-ext"]);
function normalizeVeo31Body(body: unknown): unknown {
  if (!isRecord(body) || typeof body.model !== "string" || !VEO_31_LITE_MODELS.has(body.model)) return body;
  const next = { ...body };
  delete next.generation_type;
  delete next.image_urls;
  delete next.official_fallback;
  return next;
}

registerRequestTransform("apimart-canonical-model-id", normalizeApimartCanonicalModelId);
registerRequestTransform("apimart-omni-flash-ext-contract", normalizeOmniFlashExtBody, validateOmniFlashExtBody);
registerRequestTransform("apimart-nano-banana-3-edit", normalizeNanoBanana3EditBody);
registerRequestTransform("apimart-gpt-image-26-edit", normalizeGptImage26EditBody, validateGptImage26EditBody);
registerRequestTransform("apimart-veo31-contract", normalizeVeo31Body);
