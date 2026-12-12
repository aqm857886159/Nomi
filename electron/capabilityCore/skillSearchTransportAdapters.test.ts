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
import { createPiLibrarySearchTransportAdapter } from "./skillSearchTransportAdapters";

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
  it("routes Chinese queries to the Chinese track and English queries to the English track without cross-language leakage", async () => {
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

    // 中文查询（即使当前桌面 locale 为 en）：只回中文轨条目，不混入英文提示词
    const zhDecision = await adapter.tryExecute({
      toolCallId: "search-zh-1",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "三视图" },
    });
    expect(zhDecision?.ok).toBe(true);
    if (!zhDecision || !zhDecision.ok) throw new Error("expected zh search success");
    expect(zhDecision.result.items.length).toBeGreaterThan(0);
    expect(zhDecision.result.items.every((item) => item.language === "zh-CN")).toBe(true);
    expect(zhDecision.result.items.some((item) => item.id === "effect-character-three-view")).toBe(true);
    expect(zhDecision.result.items.some((item) => item.id === "en-diorama-1")).toBe(false);

    // 评审 9 真实反例：英文正文但带中文标题/摘要的精选提示词，用中文查标题或关键词必须命中
    const beforeAfterDecision = await adapter.tryExecute({
      toolCallId: "search-zh-before-after",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "清洁前后对比" },
    });
    expect(beforeAfterDecision?.ok).toBe(true);
    if (!beforeAfterDecision || !beforeAfterDecision.ok) throw new Error("expected before-after search success");
    expect(beforeAfterDecision.result.items.map((item) => item.id)).toContain("curated-product-before-after");

    const candleDecision = await adapter.tryExecute({
      toolCallId: "search-zh-candle",
      toolName: LIBRARY_SEARCH_CAPABILITY.aliases.method,
      args: { query: "烛光" },
    });
    expect(candleDecision?.ok).toBe(true);
    if (!candleDecision || !candleDecision.ok) throw new Error("expected candle search success");
    expect(candleDecision.result.items.some((item) => item.id === "curated-candle-mood" && item.title === "烛光氛围短片")).toBe(true);

    // 英文查询（即使切到中文 locale）：只回英文轨条目，含转入提示词库的 8 条广告视频配方与英文公开源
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
    expect(enDecision.result.items.every((item) => item.language === "en" && item.kind === "video")).toBe(true);
    const turntable = enDecision.result.items.find((item) => item.id === "curated-product-turntable");
    expect(turntable).toMatchObject({
      kind: "video",
      language: "en",
      source: "LichAmnesia",
      license: "CC-BY-4.0",
    });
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
    expect(empty.result.message).toMatch(/未在中文库中找到/);
  });
});
