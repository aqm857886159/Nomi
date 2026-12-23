// 公开提示词仓库的 markdown 解析器(纯函数,无 electron 依赖 → 可独立单测)。
// 解析锚点来自 2026-06-21 实查(docs/plan/2026-06-21-prompt-library.md §3)。
// 容错铁律:任一 block 缺 prompt/媒体就跳过这条,不让坏数据污染;一个源解析失败上层兜回旧缓存。
import type { ParsedPrompt } from "../shared/contracts/promptLibrary";

/** 按「行首标题」把文档切成块,每块从一个标题到下一个标题之前。 */
export function splitBlocks(markdown: string, headingSource: string): string[] {
  const re = new RegExp(headingSource, "gm");
  const starts: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown))) starts.push(match.index);
  return starts.map((start, i) => markdown.slice(start, i + 1 < starts.length ? starts[i + 1] : undefined));
}

function first(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m && m[1] != null ? m[1] : null;
}

function clean(text: string): string {
  return text.replace(/\r/g, "").replace(/^\s+|\s+$/g, "");
}

function stripInline(text: string): string {
  return text.replace(/[#*`>]/g, "").trim();
}

/** **Prompt:** / **提示词:** 后的代码块或紧随段落(到下一个标题/分隔/img 为止)。 */
function extractPrompt(block: string): string | null {
  const fenced = first(block, /\*\*(?:Prompt|提示词)[^*]*:?\*\*\s*\n+```[a-zA-Z]*\n([\s\S]*?)\n```/);
  if (fenced) return clean(fenced);
  const inline = first(block, /\*\*(?:Prompt|提示词)[^*]*:?\*\*\s*`([^`]+)`/);
  if (inline) return clean(inline);
  const para = first(block, /\*\*(?:Prompt|提示词)[^*]*:?\*\*\s*\n+([\s\S]*?)(?:\n###|\n---|\n<img|\n!\[|\n\*\*|$)/);
  return para ? clean(para) : null;
}

/** EvoLinkAI/awesome-gpt-image-2-API-and-Prompts —— `### Case N` + raw github 封面图。 */
export function parseEvoLinkAI(markdown: string, rawBase: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const block of splitBlocks(markdown, "^### Case \\d+:")) {
    const head = block.match(/^### Case (\d+):\s*\[([^\]]+)\]/);
    if (!head) continue;
    const prompt = extractPrompt(block);
    if (!prompt) continue;
    const found = first(block, /<img[^>]+src="(https:\/\/raw\.githubusercontent\.com\/[^"]+?)"/);
    const mediaUrl = found || `${rawBase}/images/poster_case${head[1]}/output.jpg`;
    out.push({ title: stripInline(head[2]), prompt, mediaUrl, mediaType: "image" });
  }
  return out;
}

/** ImgEdify/Awesome-GPT4o-Image-Prompts —— `### 标题` + `**Prompt Text:** \`...\`` + cdn 封面。 */
export function parseImgEdify(markdown: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const block of splitBlocks(markdown, "^### .+")) {
    const head = block.match(/^### (.+)/);
    if (!head) continue;
    const prompt = extractPrompt(block);
    const mediaUrl = first(block, /<img[^>]+src="(https:\/\/cdn\.imgedify\.com\/[^"]+)"/);
    if (!prompt || !mediaUrl) continue;
    out.push({ title: stripInline(head[1]), prompt, mediaUrl, mediaType: "image" });
  }
  return out;
}

/** YouMind nano-banana-pro / gpt-image-2 —— `### No.N: 标题` + `#### 📝 Prompt` 代码块 + cms 封面。 */
export function parseYouMind(markdown: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const block of splitBlocks(markdown, "^### No\\.?\\s*\\d+")) {
    const head = block.match(/^### No\.?\s*(\d+):?\s*(.*)/);
    if (!head) continue;
    const prompt =
      first(block, /####[^\n]*Prompt[^\n]*\n+```[a-zA-Z]*\n([\s\S]*?)\n```/) ||
      first(block, /####[^\n]*Prompt[^\n]*\n+([\s\S]*?)(?:\n####|\n###|$)/);
    const mediaUrl = first(block, /<img[^>]+src="(https:\/\/cms-assets\.youmind\.com\/[^"]+)"/);
    if (!prompt || !mediaUrl) continue;
    const title = stripInline(head[2]) || `提示词 ${head[1]}`;
    out.push({ title, prompt: clean(prompt), mediaUrl, mediaType: "image" });
  }
  return out;
}

/** YouMind-OpenLab/awesome-seedance-2-prompts —— `### 标题` + `#### 📝 Prompt` 代码块 + 缩略图(twimg)。
 *  视频源,但媒体是缩略图 jpg(mp4 在 releases、id 口径与 ?id= 不一致难映射)→ 取缩略图当图片预览(降级)。
 *  无 `#### 📝 Prompt` 代码块 = 目录/介绍等非提示词标题,跳过(容错铁律)。 */
export function parseSeedance2(markdown: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const block of splitBlocks(markdown, "^### .+")) {
    const head = block.match(/^### (.+)/);
    if (!head) continue;
    const prompt = first(block, /####[^\n]*Prompt[^\n]*\n+```[a-zA-Z]*\n([\s\S]*?)\n```/);
    const mediaUrl = first(block, /<img[^>]+src="(https:\/\/[^"]+)"/);
    if (!prompt || !mediaUrl) continue;
    out.push({ title: stripInline(head[1]), prompt: clean(prompt), mediaUrl, mediaType: "image" });
  }
  return out;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Single URL protocol guard: allows only valid http:/https: URLs. */
export function safeHttpUrl(value: unknown): string | undefined {
  const raw = asNonEmptyString(value);
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? raw : undefined;
  } catch {
    return undefined;
  }
}

function safeJsonCases(rawJson: string): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(rawJson) as { cases?: unknown };
    if (!Array.isArray(parsed?.cases)) return [];
    return parsed.cases.filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)),
    );
  } catch {
    return [];
  }
}

