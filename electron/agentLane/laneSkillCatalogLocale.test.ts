import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { setDesktopLocale } from "../desktopLocale";
import { isCreatorVisibleSkill, type SkillRecord } from "../skills/skillStore";
import { repoSkillTruth } from "../../tests/fixtures/skills/repoSkillTruth";
import {
  createLaneSkillIndexSource,
  discoverSkillRecords,
  resolveSkillIndexDescription,
} from "./laneSkillCatalog.mjs";

// 上限只许减不许增；唯一一次上调：入仓第一个第三方技能（seedance-2-prompt-guide，+296 / +279 字节，在设计卡 ★7 的 +400 字符预算内）。
// 此前：zh 13_132 / en 7_295（迁出 2 个开发技能、删 7 个重复 curated-*、8 个广告单条配方转 effect 后的真实值）。
// 路径归一为 `/skills/<dir>/SKILL.md`，避免不同机器工作树前缀长度影响字节数。
export const AVAILABLE_SKILLS_ZH_BYTE_CEILING = 13_428;
export const AVAILABLE_SKILLS_EN_BYTE_CEILING = 7_574;

function canonicalizeLocations(records: readonly SkillRecord[]): SkillRecord[] {
  return records.map((record) => ({
    ...record,
    filePath: `/skills/${record.directoryName}/SKILL.md`,
    packageDir: `/skills/${record.directoryName}`,
  }));
}

function assertWithinAvailableSkillsBudget(section: string, ceilingBytes: number): void {
  const actualBytes = Buffer.byteLength(section, "utf8");
  if (actualBytes > ceilingBytes) {
    throw new Error(`<available_skills> byte budget exceeded: ${actualBytes} > ${ceilingBytes}`);
  }
}

