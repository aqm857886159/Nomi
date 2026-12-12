import path from "node:path";
import { describe, expect, it } from "vitest";

import { discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { getBuiltinPrompts } from "../promptLibrary/builtinPacks";
import type { LibraryPrompt } from "../shared/contracts/promptLibrary";
import {
  LIBRARY_SEARCH_CAPABILITY,
  MAX_SEARCH_LIBRARY_ITEMS,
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

  it("truncates beyond 5 matches and enforces the UTF-8 total byte ceiling on oversized prompt bodies", async () => {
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
    expect(decision.result.items.length).toBeLessThanOrEqual(MAX_SEARCH_LIBRARY_ITEMS);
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