/** freestylefly/awesome-gpt-image-2 —— `data/cases.json` + GitHub raw `data/images/*`。 */
export function parseFreestylefly(rawJson: string, rawBase: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const item of safeJsonCases(rawJson)) {
    const prompt = asNonEmptyString(item.prompt);
    const image = asNonEmptyString(item.image);
    if (!prompt || !image) continue;
    const mediaUrl =
      safeHttpUrl(image) ??
      (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(image) ? undefined : `${rawBase}/data/${image.replace(/^\/+/, "")}`);
    if (!mediaUrl) continue;
    const sourceLabel = asNonEmptyString(item.sourceLabel);
    const sourceUrl = safeHttpUrl(item.sourceUrl) ?? safeHttpUrl(item.githubUrl);
    const upstreamId = item.id != null && String(item.id).trim() ? String(item.id).trim() : undefined;
    const title = asNonEmptyString(item.title) ?? (upstreamId ? `Case ${upstreamId}` : "Untitled");
    out.push({
      title: clean(title),
      prompt: clean(prompt),
      mediaUrl,
      mediaType: "image",
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(upstreamId ? { upstreamId } : {}),
    });
  }
  return out;
}

/** PicoTrex/Awesome-Nano-Banana-images —— `### 例 N:` / `### 例N：` + `output.*` 封面优先。 */
export function parsePicoTrex(markdown: string, rawBase: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const block of splitBlocks(markdown, "^###\\s+例\\s*\\d+[:：]")) {
    const head = block.match(/^###\s+例\s*(\d+)[:：]\s*(.+)/);
    if (!head) continue;
    const prompt = extractPrompt(block);
    if (!prompt) continue;
    const relImg =
      first(block, /<img[^>]+src="(images\/[^"]*output\.[^"]+)"/) ||
      first(block, /<img[^>]+src="(images\/[^"]+)"/);
    const absImg = safeHttpUrl(first(block, /<img[^>]+src="(https?:\/\/[^"]+)"/));
    const mediaUrl = relImg ? `${rawBase}/${relImg}` : absImg;
    if (!mediaUrl) continue;
    const titleLink = head[2].match(/\[([^\]]+)\]\(([^)]+)\)/);
    const authorMatch = head[2].match(/by\s*\[([^\]]+)\]/i);
    const title = stripInline(titleLink ? titleLink[1] : head[2]) || `例 ${head[1]}`;
    const sourceUrl = safeHttpUrl(titleLink?.[2]);
    const sourceLabel = authorMatch?.[1]?.trim();
    const upstreamId = relImg?.match(/^images\/([^/]+)\//)?.[1] ?? head[1];
    out.push({
      title,
      prompt,
      mediaUrl,
      mediaType: "image",
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      upstreamId,
    });
  }
  return out;
}

/** LearnPrompt/awesome-seedance —— `data/cases.json` 视频提示词 + 封面海报预览(降级为 image)。 */
export function parseLearnPromptSeedance(rawJson: string): ParsedPrompt[] {
  const out: ParsedPrompt[] = [];
  for (const item of safeJsonCases(rawJson)) {
    const rawPrompt = asNonEmptyString(item.promptFull);
    const posterUrl = safeHttpUrl(item.posterUrl);
    if (!rawPrompt || !posterUrl) continue;
    const prompt = clean(rawPrompt).replace(/^prompt\s*[:：]\s*/i, "");
    if (!prompt) continue;
    const titleEn = asNonEmptyString(item.titleEn);
    const upstreamId = asNonEmptyString(item.slug);
    const sourceLabel = asNonEmptyString(item.creator);
    const sourceUrl = safeHttpUrl(item.sourceUrl);
    const title = asNonEmptyString(item.title) ?? titleEn ?? upstreamId ?? "Seedance Case";
    out.push({
      title: clean(title),
      ...(titleEn ? { titleEn: clean(titleEn) } : {}),
      prompt,
      mediaUrl: posterUrl,
      mediaType: "image",
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(upstreamId ? { upstreamId } : {}),
    });
  }
  return out;
}