describe("laneSkillCatalog locale projection and byte budget", () => {
  afterEach(() => {
    setDesktopLocale("zh-CN");
  });

  it("projects English curation summaries in English UI and refreshes immediately when UI language switches", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);
    const visible = canonicalizeLocations(records.filter(isCreatorVisibleSkill));

    setDesktopLocale("en");
    const indexSource = createLaneSkillIndexSource(() => visible);
    const enIndex = await indexSource.refresh();
    expect(enIndex.promptSection).toContain("<name>brand-promo</name>");
    expect(enIndex.promptSection).toContain("Product promo film. For ads that explain first, use Explain-first ad.");
    expect(enIndex.promptSection).toContain("Preserve character, prop and location identity across shots.");
    expect(enIndex.promptSection).not.toContain("治 AI 视频多镜头");
    // 入仓的第三方技能：两种界面语言各读到自己的简介（单一目录、一份正文，双语走 curation 的 title / summary）
    expect(enIndex.promptSection).toContain("<name>seedance-2-prompt-guide</name>");
    expect(enIndex.promptSection).toContain("Official Volcano Engine Seedance 2.0 prompt engineering and troubleshooting guide");
    expect(enIndex.promptSection).not.toContain("火山引擎官方 Seedance 2.0 提示词重构与排障指南");

    // 同一会话中途切换界面语言到中文：fingerprint 包含 locale，下一次 refresh 立即重算为中文描述
    setDesktopLocale("zh-CN");
    const zhIndex = await indexSource.refresh();
    expect(zhIndex).not.toBe(enIndex);
    expect(zhIndex.promptSection).toContain("产品/品牌宣传片：产品从头露到尾");
    expect(zhIndex.promptSection).toContain("治 AI 视频多镜头");
    expect(zhIndex.promptSection).toContain("火山引擎官方 Seedance 2.0 提示词重构与排障指南");
    expect(zhIndex.promptSection).not.toContain("Official Volcano Engine Seedance 2.0 prompt engineering and troubleshooting guide");
  });

  it("falls back to frontmatter description when a user skill has no localized curation summary", () => {
    const plainRecord = {
      description: "Custom user workflow without curation metadata.",
      curation: undefined,
    };
    expect(resolveSkillIndexDescription(plainRecord, "en")).toBe("Custom user workflow without curation metadata.");
    expect(resolveSkillIndexDescription(plainRecord, "zh-CN")).toBe("Custom user workflow without curation metadata.");
  });

  it("enforces the shrink-only UTF-8 byte ceiling on <available_skills> and fails when exceeded", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);
    const visible = canonicalizeLocations(records.filter(isCreatorVisibleSkill));
    expect(visible).toHaveLength(repoSkillTruth().skills);

    setDesktopLocale("zh-CN");
    const zhSection = (await createLaneSkillIndexSource(() => visible).refresh()).promptSection;
    expect(Buffer.byteLength(zhSection, "utf8")).toBeLessThanOrEqual(AVAILABLE_SKILLS_ZH_BYTE_CEILING);
    assertWithinAvailableSkillsBudget(zhSection, AVAILABLE_SKILLS_ZH_BYTE_CEILING);

    setDesktopLocale("en");
    const enSection = (await createLaneSkillIndexSource(() => visible).refresh()).promptSection;
    expect(Buffer.byteLength(enSection, "utf8")).toBeLessThanOrEqual(AVAILABLE_SKILLS_EN_BYTE_CEILING);
    assertWithinAvailableSkillsBudget(enSection, AVAILABLE_SKILLS_EN_BYTE_CEILING);

    // 阳性反例：再塞进一条技能超出上限时，预算守卫必须当场报红
    const bloatedSection = `${enSection}\n  <skill><name>extra-bloat</name><description>${"x".repeat(200)}</description></skill>`;
    expect(() => assertWithinAvailableSkillsBudget(bloatedSection, AVAILABLE_SKILLS_EN_BYTE_CEILING)).toThrow(
      /byte budget exceeded/,
    );
  });

  it("excludes search-only Tier 1 skills from <available_skills> while keeping them in entries and trustedSkillRoots", async () => {
    const skillsRoot = path.resolve(process.cwd(), "skills");
    const { records } = await discoverSkillRecords([{ path: skillsRoot, origin: "builtin" }]);
    const visible = canonicalizeLocations(records.filter(isCreatorVisibleSkill));
    const seedance = visible.find((record) => record.directoryName === "seedance-2-prompt-guide");
    expect(seedance).toBeDefined();

    const tieredRecords: SkillRecord[] = [
      ...visible,
      {
        ...seedance!,
        name: "tier1-search-only-guide",
        directoryName: "tier1-search-only-guide",
        filePath: "/skills/tier1-search-only-guide/SKILL.md",
        packageDir: "/skills/tier1-search-only-guide",
        curation: {
          ...seedance!.curation!,
          indexTier: "search-only",
          title: { "zh-CN": "按需指南", en: "On-demand guide" },
          summary: { "zh-CN": "只通过按需检索发现。", en: "Discover only via search_library." },
        },
      },
    ];

    for (const locale of ["zh-CN", "en"] as const) {
      setDesktopLocale(locale);
      const indexSource = createLaneSkillIndexSource(() => tieredRecords);
      const index = await indexSource.refresh();
      expect(index.entries.some((entry) => entry.name === "tier1-search-only-guide")).toBe(true);
      expect(index.trustedSkillRoots).toContain("/skills/tier1-search-only-guide");
      expect(index.promptSection).not.toContain("tier1-search-only-guide");
      assertWithinAvailableSkillsBudget(
        index.promptSection,
        locale === "zh-CN" ? AVAILABLE_SKILLS_ZH_BYTE_CEILING : AVAILABLE_SKILLS_EN_BYTE_CEILING,
      );
    }

    // 切换 indexTier 必须让 fingerprint 失效并立即重算 promptSection
    let currentTier: "resident" | "search-only" = "search-only";
    setDesktopLocale("en");
    const source = createLaneSkillIndexSource(() => [
      {
        ...seedance!,
        name: "flip-tier-skill",
        directoryName: "flip-tier-skill",
        filePath: "/skills/flip-tier-skill/SKILL.md",
        packageDir: "/skills/flip-tier-skill",
        curation: { ...seedance!.curation!, indexTier: currentTier },
      },
    ]);
    const hidden = await source.refresh();
    expect(hidden.promptSection).toBe("");
    expect(hidden.trustedSkillRoots).toEqual(["/skills/flip-tier-skill"]);

    currentTier = "resident";
    const shown = await source.refresh();
    expect(shown).not.toBe(hidden);
    expect(shown.promptSection).toContain("<name>flip-tier-skill</name>");
  });
});
