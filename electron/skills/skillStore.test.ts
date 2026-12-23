import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// 目录来自 pi 的加载器（岛上、async）；这里测的是 skillStore 留下的**策略**层，喂它的是真目录。
import { createLaneCodingPaths } from "../agentLane/laneCodingPaths.mjs";
import { prepareLaneSkillContext } from "../agentLane/laneInputPreparation";
import { createLaneSkillIndexSource, discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { resolveRequestedSkill } from "../harness/context/agentContext";
import { projectSkillsForRenderer } from "./skillIpc";
import type { SkillManifest } from "./skillManifestSchema";
import { SKILL_PACKAGE_VERSION } from "./skillPackage";
import {
  findSkillRecord,
  listSkillSummariesForMcp,
  readSkillContentForMcp,
  isCreatorVisibleSkill,
  normalizeSkillLookupKey,
  type SkillRecord,
} from "./skillStore";

function manifest(partial: Partial<SkillManifest>): SkillManifest {
  return {
    version: "1.0.0",
    tools: [],
    requiredProviders: [],
    ...partial,
  };
}

function record(name: string, directoryName: string): SkillRecord {
  return {
    name,
    directoryName,
    filePath: `${directoryName}/SKILL.md`,
    packageDir: directoryName,
    description: "Test skill",
    content: "x",
    body: "x",
    manifest: null,
    origin: "builtin",
    audience: "internal",
    packageVersion: SKILL_PACKAGE_VERSION,
    contentHash: "a".repeat(64),
    requiresCodingTools: false,
  };
}

const records: SkillRecord[] = [
  record("workbench.generation", "workbench-generation"),
  record("workbench.storyboard.planner", "workbench-storyboard-planner"),
  record("brand.promo", "brand-promo"),
];

describe("normalizeSkillLookupKey", () => {
  it("normalizes camelCase / dots / underscores to kebab", () => {
    expect(normalizeSkillLookupKey("workbench.storyboard.planner")).toBe("workbench-storyboard-planner");
    expect(normalizeSkillLookupKey("brandPromo")).toBe("brand-promo");
  });
});

describe("findSkillRecord", () => {
  it("matches exact name first", () => {
    expect(findSkillRecord("brand.promo", "", records)?.name).toBe("brand.promo");
  });

  it("matches by prefix (e.g. creation mode key under a base skill name)", () => {
    expect(findSkillRecord("workbench-generation", "", records)?.name).toBe(
      "workbench.generation",
    );
  });

  it("falls back to normalized directory-name match", () => {
    expect(findSkillRecord("brand-promo", "", records)?.name).toBe("brand.promo");
  });

  it("returns null when nothing matches", () => {
    expect(findSkillRecord("does.not.exist", "nope", records)).toBeNull();
  });
});

describe("isCreatorVisibleSkill", () => {
  it("requires explicit opt-in for a built-in single-stage Skill and rejects explicit opt-out or effect recipes", () => {
    expect(isCreatorVisibleSkill({
      ...record("workbench.storyboard.planner", "workbench-storyboard-planner"),
      manifest: manifest({ selectableInWorkbench: true }),
    })).toBe(true);
    expect(isCreatorVisibleSkill({
      ...record("workbench-generation", "workbench-generation"),
      manifest: manifest({ selectableInWorkbench: false }),
    })).toBe(false);
    expect(isCreatorVisibleSkill({
      ...record("dev-playbook", "dev-playbook"),
      manifest: manifest({ selectableInWorkbench: false, stages: [{ id: "release", goal: "Release", tools: [] }] }),
    })).toBe(false);
    expect(isCreatorVisibleSkill({
      ...record("effect-camera-01", "effect-camera-01"),
      manifest: manifest({ selectableInWorkbench: true }),
      curation: {
        kind: "effect",
        title: { "zh-CN": "空镜转场", en: "Empty-frame bridge" },
        summary: { "zh-CN": "控制节奏", en: "Control pacing" },
        appliesTo: ["video"],
        group: { "zh-CN": "运镜", en: "Camera" },
        slots: [],
        license: "MIT",
        source: { url: "https://example.com", revision: "abc", author: "a", changes: "c", evidence: ["https://example.com"] },
      },
    })).toBe(false);
  });

  it("keeps user Skills and existing multi-stage playbooks visible, independent of MCP audience", () => {
    expect(isCreatorVisibleSkill({
      ...record("brand.promo", "brand-promo"),
      manifest: manifest({ stages: [{ id: "script", goal: "Write", tools: [] }] }),
    })).toBe(true);
    expect(isCreatorVisibleSkill({
      ...record("user.skill", "user-skill"),
      origin: "user",
      manifest: null,
    })).toBe(true);
    expect(isCreatorVisibleSkill({
      ...record("mcp.only", "mcp-only"),
      manifest: manifest({ audience: "mcp" }),
    })).toBe(false);
  });

  it("governs all four surfaces identically: skill library list, <available_skills>, read path policy, and MCP", async () => {
    const root = await mkdtemp(join(tmpdir(), "nomi-four-surfaces-"));
    const builtinDir = join(root, "builtin");
    const projectDir = join(root, "project");
    await mkdir(join(builtinDir, "dev-internal"), { recursive: true });
    await mkdir(join(builtinDir, "effect-sample"), { recursive: true });
    await mkdir(join(builtinDir, "creator-visible"), { recursive: true });
    await mkdir(projectDir, { recursive: true });

    await writeFile(
      join(builtinDir, "dev-internal", "SKILL.md"),
      [
        "---",
        "name: dev-internal",
        "description: Internal developer workflow",
        "metadata:",
        "  nomi:",
        "    version: 1.0.0",
        "    selectable-in-workbench: false",
        "    audience: mcp",
        "    tools: []",
        "    required-providers: []",
        "---",
        "Run developer checks.",
      ].join("\n"),
    );

    await writeFile(
      join(builtinDir, "effect-sample", "SKILL.md"),
      [
        "---",
        "name: effect-sample",
        "description: Camera effect recipe",
        "license: MIT",
        "disable-model-invocation: true",
        "metadata:",
        "  nomi:",
        "    version: 1.0.0",
        "    selectable-in-workbench: false",
        "    tools: []",
        "    required-providers: [video]",
        "    library:",
        "      kind: effect",
        "      title: { zh-CN: 样例运镜, en: Sample Camera }",
        "      summary: { zh-CN: 样例运镜描述, en: Sample camera summary }",
        "      appliesTo: [video]",
        "      group: { zh-CN: 运镜, en: Camera }",
        "      slots: []",
        "      source:",
        "        url: https://github.com/example/repo",
        "        revision: \"0000000000000000000000000000000000000000\"",
        "        author: example",
        "        changes: sample",
        "        evidence: [https://github.com/example/repo]",
        "---",
        "Slow dolly in across an empty alley.",
      ].join("\n"),
    );

    await writeFile(
      join(builtinDir, "creator-visible", "SKILL.md"),
      [
        "---",
        "name: creator-visible",
        "description: Creator storytelling skill",
        "license: AGPL-3.0-only",
        "metadata:",
        "  nomi:",
        "    version: 1.0.0",
        "    selectable-in-workbench: true",
        "    audience: mcp",
        "    tools: []",
        "    required-providers: []",
        "---",
        "Structure scenes around conflict.",
      ].join("\n"),
    );

    try {
      const { records } = await discoverSkillRecords([{ path: builtinDir, origin: "builtin" }]);
      expect(records.map((r) => r.directoryName).sort()).toEqual(["creator-visible", "dev-internal", "effect-sample"]);

      // Surface 1: Workbench Skill Library list
      expect(projectSkillsForRenderer(records).map((item) => item.directoryName)).toEqual(["creator-visible"]);

      // Surface 2: Agent <available_skills>
      const indexSource = createLaneSkillIndexSource(() => records.filter(isCreatorVisibleSkill));
      const index = await indexSource.refresh();
      expect(index.entries.map((entry) => entry.name)).toEqual(["creator-visible"]);
      expect(index.promptSection).toContain("<name>creator-visible</name>");
      expect(index.promptSection).not.toContain("dev-internal");
      expect(index.promptSection).not.toContain("effect-sample");

      // Surface 3: Agent pi `read` trusted Skill roots
      const paths = await createLaneCodingPaths(projectDir, () => indexSource.current().trustedSkillRoots);
      await expect(paths.readSkill(join(builtinDir, "creator-visible", "SKILL.md"))).resolves.toContain("creator-visible");
      await expect(paths.readSkill(join(builtinDir, "dev-internal", "SKILL.md"))).rejects.toThrow(/outside this project/);
      await expect(paths.readSkill(join(builtinDir, "effect-sample", "SKILL.md"))).rejects.toThrow(/outside this project/);

      // Surface 4: MCP resources & prompts (both local-authenticated and public)
      expect(listSkillSummariesForMcp("local-authenticated", records).map((item) => item.directoryName)).toEqual(["creator-visible"]);
      expect(listSkillSummariesForMcp("public", records).map((item) => item.directoryName)).toEqual(["creator-visible"]);
      expect(readSkillContentForMcp("creator-visible", "local-authenticated", records)?.body).toContain("Structure scenes around conflict.");
      expect(readSkillContentForMcp("dev-internal", "local-authenticated", records)).toBeNull();
      expect(readSkillContentForMcp("effect-sample", "local-authenticated", records)).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps search-only Skills creator-visible across library, MCP, and read roots while omitting them from <available_skills>", async () => {
    const root = await mkdtemp(join(tmpdir(), "nomi-search-only-tier-"));
    const builtinDir = join(root, "builtin");
    const projectDir = join(root, "project");
    await mkdir(join(builtinDir, "tier1-guide"), { recursive: true });
    await mkdir(projectDir, { recursive: true });

    await writeFile(
      join(builtinDir, "tier1-guide", "SKILL.md"),
      [
        "---",
        "name: tier1-guide",
        "description: On-demand model guide",
        "license: MIT",
        "metadata:",
        "  nomi:",
        "    version: 1.0.0",
        "    selectable-in-workbench: true",
        "    audience: mcp",
        "    tools: []",
        "    required-providers: [video]",
        "    library:",
        "      kind: skill",
        "      indexTier: search-only",
        "      title: { zh-CN: 按需模型指南, en: On-Demand Model Guide }",
        "      summary: { zh-CN: 仅通过检索按需发现。, en: Discovered on demand via search. }",
        "      appliesTo: [video]",
        "      group: { zh-CN: 模型指南, en: Model Guides }",
        "      slots: []",
        "      source:",
        "        url: https://github.com/example/repo",
        "        revision: \"0000000000000000000000000000000000000000\"",
        "        author: example",
        "        changes: sample",
        "        evidence: [https://github.com/example/repo]",
        "---",
        "Follow on-demand model prompt structure.",
      ].join("\n"),
    );

    try {
      const { records } = await discoverSkillRecords([{ path: builtinDir, origin: "builtin" }]);
      expect(records).toHaveLength(1);
      expect(records[0].manifestError).toBeUndefined();
      expect(records[0].curation?.indexTier).toBe("search-only");
      expect(isCreatorVisibleSkill(records[0])).toBe(true);

      // Surface 1: Workbench Skill Library keeps it visible
      expect(projectSkillsForRenderer(records).map((item) => item.directoryName)).toEqual(["tier1-guide"]);

      // Surface 2: Agent <available_skills> omits search-only entries
      const indexSource = createLaneSkillIndexSource(() => records.filter(isCreatorVisibleSkill));
      const index = await indexSource.refresh();
      expect(index.entries.map((entry) => entry.name)).toEqual(["tier1-guide"]);
      expect(index.promptSection).toBe("");
      expect(index.trustedSkillRoots).toEqual([join(builtinDir, "tier1-guide")]);

      // Surface 3: Agent pi `read` trusted roots still allow reading it on demand
      const paths = await createLaneCodingPaths(projectDir, () => indexSource.current().trustedSkillRoots);
      await expect(paths.readSkill(join(builtinDir, "tier1-guide", "SKILL.md"))).resolves.toContain("tier1-guide");

      // Surface 4: MCP keeps it visible on both local-authenticated and public (audience: mcp)
      expect(listSkillSummariesForMcp("local-authenticated", records).map((item) => item.directoryName)).toEqual(["tier1-guide"]);
      expect(listSkillSummariesForMcp("public", records).map((item) => item.directoryName)).toEqual(["tier1-guide"]);
      expect(readSkillContentForMcp("tier1-guide", "local-authenticated", records)?.body).toContain("on-demand model prompt structure");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("governs Surface 5 (resolveRequestedSkill + prepareLaneSkillContext): all 17 retired keys and effect-* fail with agent_skill_unavailable on retry/send while creator skills resolve", async () => {
    const retiredKeys = [
      // 7 deleted duplicate curated-* packages
      "curated-cross-view",
      "curated-expression-reference",
      "curated-expression-sheet",
      "curated-film-storyboard",
      "curated-multi-view",
      "curated-outpaint",
      "curated-restore-image",
      // 8 advertising recipes converted to kind=effect
      "curated-candle-mood",
      "curated-coffee-pour",
      "curated-eyewear-light",
      "curated-product-before-after",
      "curated-product-condensation",
      "curated-product-exploded-view",
      "curated-product-turntable",
      "curated-product-unboxing",
      // 2 developer skills moved to agent-skills/
      "model-integration",
      "release-media-pack",
    ] as const;
    expect(retiredKeys).toHaveLength(17);

    const skillsPort = {
      resolve: (key: string) => resolveRequestedSkill({ chatContext: { skill: { key } } }),
      render: async (skill: SkillRecord) => `<skill name="${skill.name}">${skill.content}</skill>`,
    };

    for (const retiredKey of [...retiredKeys, "effect-fill-outpaint"]) {
      expect(await resolveRequestedSkill({ chatContext: { skill: { key: retiredKey } } }), retiredKey).toBeNull();
      await expect(
        prepareLaneSkillContext(
          {
            approvalPolicy: { mode: "request" },
            skillKey: retiredKey,
            retryFromEntryId: "entry-legacy-1",
            skillSnapshot: { name: retiredKey, contentHash: "f".repeat(64) },
          },
          skillsPort,
        ),
        `${retiredKey} retry must throw agent_skill_unavailable`,
      ).rejects.toThrow("agent_skill_unavailable");
    }

    // Normal creator skills resolve and prepare cleanly
    const creatorRecord = await resolveRequestedSkill({ chatContext: { skill: { key: "brand-promo" } } });
    expect(creatorRecord?.directoryName).toBe("brand-promo");
    const prepared = await prepareLaneSkillContext(
      {
        approvalPolicy: { mode: "request" },
        skillKey: "brand-promo",
        retryFromEntryId: "entry-valid-1",
        skillSnapshot: { name: creatorRecord!.name, contentHash: creatorRecord!.contentHash },
      },
      skillsPort,
    );
    expect(prepared.skillSnapshot).toEqual({
      name: creatorRecord!.name,
      contentHash: creatorRecord!.contentHash,
    });
    expect(prepared.skillPrompt).toContain(`<skill name="${creatorRecord!.name}">`);
  });
});

describe("catalog precedence (S9)", () => {
  // 2026-09-07：这条断言原来住在 `harness/runtime/pi/nomiSkillResources.test.ts`，2026-09-18 发现交给 pi 之后
  // 它测的仍是我们留下的那条投影规则（`laneSkillCatalog.mts` 的「损坏包不许占坑遮蔽」）——pi 的 YAML 解析
  // 只看 frontmatter，会把含 NUL 的正文当合法技能交出来，所以这一条是我们薄薄保留的。内容逐字不变。
  it("does not let an invalid higher-priority package shadow a valid same-directory package", async () => {
    const root = await mkdtemp(join(tmpdir(), "nomi-skill-precedence-"));
    const broken = join(root, "broken");
    const valid = join(root, "valid");
    await mkdir(join(broken, "shared"), { recursive: true });
    await mkdir(join(valid, "shared"), { recursive: true });
    await writeFile(join(broken, "shared", "SKILL.md"), "---\nname: shared\ndescription: Broken\n---\n\0");
    await writeFile(join(valid, "shared", "SKILL.md"), "---\nname: shared\ndescription: Valid\n---\nUse me.");
    try {
      const discovered = await discoverSkillRecords([
        { path: broken, origin: "builtin" },
        { path: valid, origin: "user" },
      ]);
      expect(discovered.records).toHaveLength(1);
      expect(discovered.records[0]).toMatchObject({ origin: "user", description: "Valid" });
      expect(discovered.diagnostics).toEqual([
        expect.objectContaining({ type: "warning", code: "corrupt", path: join(broken, "shared", "SKILL.md") }),
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});


// 文件符号链接在 Windows 上要 SeCreateSymbolicLinkPrivilege（开发者模式 / 管理员）；没有就报 EPERM。
// 约定同 electron/ai/antigravityMedia.test.ts：只在 Windows 的 EPERM 上放过「建链接」这一步，别的错照抛；
// 逃逸那几条断言单列一条用例，建不了链接时明说跳过原因，Linux CI 上照样真测。
async function completeSkillPackage(): Promise<{ root: string; skillDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'nomi-mcp-content-'));
  const skillDir = join(root, 'complete');
  await mkdir(join(skillDir, 'references'), { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: complete\ndescription: Complete package\n---\nRead references/full.md.');
  await writeFile(join(skillDir, 'references/full.md'), 'Full reference body.');
  await writeFile(join(root, 'outside.md'), 'Outside package.');
  return { root, skillDir };
}

const SYMLINK_UNAVAILABLE = 'Windows 没有建文件符号链接的权限（EPERM，未开开发者模式）：符号链接逃逸只在能建链接的机器上真测，Linux CI 照测';

/** 建文件符号链接；只有 Windows 上的 EPERM 返回 false，其余错误照抛。 */
async function trySymlink(target: string, link: string): Promise<boolean> {
  try {
    await symlink(target, link);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM' && process.platform === 'win32') return false;
    throw error;
  }
}

describe('MCP complete skill content', () => {
  it('keeps references discoverable and hash-bound, with visibility and path checks', async () => {
    const { root, skillDir } = await completeSkillPackage();
    try {
      const records = (await discoverSkillRecords([{ path: root, origin: 'user' }])).records;
      expect(records.map((item) => item.directoryName)).toEqual(['complete']);
      const identity = { packageVersion: records[0].packageVersion, contentHash: records[0].contentHash };
      expect(listSkillSummariesForMcp('local-authenticated', records)[0]).toMatchObject({ filePaths: ['SKILL.md', 'references/full.md'] });
      expect(readSkillContentForMcp('complete', 'local-authenticated', records, identity, 'references/full.md')?.body).toBe('Full reference body.');
      expect(listSkillSummariesForMcp('public', records)).toEqual([]);
      expect(readSkillContentForMcp('complete', 'public', records, identity, 'references/full.md')).toBeNull();
      expect(readSkillContentForMcp('complete', 'local-authenticated', records, identity, '../SKILL.md')).toBeNull();
      expect(readSkillContentForMcp('complete', 'local-authenticated', records, identity, 'references/missing.md')).toBeNull();
      await writeFile(join(skillDir, 'references/full.md'), 'Changed reference.');
      expect(readSkillContentForMcp('complete', 'local-authenticated', records, identity, 'references/full.md')).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('never lists or serves a reference that is a symlink escaping the package', async (context) => {
    const { root, skillDir } = await completeSkillPackage();
    try {
      if (!(await trySymlink(join(root, 'outside.md'), join(skillDir, 'references/escape.md')))) context.skip(SYMLINK_UNAVAILABLE);
      const records = (await discoverSkillRecords([{ path: root, origin: 'user' }])).records;
      const identity = { packageVersion: records[0].packageVersion, contentHash: records[0].contentHash };
      expect(listSkillSummariesForMcp('local-authenticated', records)[0]).toMatchObject({ filePaths: ['SKILL.md', 'references/full.md'] });
      expect(readSkillContentForMcp('complete', 'local-authenticated', records, identity, 'references/escape.md')).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

