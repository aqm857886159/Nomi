// 已接入的公开提示词仓库清单(实查锁定 2026-06-21)。
// 每源:从 rawBase 拉 files,逐文件喂 parse,聚合。图片源媒体稳;视频源结构干净但媒体可能降级。
import type { LibraryPrompt, ParsedPrompt } from "../shared/contracts/promptLibrary";
import {
  parseEvoLinkAI,
  parseFreestylefly,
  parseImgEdify,
  parseLearnPromptSeedance,
  parsePicoTrex,
  parseSeedance2,
  parseYouMind,
  safeHttpUrl,
} from "./promptParsers";

export type PromptSource = {
  id: string;
  label: string;
  sourceUrl: string;
  promptType: "image" | "video";
  /** 上游仓库的许可证（逐个读过 LICENSE 原文）。官网合集页与署名只读这一处。 */
  license: "CC0-1.0" | "MIT" | "CC-BY-4.0" | "Apache-2.0";
  rawBase: string;
  files: string[];
  /** 每源最多保留多少条(防单源 900+ 撑爆 payload)。 */
  cap: number;
  parse: (content: string, rawBase: string) => ParsedPrompt[];
};

const gh = (owner: string, repo: string) => ({
  url: `https://github.com/${owner}/${repo}`,
  raw: `https://raw.githubusercontent.com/${owner}/${repo}/main`,
});

const evo = gh("Evolink-AI", "awesome-gpt-image-2-API-Prompts");
const imgEdify = gh("ImgEdify", "Awesome-GPT4o-Image-Prompts");
const youMind = gh("YouMind-OpenLab", "awesome-nano-banana-pro-prompts");
const seedance2 = gh("YouMind-OpenLab", "awesome-seedance-2-prompts");
const freestylefly = gh("freestylefly", "awesome-gpt-image-2");
const picoTrex = gh("PicoTrex", "Awesome-Nano-Banana-images");
const learnPromptSeedance = gh("LearnPrompt", "awesome-seedance");

/**
 * Single source-of-truth upstream takedown blocklist.
 * Add 1 entry to remove a case everywhere (live parse, cache hydration, seed snapshot):
 * - full id: `"<sourceId>-<upstreamId>"` (e.g. `"freestylefly-gpt-image-2-550"`)
 * - author handle: `"<sourceId>:<sourceLabel>"` (e.g. `"freestylefly-gpt-image-2:@handle"`)
 * - exact source URL: `"https://x.com/..."`
 */
export const BLOCKED_UPSTREAM_PROMPT_IDS: ReadonlySet<string> = new Set<string>([]);

/** Single boundary check applying `BLOCKED_UPSTREAM_PROMPT_IDS`. */
export function isBlockedUpstreamPrompt(
  sourceId: string,
  item: Pick<ParsedPrompt, "upstreamId" | "sourceLabel" | "sourceUrl"> & { id?: string },
  blockedIds: ReadonlySet<string> = BLOCKED_UPSTREAM_PROMPT_IDS,
): boolean {
  if (item.id && blockedIds.has(item.id)) return true;
  if (item.upstreamId && blockedIds.has(`${sourceId}-${item.upstreamId}`)) return true;
  if (item.sourceLabel && blockedIds.has(`${sourceId}:${item.sourceLabel.trim()}`)) return true;
  if (item.sourceUrl && blockedIds.has(item.sourceUrl.trim())) return true;
  return false;
}

/** Shared parser + single-boundary blocklist/dedup/cap pipeline for runtime store and snapshot script. */
export function collectSourcePrompts(
  source: PromptSource,
  content: string,
  seen: Set<string>,
  startCount = 0,
  cap = source.cap,
  blockedIds: ReadonlySet<string> = BLOCKED_UPSTREAM_PROMPT_IDS,
): LibraryPrompt[] {
  const out: LibraryPrompt[] = [];
  const seenIds = new Set<string>();
  for (const item of source.parse(content, source.rawBase)) {
    const key = item.prompt.slice(0, 120);
    if (!item.prompt || seen.has(key) || isBlockedUpstreamPrompt(source.id, item, blockedIds)) continue;
    const id = item.upstreamId ? `${source.id}-${item.upstreamId}` : `${source.id}-${startCount + out.length + 1}`;
    if (seenIds.has(id)) continue;
    seen.add(key);
    seenIds.add(id);
    out.push({
      ...item,
      id,
      promptType: source.promptType,
      origin: "public",
      source: source.label,
      sourceId: source.id,
      sourceUrl: safeHttpUrl(item.sourceUrl) ?? source.sourceUrl,
    });
    if (startCount + out.length >= cap) break;
  }
  return out;
}

export const PROMPT_SOURCES: PromptSource[] = [
  {
    id: "evolink-gpt-image-2",
    label: "GPT Image 2",
    sourceUrl: evo.url,
    promptType: "image",
    license: "CC0-1.0",
    rawBase: evo.raw,
    files: ["README.md"],
    cap: 280,
    parse: parseEvoLinkAI,
  },
  {
    id: "youmind-nano-banana-pro",
    label: "Nano Banana Pro",
    sourceUrl: youMind.url,
    promptType: "image",
    license: "CC-BY-4.0",
    rawBase: youMind.raw,
    files: ["README.md"],
    cap: 280,
    parse: parseYouMind,
  },
  {
    id: "imgedify-gpt4o",
    label: "GPT-4o 图像",
    sourceUrl: imgEdify.url,
    promptType: "image",
    license: "MIT",
    rawBase: imgEdify.raw,
    files: ["README.md"],
    cap: 200,
    parse: parseImgEdify,
  },
  {
    id: "seedance-2",
    label: "Seedance 2.0",
    sourceUrl: seedance2.url,
    promptType: "video",
    license: "CC-BY-4.0",
    rawBase: seedance2.raw,
    files: ["README.md"],
    cap: 200,
    parse: parseSeedance2,
  },
  {
    id: "freestylefly-gpt-image-2",
    label: "GPT Image 2 (freestylefly)",
    sourceUrl: freestylefly.url,
    promptType: "image",
    license: "MIT",
    rawBase: freestylefly.raw,
    files: ["data/cases.json"],
    cap: 200,
    parse: parseFreestylefly,
  },
  {
    id: "picotrex-nano-banana",
    label: "Nano Banana (PicoTrex)",
    sourceUrl: picoTrex.url,
    promptType: "image",
    license: "Apache-2.0",
    rawBase: picoTrex.raw,
    files: ["README.md"],
    cap: 160,
    parse: parsePicoTrex,
  },
  {
    id: "learnprompt-seedance",
    label: "Seedance (LearnPrompt)",
    sourceUrl: learnPromptSeedance.url,
    promptType: "video",
    license: "MIT",
    rawBase: learnPromptSeedance.raw,
    files: ["data/cases.json"],
    cap: 200,
    parse: parseLearnPromptSeedance,
  },
];
