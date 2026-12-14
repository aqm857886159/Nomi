// 已接入的公开提示词仓库清单(实查锁定 2026-06-21)。
// 每源:从 rawBase 拉 files,逐文件喂 parse,聚合。图片源媒体稳;视频源结构干净但媒体可能降级。
import type { ParsedPrompt } from "../shared/contracts/promptLibrary";
import { parseEvoLinkAI, parseImgEdify, parseSeedance2, parseYouMind } from "./promptParsers";

export type PromptSource = {
  id: string;
  label: string;
  sourceUrl: string;
  promptType: "image" | "video";
  /** 上游仓库的许可证（2026-09-28 逐个读过 LICENSE 原文）。官网合集页与署名只读这一处。 */
  license: "CC0-1.0" | "MIT" | "CC-BY-4.0";
  rawBase: string;
  files: string[];
  /** 每源最多保留多少条(防单源 900+ 撑爆 payload)。 */
  cap: number;
  parse: (markdown: string, rawBase: string) => ParsedPrompt[];
};

const gh = (owner: string, repo: string) => ({
  url: `https://github.com/${owner}/${repo}`,
  raw: `https://raw.githubusercontent.com/${owner}/${repo}/main`,
});

const evo = gh("EvoLinkAI", "awesome-gpt-image-2-API-and-Prompts");
const imgEdify = gh("ImgEdify", "Awesome-GPT4o-Image-Prompts");
const youMind = gh("YouMind-OpenLab", "awesome-nano-banana-pro-prompts");
const seedance2 = gh("YouMind-OpenLab", "awesome-seedance-2-prompts");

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
];
