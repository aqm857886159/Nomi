import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { createLaneCodingPaths } from "../agentLane/laneCodingPaths.mjs";
import { createLaneCodingTools, loadPiCodingToolFactories } from "../agentLane/laneCodingTools.mjs";
import { createLaneSkillIndexSource, discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { getBuiltinPrompts } from "../promptLibrary/builtinPacks";
import type { LibraryPrompt } from "../shared/contracts/promptLibrary";
import {
  LIBRARY_SEARCH_CAPABILITY,
  LIBRARY_SEARCH_KINDS,
  librarySearchItemSchema,
  MAX_SEARCH_LIBRARY_TOTAL_BYTES,
} from "../shared/agentCapabilities/librarySearch";
import { resolveSkillIndexTier } from "../shared/skillCuration";
import { SKILL_PACKAGE_VERSION } from "../skills/skillPackage";
import type { SkillRecord } from "../skills/skillStore";
import {
  createPiLibrarySearchTransportAdapter,
  detectContentLanguage,
} from "./skillSearchTransportAdapters";

function makePrompt(partial: Partial<LibraryPrompt> & Pick<LibraryPrompt, "id" | "title" | "prompt">): LibraryPrompt {
  return {
    mediaUrl: "",
    mediaType: "image",
    promptType: "image",
    origin: "public",
    source: "GPT Image 2",
    sourceId: "evolink-gpt-image-2",
    sourceUrl: "https://github.com/EvoLinkAI/awesome-gpt-image-2-API-and-Prompts",
    ...partial,
  };
}

describe("search_library capability transport adapter", () => {
  it("searches the full library without language filtering and labels every item via detectContentLanguage(snippet)", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const builtinSkills = (await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }])).records;
    const builtinPrompts = await getBuiltinPrompts();
    const enPrompt = makePrompt({
      id: "en-diorama-1",
      title: "Miniature Diorama Skincare Ad",
      prompt: "A hyper-realistic miniature diorama product advertisement with studio softbox lighting and clean beige backdrop.",
      promptType: "image",
    });

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [...builtinPrompts, enPrompt],
      readUserPrompts: () => [],
      readSkills: async () => builtinSkills,
      getLocale: () => "en",
    });

    // 中文查询「三视图」：前两条均为精确匹配的三视图条目（BM25 按词密度排序，不再依赖同分字母序），每条 language 均等于对返回片段的 detectContentLanguage 实测值
    const zhDecision = await adapter.tryExecute({
      toolCallId: "search-zh-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "三视图" },
    });
    expect(zhDecision?.ok).toBe(true);
    if (!zhDecision || !zhDecision.ok) throw new Error("expected zh search success");
    expect(zhDecision.result.items.length).toBeGreaterThanOrEqual(2);
    expect(new Set(zhDecision.result.items.slice(0, 2).map((item) => item.id))).toEqual(
      new Set(["effect-character-three-view", "effect-scene-three-view"]),
    );
    expect(zhDecision.result.items[0]?.language).toBe("zh-CN");
    for (const item of zhDecision.result.items) {
      expect(item.language, item.id).toBe(detectContentLanguage(item.snippet));
    }

    const beforeAfterDecision = await adapter.tryExecute({
      toolCallId: "search-zh-before-after",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "清洁前后对比" },
    });
    expect(beforeAfterDecision?.ok).toBe(true);
    if (!beforeAfterDecision || !beforeAfterDecision.ok) throw new Error("expected before-after search success");
    expect(beforeAfterDecision.result.items.map((item) => item.id)).toContain("curated-product-before-after");

    // 中文查询「烛光」：命中中文标题的烛光配方（含新入仓 curated-candle-midnight-library 与原有 curated-candle-mood），且每条 language 与 detectContentLanguage(snippet) 一致
    const candleDecision = await adapter.tryExecute({
      toolCallId: "search-zh-candle",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "烛光" },
    });
    expect(candleDecision?.ok).toBe(true);
    if (!candleDecision || !candleDecision.ok) throw new Error("expected candle search success");
    expect(candleDecision.result.items.length).toBeGreaterThan(0);
    expect(candleDecision.result.items[0]?.id).toBe("curated-candle-midnight-library");
    expect(candleDecision.result.items[0]?.title).toContain("烛光");
    expect(candleDecision.result.items.some((item) => item.id === "curated-candle-mood")).toBe(true);
    expect(detectContentLanguage(candleDecision.result.items[0]?.title ?? "")).toBe("zh-CN");
    for (const item of candleDecision.result.items) {
      expect(item.language, item.id).toBe(detectContentLanguage(item.snippet));
    }

    // 英文查询（即使切到中文 locale）：按相关度命中英文广告视频配方与公开源
    const zhLocaleAdapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [...builtinPrompts, enPrompt],
      readUserPrompts: () => [],
      readSkills: async () => builtinSkills,
      getLocale: () => "zh-CN",
    });
    const enDecision = await zhLocaleAdapter.tryExecute({
      toolCallId: "search-en-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "turntable sneaker", kind: "video" },
    });
    expect(enDecision?.ok).toBe(true);
    if (!enDecision || !enDecision.ok) throw new Error("expected en search success");
    expect(enDecision.result.items.length).toBeGreaterThan(0);
    for (const item of enDecision.result.items) {
      expect(item.kind).toBe("video");
      expect(item.language, item.id).toBe(detectContentLanguage(item.snippet));
    }
    const turntable = enDecision.result.items.find((item) => item.id === "curated-product-turntable");
    expect(turntable).toMatchObject({
      kind: "video",
      language: "en",
      source: "LichAmnesia",
      license: "CC-BY-4.0",
    });
  });

  it("reports language as zh-CN (never en) when English query 'light' returns a Chinese prompt snippet and skips 'slight' substring false positives", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const builtinSkills = (await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }])).records;
    const builtinPrompts = await getBuiltinPrompts();
    const zhLightPrompt = makePrompt({
      id: "zh-portrait-light",
      title: "暖光人像 light",
      prompt: "柔和侧逆光人像特写，自然肤质与浅景深，保留真实光影层次（light）。",
      promptType: "image",
    });
    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [...builtinPrompts, zhLightPrompt],
      readUserPrompts: () => [],
      readSkills: async () => builtinSkills,
      getLocale: () => "en",
    });

    const lightDecision = await adapter.tryExecute({
      toolCallId: "search-en-light",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "light" },
    });
    expect(lightDecision?.ok).toBe(true);
    if (!lightDecision || !lightDecision.ok) throw new Error("expected light search success");
    expect(lightDecision.result.items.length).toBeGreaterThan(0);
    expect(lightDecision.result.items.map((item) => item.id)).not.toContain("builtin-expr-anger-1");
    for (const item of lightDecision.result.items) {
      expect(item.language, item.id).toBe(detectContentLanguage(item.snippet));
    }
    const chineseSnippetItems = lightDecision.result.items.filter(
      (item) => detectContentLanguage(item.snippet) === "zh-CN",
    );
    expect(chineseSnippetItems.map((item) => item.id)).toContain("zh-portrait-light");
    for (const item of chineseSnippetItems) {
      expect(item.language, item.id).toBe("zh-CN");
    }
  });

  it("ranks title > id > meta > body via MiniSearch BM25 boosts", async () => {
    const titleHit = makePrompt({
      id: "sample-a",
      title: "Kintsugi Bowl Macro",
      prompt: "Detailed porcelain tableware photograph on dark slate surface.",
      promptType: "image",
    });
    const idHit = makePrompt({
      id: "kintsugi-ceramic",
      title: "Porcelain Bowl Macro",
      prompt: "Detailed porcelain tableware photograph on dark slate surface.",
      promptType: "image",
    });
    const metaHit = makePrompt({
      id: "sample-c",
      title: "Porcelain Bowl Macro",
      tags: ["kintsugi"],
      prompt: "Detailed porcelain tableware photograph on dark slate surface.",
      promptType: "image",
    });
    const bodyHit = makePrompt({
      id: "sample-d",
      title: "Porcelain Bowl Macro",
      prompt: "Detailed porcelain tableware photograph with subtle kintsugi seam on dark slate surface.",
      promptType: "image",
    });

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [bodyHit, metaHit, idHit, titleHit],
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "en",
    });

    const res = await adapter.tryExecute({
      toolCallId: "search-boost-order",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "kintsugi", kind: "image" },
    });
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) throw new Error("expected boost order search success");
    expect(res.result.items.map((item) => item.id)).toEqual([
      "sample-a",
      "kintsugi-ceramic",
      "sample-c",
      "sample-d",
    ]);
  });

  it("supports English prefix search, CJK word segmentation, and duplicate IDs across sources", async () => {
    const duplicateUser = makePrompt({
      id: "shared-id",
      title: "青花瓷茶盏特写",
      prompt: "景德镇青花瓷茶盏在晨光木桌上的微距镜头。",
      origin: "user",
      promptType: "image",
    });
    const duplicatePublic = makePrompt({
      id: "shared-id",
      title: "Turntable Watch Commercial",
      prompt: "Luxury wristwatch rotating on a matte turntable stage with crisp rim reflections.",
      promptType: "video",
    });

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [duplicatePublic],
      readUserPrompts: () => [duplicateUser],
      readSkills: async () => [],
      getLocale: () => "zh-CN",
    });

    const prefixRes = await adapter.tryExecute({
      toolCallId: "search-prefix",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "turntab" },
    });
    expect(prefixRes?.ok).toBe(true);
    if (!prefixRes || !prefixRes.ok) throw new Error("expected prefix search success");
    expect(prefixRes.result.items.map((item) => item.id)).toEqual(["shared-id"]);
    expect(prefixRes.result.items[0]?.kind).toBe("video");

    const cjkRes = await adapter.tryExecute({
      toolCallId: "search-cjk-seg",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "青花瓷茶盏" },
    });
    expect(cjkRes?.ok).toBe(true);
    if (!cjkRes || !cjkRes.ok) throw new Error("expected cjk search success");
    expect(cjkRes.result.items.map((item) => item.id)).toEqual(["shared-id"]);
    expect(cjkRes.result.items[0]?.kind).toBe("image");
  });

  it("breaks exact BM25 score ties deterministically by id ascending", async () => {
    const promptB = makePrompt({
      id: "tie-beta",
      title: "Glass Prism Refraction",
      prompt: "Clean studio glass prism casting rainbow light on white paper.",
      promptType: "image",
    });
    const promptA = makePrompt({
      id: "tie-alpha",
      title: "Glass Prism Refraction",
      prompt: "Clean studio glass prism casting rainbow light on white paper.",
      promptType: "image",
    });

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [promptB, promptA],
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "en",
    });

    const res = await adapter.tryExecute({
      toolCallId: "search-tie",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "prism refraction", kind: "image" },
    });
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) throw new Error("expected tie search success");
    expect(res.result.items.map((item) => item.id)).toEqual(["tie-alpha", "tie-beta"]);
  });

  it("uses language only as a ranking weight so matching-language entries rank first without excluding other languages", async () => {
    const zhPrompt = makePrompt({
      id: "bilingual-rank-zh",
      title: "霓虹雨夜巷口 neon rain",
      prompt: "潮湿石板路霓虹灯牌反光特写，温暖烛光与霓虹交错的电影感雨夜镜头（neon rain）。",
      promptType: "image",
    });
    const enPrompt = makePrompt({
      id: "bilingual-rank-en",
      title: "Cyberpunk Alley neon rain",
      prompt: "Wet cobblestone alley reflecting neon rain signage in anamorphic cinema lighting.",
      promptType: "image",
    });

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [enPrompt, zhPrompt],
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "en",
    });

    const preferZh = await adapter.tryExecute({
      toolCallId: "rank-zh",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "neon rain", language: "zh-CN" },
    });
    expect(preferZh?.ok).toBe(true);
    if (!preferZh || !preferZh.ok) throw new Error("expected preferZh search success");
    expect(preferZh.result.totalMatches).toBe(2);
    expect(preferZh.result.items.map((item) => item.id)).toEqual(["bilingual-rank-zh", "bilingual-rank-en"]);
    expect(preferZh.result.items.map((item) => item.language)).toEqual(["zh-CN", "en"]);

    const preferEn = await adapter.tryExecute({
      toolCallId: "rank-en",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "neon rain", language: "en" },
    });
    expect(preferEn?.ok).toBe(true);
    if (!preferEn || !preferEn.ok) throw new Error("expected preferEn search success");
    expect(preferEn.result.totalMatches).toBe(2);
    expect(preferEn.result.items.map((item) => item.id)).toEqual(["bilingual-rank-en", "bilingual-rank-zh"]);
    expect(preferEn.result.items.map((item) => item.language)).toEqual(["en", "zh-CN"]);

    // 即使显式传 language=en 去查纯中文词，也不排除该中文条目
    const crossLang = await adapter.tryExecute({
      toolCallId: "cross-lang",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "石板路霓虹", language: "en" },
    });
    expect(crossLang?.ok).toBe(true);
    if (!crossLang || !crossLang.ok) throw new Error("expected crossLang search success");
    expect(crossLang.result.items.map((item) => item.id)).toEqual(["bilingual-rank-zh"]);
    expect(crossLang.result.items[0]?.language).toBe("zh-CN");
  });

  it("excludes effect-* and developer skills when searching kind=skill while finding creator skills", async () => {
    const devSkill: SkillRecord = {
      name: "dev-only-pack",
      directoryName: "dev-only-pack",
      filePath: "/skills/dev-only-pack/SKILL.md",
      packageDir: "/skills/dev-only-pack",
      description: "Internal developer consistency harness",
      content: "Internal developer consistency harness for release checks.",
      body: "---\nname: dev-only-pack\ndescription: Internal developer consistency harness\n---\nInternal developer consistency harness.",
      manifest: { version: "1.0.0", selectableInWorkbench: false, tools: [], requiredProviders: [] },
      origin: "builtin",
      audience: "internal",
      packageVersion: SKILL_PACKAGE_VERSION,
      contentHash: "b".repeat(64),
      requiresCodingTools: false,
    };
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const builtinSkills = (await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }])).records;

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => [...builtinSkills, devSkill],
      getLocale: () => "en",
    });

    const res = await adapter.tryExecute({
      toolCallId: "search-skill-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "consistency", kind: "skill", language: "en" },
    });
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) throw new Error("expected skill search success");
    const ids = res.result.items.map((item) => item.id);
    expect(ids).toContain("director-consistency");
    expect(ids).not.toContain("dev-only-pack");
    expect(ids.some((id) => id.startsWith("effect-"))).toBe(false);
  });

  // 用真技能包、照创作者会说的话搜：几种广告拍法各归各的，一上来亮产品的仍归 brand-promo。
  it.each([
    ["照讲道理那种拍法", "explain-first-ad"],
    ["先讲原理再带产品", "explain-first-ad"],
    ["像科普一样的广告", "explain-first-ad"],
    ["讲道理的长片", "explain-first-ad"],
    ["先吊胃口再带产品", "cliffhanger-ad"],
    ["中间插一段广告", "cliffhanger-ad"],
    ["当正片拍", "content-first-ad"],
    ["最后才亮牌子", "content-first-ad"],
    ["检查广告稿子", "pre-shoot-check"],
    ["剧情前后接不上", "pre-shoot-check"],
    ["这份稿子能不能拍", "pre-shoot-check"],
    ["开拍前过一遍剧本", "pre-shoot-check"],
    ["产品宣传片", "brand-promo"],
    ["产品视频", "brand-promo"],
  ])("ranks the right ad skill first for %s", async (query, expected) => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);
    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => records,
      getLocale: () => "zh-CN",
    });
    const res = await adapter.tryExecute({
      toolCallId: "search-ad-skill",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query, kind: "skill" },
    });
    if (!res || !res.ok) throw new Error("expected ad skill search success");
    expect(res.result.items[0]?.id).toBe(expected);
  });

  it("still returns creator-visible search-only Tier 1 skills from search_library(kind=skill)", async () => {
    const tier1Skill: SkillRecord = {
      name: "flux-3-prompt-guide",
      directoryName: "flux-3-prompt-guide",
      filePath: "/skills/flux-3-prompt-guide/SKILL.md",
      packageDir: "/skills/flux-3-prompt-guide",
      description: "Prompt structure guide for FLUX 3 image generation",
      content: "Use explicit lighting, lens, and subject placement cues for FLUX 3.",
      body: "---\nname: flux-3-prompt-guide\ndescription: Prompt structure guide for FLUX 3\n---\nUse explicit lighting cues.",
      manifest: { version: "1.0.0", selectableInWorkbench: true, tools: [], requiredProviders: ["image"] },
      curation: {
        kind: "skill",
        indexTier: "search-only",
        title: { "zh-CN": "FLUX 3 提示词指南", en: "FLUX 3 Prompt Guide" },
        summary: { "zh-CN": "按需发现的 FLUX 3 构图与光线指南。", en: "On-demand FLUX 3 framing and lighting guide." },
        appliesTo: ["image"],
        group: { "zh-CN": "模型指南", en: "Model Guides" },
        slots: [],
        license: "MIT",
        source: {
          url: "https://github.com/example/flux-skill",
          revision: "0".repeat(40),
          author: "example",
          changes: "tier1 test fixture",
          evidence: ["https://github.com/example/flux-skill"],
        },
      },
      origin: "builtin",
      audience: "internal",
      packageVersion: SKILL_PACKAGE_VERSION,
      contentHash: "c".repeat(64),
      requiresCodingTools: false,
    };

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => [tier1Skill],
      getLocale: () => "en",
    });

    const res = await adapter.tryExecute({
      toolCallId: "search-tier1-skill",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "FLUX 3 framing", kind: "skill", language: "en" },
    });
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) throw new Error("expected tier1 search success");
    expect(res.result.items).toEqual([
      expect.objectContaining({
        kind: "skill",
        id: "flux-3-prompt-guide",
        title: "FLUX 3 Prompt Guide",
        location: "skill://flux-3-prompt-guide",
        license: "MIT",
      }),
    ]);
  });

  it("derives kind strictly from PromptMediaType | 'skill' without dead 'audio' enum", async () => {
    expect(LIBRARY_SEARCH_KINDS).toEqual(["image", "video", "skill"]);
    expect((LIBRARY_SEARCH_KINDS as readonly string[]).includes("audio")).toBe(false);

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "zh-CN",
    });
    const invalid = await adapter.tryExecute({
      toolCallId: "search-audio-dead",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "雨声", kind: "audio" },
    });
    expect(invalid).toMatchObject({ ok: false, code: "library_search_invalid_input" });
  });

  it("caps returned items at exactly 5 when more than 5 short entries match", async () => {
    const shortPrompts: LibraryPrompt[] = Array.from({ length: 8 }, (_, idx) =>
      makePrompt({
        id: `short-mug-${idx + 1}`,
        title: `Ceramic Mug Studio Shot ${idx + 1}`,
        prompt: `Clean studio product photo of ceramic mug ${idx + 1} with soft rim light.`,
        promptType: "image",
      }),
    );

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => shortPrompts,
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "en",
    });

    const decision = await adapter.tryExecute({
      toolCallId: "search-exact-5",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "ceramic mug studio", kind: "image" },
    });
    expect(decision?.ok).toBe(true);
    if (!decision || !decision.ok) throw new Error("expected exact-5 search success");
    expect(decision.result.totalMatches).toBe(8);
    expect(decision.result.items).toHaveLength(5);
    expect(decision.result.truncated).toBe(true);
  });

  it("enforces the UTF-8 total byte ceiling on oversized prompt bodies", async () => {
    const hugePrompts: LibraryPrompt[] = Array.from({ length: 9 }, (_, idx) =>
      makePrompt({
        id: `huge-en-${idx + 1}`,
        title: `Cinematic Cyberpunk Rain Alley ${idx + 1}`,
        prompt: `Cinematic cyberpunk neon rain alley shot ${idx + 1}: ${"ultra-detailed anamorphic lens flare reflection ".repeat(40)}`,
        promptType: "video",
        source: "Seedance 2.0",
        sourceId: "seedance-2",
      }),
    );

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => hugePrompts,
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "en",
    });

    const decision = await adapter.tryExecute({
      toolCallId: "search-cap-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "cyberpunk neon rain", kind: "video", model: "seedance" },
    });
    expect(decision?.ok).toBe(true);
    if (!decision || !decision.ok) throw new Error("expected capped search success");
    expect(decision.result.totalMatches).toBe(9);
    expect(decision.result.items.length).toBeLessThanOrEqual(5);
    expect(decision.result.truncated).toBe(true);
    const actualBytes = Buffer.byteLength(JSON.stringify(decision.result), "utf8");
    expect(actualBytes).toBeLessThanOrEqual(MAX_SEARCH_LIBRARY_TOTAL_BYTES);
    expect(decision.result.byteLength).toBe(actualBytes);
    for (const item of decision.result.items) {
      expect(item.snippet.endsWith("…")).toBe(true);
    }
  });

  it("explicitly reports when no items match the query", async () => {
    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => [],
      getLocale: () => "zh-CN",
    });

    const empty = await adapter.tryExecute({
      toolCallId: "search-empty-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "不存在的火星鲸鱼配方xyz" },
    });
    expect(empty?.ok).toBe(true);
    if (!empty || !empty.ok) throw new Error("expected empty search success");
    expect(empty.result.items).toEqual([]);
    expect(empty.result.totalMatches).toBe(0);
    expect(empty.result.truncated).toBe(false);
    expect(empty.result.message).toMatch(/未在.*库中找到/);
  });

  it("never exposes host absolute paths, worktree roots, or usernames in search_library(kind=skill) output", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const builtinSkills = (await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }])).records;
    const simulatedUserSkills: SkillRecord[] = [
      {
        name: "user-custom-framing",
        directoryName: "user-custom-framing",
        filePath: "/Users/canary_alice_secret_user/Library/Application Support/Nomi/skills/user-custom-framing/SKILL.md",
        packageDir: "/Users/canary_alice_secret_user/Library/Application Support/Nomi/skills/user-custom-framing",
        description: "Personal anamorphic framing rules for privcanarytok",
        content: "Personal anamorphic framing guide with golden-hour rim lighting.",
        body: "---\nname: user-custom-framing\ndescription: Personal anamorphic framing rules\n---\nPersonal anamorphic framing guide.",
        manifest: null,
        origin: "user",
        audience: "internal",
        packageVersion: SKILL_PACKAGE_VERSION,
        contentHash: "d".repeat(64),
        requiresCodingTools: false,
      },
      {
        name: "win-custom-lighting",
        directoryName: "win-custom-lighting",
        filePath: "C:\\Users\\canary_bob_win_user\\AppData\\Roaming\\Nomi\\skills\\win-custom-lighting\\SKILL.md",
        packageDir: "C:\\Users\\canary_bob_win_user\\AppData\\Roaming\\Nomi\\skills\\win-custom-lighting",
        description: "Windows studio key lighting rules for privcanarytok",
        content: "Windows studio key lighting checklist.",
        body: "---\nname: win-custom-lighting\ndescription: Windows studio key lighting rules\n---\nWindows studio key lighting checklist.",
        manifest: null,
        origin: "user",
        audience: "internal",
        packageVersion: SKILL_PACKAGE_VERSION,
        contentHash: "e".repeat(64),
        requiresCodingTools: false,
      },
      {
        name: "linux-custom-pacing",
        directoryName: "linux-custom-pacing",
        filePath: "/home/canary_carol_linux_user/.config/Nomi/skills/linux-custom-pacing/SKILL.md",
        packageDir: "/home/canary_carol_linux_user/.config/Nomi/skills/linux-custom-pacing",
        description: "Linux montage pacing rules for privcanarytok",
        content: "Linux montage pacing checklist.",
        body: "---\nname: linux-custom-pacing\ndescription: Linux montage pacing rules\n---\nLinux montage pacing checklist.",
        manifest: null,
        origin: "user",
        audience: "internal",
        packageVersion: SKILL_PACKAGE_VERSION,
        contentHash: "f".repeat(64),
        requiresCodingTools: false,
      },
    ];

    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => [],
      readUserPrompts: () => [],
      readSkills: async () => [...builtinSkills, ...simulatedUserSkills],
      getLocale: () => "en",
    });

    const userRes = await adapter.tryExecute({
      toolCallId: "search-privacy-user",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "privcanarytok", kind: "skill", language: "en" },
    });
    expect(userRes?.ok).toBe(true);
    if (!userRes || !userRes.ok) throw new Error("expected user privacy search success");
    expect(userRes.result.items.map((item) => item.id).sort()).toEqual([
      "linux-custom-pacing",
      "user-custom-framing",
      "win-custom-lighting",
    ]);
    const userSerialized = JSON.stringify(userRes.result);
    for (const forbidden of [
      "canary_alice_secret_user",
      "canary_bob_win_user",
      "canary_carol_linux_user",
      "/Users/",
      "/home/",
      "C:\\\\",
      "C:/",
      os.homedir(),
      process.cwd(),
    ]) {
      expect(userSerialized).not.toContain(forbidden);
    }
    for (const item of userRes.result.items) {
      expect(item.location).toBe(`skill://${item.id}`);
    }

    const builtinRes = await adapter.tryExecute({
      toolCallId: "search-privacy-builtin",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "跑酷 追逐 动作编排", kind: "skill" },
    });
    expect(builtinRes?.ok).toBe(true);
    if (!builtinRes || !builtinRes.ok) throw new Error("expected builtin privacy search success");
    const builtinSerialized = JSON.stringify(builtinRes.result);
    expect(builtinSerialized).not.toContain(process.cwd());
    expect(builtinSerialized).not.toContain(os.homedir());
    expect(builtinSerialized).not.toMatch(/\/Users\/|\/home\/|[A-Za-z]:\\/);

    // Schema-level positive control: raw host paths must be rejected by librarySearchItemSchema itself.
    for (const badLocation of [
      "/Users/canary_alice_secret_user/skills/user-custom-framing/SKILL.md",
      "C:\\Users\\canary_bob_win_user\\skills\\win-custom-lighting\\SKILL.md",
      "skill://../escape",
      "skill://user-custom-framing/SKILL.md",
    ]) {
      expect(
        librarySearchItemSchema.safeParse({
          kind: "skill",
          id: "user-custom-framing",
          title: "Framing",
          snippet: "Framing guide",
          language: "en",
          source: "User",
          location: badLocation,
          license: "user",
        }).success,
        `expected schema to reject raw/non-canonical location ${badLocation}`,
      ).toBe(false);
    }
  });

  it("discovers all 19 default search-only built-in creator skills via search_library(kind=skill) and reads each full SKILL.md through its logical skill:// location", async () => {
    const { records } = await discoverSkillRecords([{ path: path.resolve(process.cwd(), "skills"), origin: "builtin" }]);
    const skillIndex = createLaneSkillIndexSource(() => records);
    const refreshed = await skillIndex.refresh();
    const projectDir = await mkdtemp(path.join(os.tmpdir(), "nomi-search-skill-read-"));
    try {
      const paths = await createLaneCodingPaths(
        projectDir,
        () => skillIndex.current().trustedSkillRoots,
        () => skillIndex.current().skillLocations,
      );
      const tools = await createLaneCodingTools({
        projectDir,
        trustedSkillRoots: () => skillIndex.current().trustedSkillRoots,
        trustedSkillLocations: () => skillIndex.current().skillLocations,
        canReadProject: async () => false,
        sandbox: { active: true, operations: { exec: async () => { throw new Error("bash not used"); } }, close: async () => undefined },
        bashTimeoutMs: 5_000,
        factories: await loadPiCodingToolFactories(),
      });
      const readTool = tools.find((tool) => tool.name === "read")!;
      const adapter = createPiLibrarySearchTransportAdapter({
        readPrompts: async () => [],
        readUserPrompts: () => [],
        readSkills: async () => records,
        getLocale: () => "zh-CN",
      });

      const onDemandCases: ReadonlyArray<readonly [string, string]> = [
        ["director-action", "跑酷 追逐 动作编排"],
        ["director-guzhuang", "古装 服饰 建筑形制"],
        ["director-keyframe-review", "参考图 审查 设定图"],
        ["director-performance", "文戏 表演 微表情 肢体"],
        ["director-sound", "声音设计 音效 配乐"],
        ["director-staging", "多角色调度 站位 视线"],
        ["director-style-otomo-wright", "大友启史 埃德加 动作剪辑风格"],
        ["director-transitions", "创意转场 遮挡 甩镜"],
        ["writer-adaptation", "小说 改编 剧本"],
        ["writer-behavior-psychology", "行为心理学 角色心理"],
        ["writer-dialogue", "对白 台词 潜台词"],
        ["writer-improv", "即兴 对白 台词"],
        ["writer-incubation", "创意孵化 故事根系"],
        ["writer-novel-digester", "小说消化 原著拆解"],
        ["writer-review", "剧本审查 导演视角"],
        ["writer-songfangjin", "宋方金 生活质感"],
        ["writer-structure", "故事结构 Truby 骨架"],
        ["writer-style-schrader", "保罗 施拉德 克制叙事"],
        ["skill-author", "AI 写技能 转写 Nomi 技能"],
      ];

      expect(onDemandCases).toHaveLength(19);
      let readCount = 0;
      for (const [skillId, query] of onDemandCases) {
        const record = records.find((item) => item.directoryName === skillId);
        expect(record, `missing builtin skill ${skillId}`).toBeDefined();
        expect(resolveSkillIndexTier(record!), `${skillId} should default to search-only`).toBe("search-only");
        expect(refreshed.promptSection, `${skillId} should not be resident in <available_skills>`).not.toContain(`<name>${record!.name}</name>`);
        const res = await adapter.tryExecute({
          toolCallId: `search-${skillId}`,
          toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
          args: { query, kind: "skill" },
        });
        expect(res?.ok, `${skillId} search failed`).toBe(true);
        if (!res || !res.ok) continue;
        const serialized = JSON.stringify(res.result);
        expect(serialized).not.toContain(process.cwd());
        expect(serialized).not.toMatch(/\/Users\/|\/home\/|[A-Za-z]:\\/);
        const found = res.result.items.find((item) => item.id === skillId);
        expect(found, `${skillId} not found for "${query}"`).toBeDefined();
        expect(found?.location, `${skillId} should expose logical skill:// handle`).toBe(`skill://${skillId}`);
        const canonicalPath = await paths.readSkill(found!.location!);
        const fullMarkdown = (await readFile(canonicalPath, "utf8")).trim();
        expect(fullMarkdown, `${skillId} readSkill content mismatch`).toBe(record!.body);
        const nativeRead = await readTool.execute(`read-${skillId}`, { path: found!.location! }, new AbortController().signal);
        const readText = (nativeRead.content.find((block) => block.type === "text") as { text: string } | undefined)?.text?.trim();
        expect(readText, `${skillId} native read content mismatch`).toBe(record!.body);
        expect((nativeRead.details as { skill?: { name?: string } } | undefined)?.skill?.name).toBe(skillId);
        readCount++;
      }
      expect(readCount).toBe(19);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
