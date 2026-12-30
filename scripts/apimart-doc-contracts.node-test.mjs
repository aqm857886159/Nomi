import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  docUrlToLocalFilename,
  normalizeApimartDocUrl,
  parseApimartMarkdownSpec,
  parseLlmsTxtApimartUrls,
} from "./lib/apimartDocSpecParser.mts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACTS_FILE = path.join(REPO_ROOT, "tests/fixtures/apimart/official-doc-contracts.json");

test("parseApimartMarkdownSpec extracts unbounded image_urls (maxImages: null) for qwen-image-2.0 style docs", () => {
  const md = `---
agent:
  endpoint: https://docs.apimart.ai/.well-known/search?q={query}
---
# Qwen Image 2.0 Image Generation

> Supports 1K/2K resolution tiers, generate up to 6 images

\`\`\`bash
curl --request POST --url https://api.apimart.ai/v1/images/generations --data '{"model":"qwen-image-2.0"}'
\`\`\`

## Body

**model** \`string\` *required*

* \`qwen-image-2.0\`

**prompt** \`string\` *required*

**image\\_urls** \`array\`

Reference image URL array (image-to-image mode)

* Must be publicly accessible URLs
* Base64 format not supported

## Response
**task_id** \`string\`
`;
  const parsed = parseApimartMarkdownSpec(md);
  assert.equal(parsed.endpoint, "POST /v1/images/generations");
  assert.equal(parsed.hasImageUrls, true);
  assert.equal(parsed.maxImages, null);
  assert.deepEqual(parsed.requestFields.map((f) => f.name), ["model", "prompt", "image_urls"]);
  assert.ok(!parsed.requestFields.some((f) => f.name === "task_id"), "response fields must not leak into requestFields");
});

test("parseApimartMarkdownSpec extracts explicit unbounded clause even when other sections mention numbers", () => {
  const md = `# Grok Official Video Models

POST https://api.apimart.ai/v1/videos/generations

## Model capabilities

The public contract does not define a fixed reference-image count limit.

## Request parameters

**model** \`string\` *required*
**prompt** \`string\` *required*
**image\\_urls** \`string[]\`

Reference images in order.
`;
  const parsed = parseApimartMarkdownSpec(md);
  assert.equal(parsed.hasImageUrls, true);
  assert.equal(parsed.maxImages, null);
  assert.match(parsed.imageLimitEvidence ?? "", /does not define a fixed reference-image count limit/i);
});

test("parseApimartMarkdownSpec extracts numeric ceilings across prose, ranges, word numbers, formulas, and tables", () => {
  const explicit14 = parseApimartMarkdownSpec(`# Nano Banana 3
POST https://api.apimart.ai/v1/images/generations
## Request parameters
**model** \`string\` *required*
**image\\_urls** \`string[]\`
Provide up to 14 input images, each up to 20 MB.
`);
  assert.equal(explicit14.hasImageUrls, true);
  assert.equal(explicit14.maxImages, 14);

  const wordRange = parseApimartMarkdownSpec(`# Grok Official Image
POST https://api.apimart.ai/v1/images/generations
## Body
**image\\_urls** \`array\`
One to three reference images.
`);
  assert.equal(wordRange.maxImages, 3);

  const tableCap = parseApimartMarkdownSpec(`# Muse Video
POST https://api.apimart.ai/v1/videos/generations
## Input media
| Media field | Per-file limit | Count limit |
| - | - | - |
| \`image_urls\`, \`first_frame_image\` | 200 MiB | 20 |
## Request parameters
**image\\_urls** \`string[]\`
Image array.
`);
  assert.equal(tableCap.maxImages, 20);

  const combinedFormula = parseApimartMarkdownSpec(`# Seedream 4.5
POST https://api.apimart.ai/v1/images/generations
## Body
**image\\_urls** \`array\`
> The number of reference images in \`image_urls\` + the final number of images specified by \`n\` must be ≤ 15.
`);
  assert.equal(combinedFormula.maxImages, 14);

  const frameSlots = parseApimartMarkdownSpec(`# Veo Official
POST https://api.apimart.ai/v1/videos/generations
## Request parameters
**first\\_frame\\_image** \`string\`
First frame URL
**last\\_frame\\_image** \`string\`
Last frame URL
`);
  assert.equal(frameSlots.hasImageUrls, false);
  assert.equal(frameSlots.hasFirstFrameImage, true);
  assert.equal(frameSlots.hasLastFrameImage, true);
  assert.equal(frameSlots.maxImages, 2);
});

test("parseApimartMarkdownSpec parses Whisper audio fields and ignores auth headers", () => {
  const whisper = parseApimartMarkdownSpec(`# Whisper-1 Audio Transcription
POST https://api.apimart.ai/v1/audio/transcriptions
## Authorizations
**Authorization** \`string\` *required*
## Body
**file** \`file\` *required*
**model** \`string\` *required*
**language** \`string\`
**prompt** \`string\`
**temperature** \`number\`
`);
  assert.equal(whisper.hasImageUrls, false);
  assert.equal(whisper.maxImages, null);
  assert.deepEqual(
    whisper.requestFields.map((f) => f.name),
    ["file", "model", "language", "prompt", "temperature"],
  );
});

test("URL normalization, filename mapping, and llms.txt extraction are deterministic", () => {
  assert.equal(
    normalizeApimartDocUrl("https://docs.apimart.ai/cn/api-reference/videos/minimax-h3/generation"),
    "https://docs.apimart.ai/en/api-reference/videos/minimax-h3/generation.md",
  );
  assert.equal(
    docUrlToLocalFilename("https://docs.apimart.ai/en/api-reference/images/gpt-image-2/generation.md"),
    "images__gpt-image-2__generation.md",
  );
  assert.deepEqual(
    parseLlmsTxtApimartUrls(
      "- [A](https://docs.apimart.ai/en/api-reference/images/a/generation.md)\n- [B](https://docs.apimart.ai/en/api-reference/videos/b/generation.md)\n- [T](https://docs.apimart.ai/en/api-reference/texts/c/guide.md)",
    ),
    [
      "https://docs.apimart.ai/en/api-reference/images/a/generation.md",
      "https://docs.apimart.ai/en/api-reference/videos/b/generation.md",
    ],
  );
});

test("committed official-doc-contracts.json is sorted, public-hygiene clean, and uses live docs.apimart.ai URLs", () => {
  const raw = fs.readFileSync(CONTRACTS_FILE, "utf8");
  assert.doesNotMatch(raw, /file:\/\/|[A-Z]:\\\\/i, "contracts fixture must never leak local file paths");
  const parsed = JSON.parse(raw);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.sourceIndex, "https://docs.apimart.ai/llms.txt");
  const keys = Object.keys(parsed.models);
  assert.ok(keys.length >= 70, `expected >=70 APIMart media models, got ${keys.length}`);
  assert.deepEqual(keys, [...keys].sort(), "model keys in official-doc-contracts.json must be sorted");
  for (const [modelKey, entry] of Object.entries(parsed.models)) {
    assert.equal(entry.modelKey, modelKey);
    assert.ok(Array.isArray(entry.docUrls) && entry.docUrls.length > 0, `${modelKey} missing docUrls`);
    for (const url of entry.docUrls) {
      assert.match(url, /^https:\/\/docs\.apimart\.ai\/en\/api-reference\/.*\.md$/, `${modelKey} invalid docUrl ${url}`);
    }
    assert.ok(Array.isArray(entry.requestFields) && entry.requestFields.length > 0, `${modelKey} missing requestFields`);
  }
});
