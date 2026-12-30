// Deterministic parser for official APIMart Markdown API reference specs (`https://docs.apimart.ai/.../*.md`).
// Extracts request body fields and published reference-image ceilings directly from the official Markdown so
// archetype capability ceilings are machine-checked against official docs instead of hand-transcribed once.

export type ApimartDocField = {
  name: string;
  type: string;
  required: boolean;
};

export type ParsedApimartDocSpec = {
  title: string;
  endpoint: string | null;
  documentedModels: string[];
  requestFields: ApimartDocField[];
  hasImageUrls: boolean;
  hasFirstFrameImage: boolean;
  hasLastFrameImage: boolean;
  /**
   * Maximum number of reference images published in the official doc for `image_urls` / frame slots:
   * - `number`: explicit published upper bound (highest across all modes documented on the page)
   * - `null`: page declares `image_urls` (array) without a fixed count limit (unbounded array) or no image input at all
   */
  maxImages: number | null;
  /** Short machine-extracted excerpt proving how `maxImages` was derived (never contains local paths). */
  imageLimitEvidence: string | null;
};

export type ApimartDocContractEntry = {
  modelKey: string;
  kind: "image" | "video" | "audio";
  docUrls: string[];
  endpoint: string | null;
  requestFields: string[];
  hasImageUrls: boolean;
  hasFirstFrameImage: boolean;
  hasLastFrameImage: boolean;
  maxImages: number | null;
  imageLimitEvidence: string | null;
};

export type ApimartOfficialDocContractsFile = {
  schemaVersion: 1;
  sourceIndex: "https://docs.apimart.ai/llms.txt";
  syncedAt: string;
  models: Record<string, ApimartDocContractEntry>;
};

const HEADER_FIELD_NAMES = new Set([
  "authorization",
  "content-type",
  "accept",
  "idempotency-key",
  "x-apimart-response-version",
  "x-request-id",
]);

const RESPONSE_HEADING_RE = /^##\s+(?:Response|Responses|Submission response|Submit response|Check the result|Query task|Error|Errors|Troubleshooting|FAQ|Pricing|Polling|Task status|Response fields|Response parameters)\b/im;

function stripFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, "");
}

function unescapeFieldName(raw: string): string {
  return raw.replace(/\\_/g, "_").replace(/\\-/g, "-").trim();
}

