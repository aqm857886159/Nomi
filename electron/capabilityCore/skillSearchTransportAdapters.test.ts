import path from "node:path";
import { describe, expect, it } from "vitest";

import { discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { getBuiltinPrompts } from "../promptLibrary/builtinPacks";
import type { LibraryPrompt } from "../shared/contracts/promptLibrary";
import {
  LIBRARY_SEARCH_CAPABILITY,
  LIBRARY_SEARCH_KINDS,
  MAX_SEARCH_LIBRARY_TOTAL_BYTES,
} from "../shared/agentCapabilities/librarySearch";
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

    // 中文查询「三视图」：第一条为中文条目，每条 language 均等于对返回片段的 detectContentLanguage 实测值
    const zhDecision = await adapter.tryExecute({
      toolCallId: "search-zh-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "三视图" },
    });
    expect(zhDecision?.ok).toBe(true);
    if (!zhDecision || !zhDecision.ok) throw new Error("expected zh search success");
    expect(zhDecision.result.items.length).toBeGreaterThan(0);
    expect(zhDecision.result.items[0]?.id).toBe("effect-character-three-view");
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

  it("reports language as zh-CN (never en) when English query 'light' returns a Chinese prompt snippet", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const builtinSkills = (await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }])).records;
    const builtinPrompts = await getBuiltinPrompts();
    const adapter = createPiLibrarySearchTransportAdapter({
      readPrompts: async () => builtinPrompts,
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
    for (const item of lightDecision.result.items) {
      expect(item.language, item.id).toBe(detectContentLanguage(item.snippet));
    }
    const chineseSnippetItems = lightDecision.result.items.filter(
      (item) => detectContentLanguage(item.snippet) === "zh-CN",
    );
    expect(chineseSnippetItems.length).toBeGreaterThan(0);
    for (const item of chineseSnippetItems) {
      expect(item.language, item.id).toBe("zh-CN");
    }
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
});
