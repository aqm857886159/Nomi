#!/usr/bin/env node
// Syncs official APIMart Markdown API reference specs into `tests/fixtures/apimart/official-doc-contracts.json`.
// Usage:
//   pnpm run apimart:docs:sync                      # Fetch live from https://docs.apimart.ai/
//   pnpm run apimart:docs:sync -- --from-dir <dir>  # Build offline from a local mirror of docs.apimart.ai .md files
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyBuiltinSeeds } from "../electron/catalog/seedBuiltins.ts";
import { EVERY_VARIANT, resolveModelArchetype } from "../electron/shared/modelArchetypes/entry.ts";
import { fetchWithRetry } from "./lib/transientRetry.mjs";
import {
  docUrlToLocalFilename,
  normalizeApimartDocUrl,
  parseApimartMarkdownSpec,
  type ApimartDocContractEntry,
  type ApimartOfficialDocContractsFile,
} from "./lib/apimartDocSpecParser.mts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CONTRACTS_OUTPUT_PATH = path.join(REPO_ROOT, "tests/fixtures/apimart/official-doc-contracts.json");
const DOCS_BASE = "https://docs.apimart.ai/en/api-reference";

/**
 * Canonical official APIMart doc URLs for seeded APIMart models whose shared/legacy archetype either
 * omits `sources` or points to a non-generation / sibling doc page. Every entry is a verified live
 * `docs.apimart.ai` Markdown URL.
 */
export const APIMART_MODEL_DOC_OVERRIDES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "doubao-seedream-4.5": [`${DOCS_BASE}/images/seedream-4.5/generation.md`],
  "qwen-image-2.0": [`${DOCS_BASE}/images/qwen-image/generation.md`],
  "z-image-turbo": [`${DOCS_BASE}/images/z-image-turbo/generation.md`],
  "grok-imagine-image-2.0": [`${DOCS_BASE}/images/grok-imagine-2.0-ext/official.md`],
  "viduq3": [`${DOCS_BASE}/videos/vidu-q3/generation.md`],
  "kling-3.0-turbo": [`${DOCS_BASE}/videos/kling-3.0-turbo/generation.md`],
  "happyhorse-1.1": [`${DOCS_BASE}/videos/happyhorse-1.1/generation.md`],
  "grok-imagine-1.5-video-apimart": [`${DOCS_BASE}/videos/grok-imagine/generation.md`],
  "wan2.7": [`${DOCS_BASE}/videos/wan2.7/generation.md`, `${DOCS_BASE}/videos/wan2.7-r2v/generation.md`],
  "Omni-Flash-Ext": [`${DOCS_BASE}/videos/omni-flash-ext/generation.md`],
  "MiniMax-H3-Regeneration": [`${DOCS_BASE}/videos/minimax-h3/regeneration.md`],
  "seed-audio-1.5": [`${DOCS_BASE}/audios/seed-audio-1-5/generation.md`],
});

function resolveDocUrlsForModel(
  modelKey: string,
  archetypeSources: readonly { url: string; vendorKey?: string }[] | undefined,
): string[] {
  const override = APIMART_MODEL_DOC_OVERRIDES[modelKey];
  if (override) return [...override];
  const fromSources = (archetypeSources ?? [])
    .filter((source) => source.url.includes("docs.apimart.ai"))
    .map((source) => normalizeApimartDocUrl(source.url));
  return [...new Set(fromSources)];
}