function extractTitle(markdown: string): string {
  const heading = markdown.match(/^#\s+(.+)$/m);
  return heading ? heading[1].trim() : "";
}

function extractEndpoint(markdown: string): string | null {
  const httpLine = markdown.match(/\b(POST|GET)\s+https:\/\/api\.apimart\.ai(\/v\d+\/[^\s'"`\\]+)/);
  if (httpLine) return `${httpLine[1]} ${httpLine[2]}`;
  const curlUrl = markdown.match(/--url\s+['"]?https:\/\/api\.apimart\.ai(\/v\d+\/[^\s'"`\\]+)/);
  if (curlUrl) return `POST ${curlUrl[1]}`;
  const genericUrl = markdown.match(/https:\/\/api\.apimart\.ai(\/v\d+\/(?:images|videos|audio|music|tasks)\/[^\s'"`\\)]+)/);
  if (genericUrl) return `POST ${genericUrl[1]}`;
  return null;
}

function requestSectionOf(markdown: string): string {
  const withoutFrontmatter = markdown.replace(/^---[\s\S]*?---\s*/m, "");
  const noCode = stripFencedCodeBlocks(withoutFrontmatter);
  const responseMatch = RESPONSE_HEADING_RE.exec(noCode);
  return responseMatch ? noCode.slice(0, responseMatch.index) : noCode;
}

function extractDocumentedModels(markdown: string): string[] {
  const found = new Set<string>();
  for (const match of markdown.matchAll(/"model"\s*:\s*"([A-Za-z0-9._:/-]+)"/g)) {
    found.add(match[1]);
  }
  const requestSection = requestSectionOf(markdown);
  const modelBlock = requestSection.match(
    /^\*\*model\*\*\s+`[^`]+`[^\n]*\n([\s\S]*?)(?=^\*\*[A-Za-z0-9_\\.-]+\*\*\s+`|^##\s|(?![\s\S]))/m,
  );
  if (modelBlock) {
    for (const match of modelBlock[1].matchAll(/`([A-Za-z0-9._:/-]+)`/g)) {
      if (match[1].length >= 3 && !/^(?:string|required|optional|default|true|false)$/i.test(match[1])) {
        found.add(match[1]);
      }
    }
  }
  return [...found].sort();
}

function extractRequestFields(requestSection: string): {
  fields: ApimartDocField[];
  blocksByName: Map<string, string>;
} {
  const fields: ApimartDocField[] = [];
  const blocksByName = new Map<string, string>();
  const seen = new Set<string>();

  // Remove header section blocks (`## Request headers` / `## Authorizations` / `## Auth...`)
  // while keeping body / request parameters / top-level parameter declarations.
  const withoutHeaderSections = requestSection.replace(
    /^##\s+(?:Authorizations?|Request headers|Auth\b[^\n]*)\n[\s\S]*?(?=^##\s|(?![\s\S]))/gim,
    "",
  );

  const declRe = /^\*\*([A-Za-z0-9_\\.-]+)\*\*\s+`([^`]+)`([^\n]*)$/gm;
  const matches = [...withoutHeaderSections.matchAll(declRe)];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const name = unescapeFieldName(match[1]);
    if (!name || HEADER_FIELD_NAMES.has(name.toLowerCase())) continue;
    const type = match[2].replace(/\\([<>])/g, "$1").trim();
    const tail = match[3] ?? "";
    const required = /\brequired\b/i.test(tail);
    const start = (match.index ?? 0) + match[0].length;
    const nextStart = i + 1 < matches.length ? (matches[i + 1].index ?? withoutHeaderSections.length) : withoutHeaderSections.length;
    const nextHeading = withoutHeaderSections.slice(start, nextStart).search(/^##\s/m);
    const block = nextHeading >= 0 ? withoutHeaderSections.slice(start, start + nextHeading) : withoutHeaderSections.slice(start, nextStart);
    const existingBlock = blocksByName.get(name);
    blocksByName.set(name, existingBlock ? `${existingBlock}\n${block}` : block);
    if (!seen.has(name)) {
      seen.add(name);
      fields.push({ name, type, required });
    }
  }
  return { fields, blocksByName };
}

const UNBOUNDED_IMAGE_RE =
  /does not (?:define|specify) a fixed reference[- ]image count limit|no fixed (?:reference[- ])?image count limit|unlimited reference images/i;

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function extractNumericImageCaps(text: string, options: { inImageBlock?: boolean } = {}): Array<{ value: number; excerpt: string }> {
  const hits: Array<{ value: number; excerpt: string }> = [];
  const cleaned = text
    .replace(/\\~/g, "~")
    .replace(/\*\*/g, "")
    .replace(/`/g, "");

  // Combined reference + output cap (`reference images in image_urls + ... n must be <= 15` => max 14 reference images with n >= 1)
  for (const m of cleaned.matchAll(/reference images in image_urls\s*\+[^\n.]*?(?:≤|<=)\s*(\d+)/gi)) {
    const total = Number.parseInt(m[1], 10);
    if (Number.isFinite(total) && total >= 2 && total <= 100) {
      hits.push({ value: total - 1, excerpt: `image_urls + n <= ${total} (max ${total - 1} refs)` });
    }
  }

  // Word-number range ("One to three reference images")
  for (const m of cleaned.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+to\s+(one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:reference\s+|input\s+)?images?\b/gi)) {
    const hi = WORD_NUMBERS[m[2].toLowerCase()];
    if (hi) hits.push({ value: hi, excerpt: m[0].trim() });
  }

  const patterns: RegExp[] = [
    /\b(?:up to|at most|maximum(?: of)?|max(?:imum)?(?:\s+of)?)\s*:?\s*(\d+)\s+(?:(?:public|http\(s\)|reference|input|character|keyframe|total)\s+)*(?:reference\s+)?images?\b/gi,
    /\b\d+\s*(?:[-–—~]|to)\s*(\d+)\s+(?:(?:public|http\(s\)|reference|input|character|keyframe)\s+)*(?:reference\s+)?images?\b/gi,
    /\b(?:quantity|count)\s*:?\s*(?:up to\s+|max\s+|1\s*[-–—~]\s*)?(\d+)\s*(?:images?)?\b/gi,
    /\b(?:accepts?|supports?|only|provide|send|pass|supply|takes?(?:\s+exactly)?)\s+(?:up to\s+|at most\s+|only\s+|1\s*[-–—~]\s*)?(\d+)\s+(?:(?:reference|input|first-frame|source)\s+)*images?\b/gi,
    /\b(\d+)\s+images?\s*(?:\)|:|—|-|for\s+(?:first[-/ ]?last|reference|edit))/gi,
    /\b(?:only|accepts?|supports?)\s+one\s+(?:reference\s+|first-frame\s+)?image\b/gi,
    /\b(?:1\s*[-–—~]\s*(\d+))\s+for\s+(?:reference|image|video|edit)/gi,
    /\b(?:reference\s+images?|images?)\s*(?:≤|<=)\s*(\d+)\b/gi,
  ];

  if (options.inImageBlock) {
    patterns.push(/\bkeyframes?\s*,\s*\d+\s*[-–—~]\s*(\d+)\b/gi);
  }

  for (const re of patterns) {
    for (const m of cleaned.matchAll(re)) {
      const value = m[1] ? Number.parseInt(m[1], 10) : 1;
      if (!Number.isFinite(value) || value < 1 || value > 100) continue;
      const contextStart = Math.max(0, (m.index ?? 0) - 36);
      const context = cleaned.slice(contextStart, (m.index ?? 0) + m[0].length + 24);
      if (/\b(?:generate|output|return|produce)\s+up to\s+\d+\s+images?\b/i.test(context)) continue;
      if (/\b(?:mb|mib|kb|gb|mp|megapixel|second|seconds|fps|pixel)\b/i.test(m[0])) continue;
      hits.push({ value, excerpt: m[0].trim() });
    }
  }
  return hits;
}

function extractImageTableCaps(requestSection: string): Array<{ value: number; excerpt: string }> {
  const hits: Array<{ value: number; excerpt: string }> = [];
  for (const line of requestSection.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    if (!/image_urls|image\\?_urls|reference\s+images?|input\s+images?|keyframes/i.test(trimmed)) continue;
    // Table with explicit numeric count column: `| image_urls, ... | 200 MiB | 20 |`
    const cells = trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.replace(/\*\*/g, "").replace(/`/g, "").replace(/\\~/g, "~").trim());
    if (cells.length >= 2) {
      const lastCell = cells[cells.length - 1];
      const exactNum = lastCell.match(/^(?:≤|<=)?\s*(\d+)$/);
      if (exactNum) {
        const val = Number.parseInt(exactNum[1], 10);
        if (val >= 1 && val <= 100) {
          hits.push({ value: val, excerpt: `${cells[0]}: ${lastCell}` });
          continue;
        }
      }
      const rangeNum = lastCell.match(/^\d+\s*[-–—~]\s*(\d+)$/);
      if (rangeNum) {
        const val = Number.parseInt(rangeNum[1], 10);
        if (val >= 1 && val <= 100) {
          hits.push({ value: val, excerpt: `${cells[0]}: ${lastCell}` });
          continue;
        }
      }
    }
    if (/\bMiB\b|\bMB\b/i.test(trimmed) && !/\b(?:up to|max|at most|1\s*[-–—~]\s*\d+)\b/i.test(trimmed)) continue;
    hits.push(...extractNumericImageCaps(trimmed));
  }
  return hits;
}

export function parseApimartMarkdownSpec(markdown: string): ParsedApimartDocSpec {
  const title = extractTitle(markdown);
  const endpoint = extractEndpoint(markdown);
  const documentedModels = extractDocumentedModels(markdown);
  const requestSection = requestSectionOf(markdown);
  const { fields, blocksByName } = extractRequestFields(requestSection);

  const fieldNames = new Set(fields.map((field) => field.name));
  const hasImageUrls = fieldNames.has("image_urls") || fieldNames.has("input_urls");
  const hasFirstFrameImage = fieldNames.has("first_frame_image");
  const hasLastFrameImage = fieldNames.has("last_frame_image");

  let maxImages: number | null = null;
  let imageLimitEvidence: string | null = null;

  if (hasImageUrls) {
    const imgBlock = [blocksByName.get("image_urls") ?? "", blocksByName.get("input_urls") ?? "", blocksByName.get("image_with_roles") ?? ""]
      .filter(Boolean)
      .join("\n");

    if (UNBOUNDED_IMAGE_RE.test(requestSection)) {
      maxImages = null;
      const m = requestSection.match(UNBOUNDED_IMAGE_RE);
      imageLimitEvidence = m ? m[0] : "no fixed reference image count limit";
    } else {
      const candidates = [
        ...extractNumericImageCaps(imgBlock, { inImageBlock: true }),
        ...extractImageTableCaps(requestSection),
      ];
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.value - a.value);
        maxImages = candidates[0].value;
        imageLimitEvidence = candidates[0].excerpt;
      } else {
        // Fallback: check prose lines mentioning `image_urls`, reference images, or attachment ceilings
        const refProse = requestSection
          .split("\n")
          .filter((line) => /image_urls|image\\?_urls|reference\s+image|input\s+image|attachments?/i.test(line))
          .join("\n");
        const proseHits = extractNumericImageCaps(refProse);
        const attachMatch = refProse.replace(/\*\*/g, "").match(/\bup to\s+(\d+)\s+attachments?\b/i);
        if (attachMatch) {
          const val = Number.parseInt(attachMatch[1], 10);
          if (val >= 1 && val <= 100) proseHits.push({ value: val, excerpt: attachMatch[0] });
        }
        if (proseHits.length > 0) {
          proseHits.sort((a, b) => b.value - a.value);
          maxImages = proseHits[0].value;
          imageLimitEvidence = proseHits[0].excerpt;
        }
      }
    }
  } else if (hasFirstFrameImage || hasLastFrameImage) {
    maxImages = (hasFirstFrameImage ? 1 : 0) + (hasLastFrameImage ? 1 : 0);
    imageLimitEvidence = hasFirstFrameImage && hasLastFrameImage
      ? "first_frame_image + last_frame_image"
      : hasFirstFrameImage
        ? "first_frame_image"
        : "last_frame_image";
  }

  return {
    title,
    endpoint,
    documentedModels,
    requestFields: fields,
    hasImageUrls,
    hasFirstFrameImage,
    hasLastFrameImage,
    maxImages,
    imageLimitEvidence,
  };
}

export function normalizeApimartDocUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/^https:\/\/docs\.apimart\.ai\/cn\//, "https://docs.apimart.ai/en/");
  return trimmed.endsWith(".md") ? trimmed : `${trimmed}.md`;
}

export function docUrlToLocalFilename(url: string): string {
  const normalized = normalizeApimartDocUrl(url);
  const rel = normalized.replace(/^https:\/\/docs\.apimart\.ai\/en\/api-reference\//, "");
  return rel.replace(/\//g, "__");
}

export function parseLlmsTxtApimartUrls(llmsTxt: string): string[] {
  const urls = new Set<string>();
  for (const match of llmsTxt.matchAll(/https:\/\/docs\.apimart\.ai\/en\/api-reference\/(?:images|videos|audios)\/[A-Za-z0-9._/-]+\.md/g)) {
    urls.add(match[0]);
  }
  return [...urls].sort();
}