async function loadMarkdown(url: string, fromDir: string | null): Promise<string> {
  if (fromDir) {
    const file = path.join(fromDir, docUrlToLocalFilename(url));
    if (!fs.existsSync(file)) {
      throw new Error(`Missing local APIMart doc mirror for ${url} (expected ${path.basename(file)})`);
    }
    return fs.readFileSync(file, "utf8");
  }
  const response = await fetchWithRetry(url, {
    method: "GET",
    headers: { "user-agent": "nomi-apimart-doc-sync/1", accept: "text/markdown,text/plain;q=0.9,*/*;q=0.5" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  return response.text();
}

function mergeParsedDocs(
  modelKey: string,
  kind: "image" | "video" | "audio",
  docUrls: string[],
  parsedList: ReturnType<typeof parseApimartMarkdownSpec>[],
): ApimartDocContractEntry {
  const requestFieldSet = new Set<string>();
  let endpoint: string | null = null;
  let hasImageUrls = false;
  let hasFirstFrameImage = false;
  let hasLastFrameImage = false;
  let hasExplicitUnbounded = false;
  let maxNumeric: number | null = null;
  let evidence: string | null = null;

  for (const parsed of parsedList) {
    if (!endpoint && parsed.endpoint) endpoint = parsed.endpoint;
    for (const field of parsed.requestFields) requestFieldSet.add(field.name);
    if (parsed.hasImageUrls) hasImageUrls = true;
    if (parsed.hasFirstFrameImage) hasFirstFrameImage = true;
    if (parsed.hasLastFrameImage) hasLastFrameImage = true;
    if (parsed.hasImageUrls && parsed.maxImages === null) {
      hasExplicitUnbounded = true;
      if (!evidence && parsed.imageLimitEvidence) evidence = parsed.imageLimitEvidence;
    } else if (typeof parsed.maxImages === "number") {
      if (maxNumeric === null || parsed.maxImages > maxNumeric) {
        maxNumeric = parsed.maxImages;
        evidence = parsed.imageLimitEvidence;
      }
    }
  }

  const maxImages = hasExplicitUnbounded ? null : maxNumeric;
  return {
    modelKey,
    kind,
    docUrls,
    endpoint,
    requestFields: [...requestFieldSet].sort(),
    hasImageUrls,
    hasFirstFrameImage,
    hasLastFrameImage,
    maxImages,
    imageLimitEvidence: evidence,
  };
}

export async function buildContractsFromSources(options: { fromDir: string | null; syncedAt: string }): Promise<ApimartOfficialDocContractsFile> {
  const seeded = applyBuiltinSeeds(
    { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    `${options.syncedAt}T00:00:00.000Z`,
  ).state;

  const mediaModels = seeded.models
    .filter((model): model is typeof model & { kind: "image" | "video" | "audio" } =>
      model.vendorKey === "apimart" && (model.kind === "image" || model.kind === "video" || model.kind === "audio"),
    )
    .sort((a, b) => (a.modelKey < b.modelKey ? -1 : a.modelKey > b.modelKey ? 1 : 0));

  const docCache = new Map<string, ReturnType<typeof parseApimartMarkdownSpec>>();
  const models: Record<string, ApimartDocContractEntry> = {};

  for (const model of mediaModels) {
    const archetype = resolveModelArchetype(
      { vendorKey: model.vendorKey, modelKey: model.modelKey, modelAlias: model.modelAlias, meta: model.meta },
      { variant: EVERY_VARIANT },
    );
    const docUrls = resolveDocUrlsForModel(model.modelKey, archetype?.sources);
    if (docUrls.length === 0) {
      throw new Error(`No official APIMart doc URL mapped for seeded model apimart/${model.modelKey}`);
    }
    const parsedDocs = [];
    for (const url of docUrls) {
      let parsed = docCache.get(url);
      if (!parsed) {
        const md = await loadMarkdown(url, options.fromDir);
        parsed = parseApimartMarkdownSpec(md);
        docCache.set(url, parsed);
      }
      parsedDocs.push(parsed);
    }
    models[model.modelKey] = mergeParsedDocs(model.modelKey, model.kind, docUrls, parsedDocs);
  }

  return {
    schemaVersion: 1,
    sourceIndex: "https://docs.apimart.ai/llms.txt",
    syncedAt: options.syncedAt,
    models,
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const fromDirIdx = args.indexOf("--from-dir");
  const fromDir = fromDirIdx >= 0 ? args[fromDirIdx + 1] ?? null : null;
  const dateIdx = args.indexOf("--date");
  const syncedAt = (dateIdx >= 0 ? args[dateIdx + 1] : null) ?? new Date().toISOString().slice(0, 10);

  const contracts = await buildContractsFromSources({ fromDir, syncedAt });
  fs.mkdirSync(path.dirname(CONTRACTS_OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(CONTRACTS_OUTPUT_PATH, `${JSON.stringify(contracts, null, 2)}\n`);
  console.log(`✅ Synced ${Object.keys(contracts.models).length} APIMart official doc contracts -> ${path.relative(REPO_ROOT, CONTRACTS_OUTPUT_PATH)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`✖ apimart:docs:sync failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
