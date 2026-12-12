import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseSkillFrontmatter } from "./skillFrontmatter";
import { parseSkillManifest, readSkillManifest, type SkillManifest } from "./skillManifestSchema";
import { findSkillRecord, isCreatorVisibleSkill } from "./skillStore";
// 目录来自 pi 的加载器（岛上、async）。
import { discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";

// 内置 skill 回归门：仓库里 skills/<name>/SKILL.md 的 Nomi 扩展块（frontmatter 的
// metadata.nomi）一旦写坏这里就红，防「改坏内置包没人发现」。
// frontmatter 本身的规范合规性（必填字段、name 与目录同名、pi 能不能读）由
// `check:skills-format` 门岗管——一个语义一个 owner。
// 直接读磁盘（vitest cwd = 仓库根），不经 electron app。
const SKILLS_DIR = path.resolve(process.cwd(), "skills");

function builtinSkillDirs(): string[] {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(SKILLS_DIR, e.name, "SKILL.md")))
    .map((e) => e.name)
    .sort();
}

function manifestOf(dir: string): SkillManifest {
  const body = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
  const { manifest, error } = readSkillManifest(parseSkillFrontmatter(body));
  if (!manifest) throw new Error(`${dir}: ${error ?? "no metadata.nomi block"}`);
  return manifest;
}

describe("built-in skill packs", () => {
  const dirs = builtinSkillDirs();
  const withManifest = dirs.filter((dir) =>
    readSkillManifest(parseSkillFrontmatter(fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8"))).manifest !== null);

  it("ships the built-in skill tree in packaged applications", () => {
    const packageJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as {
      build?: { files?: string[] };
    };
    expect(packageJson.build?.files).toContain("skills/**");
  });

  it("finds at least the brand-promo playbook + legacy packs", () => {
    expect(withManifest).toContain("brand-promo");
    expect(withManifest.length).toBeGreaterThanOrEqual(4);
  });

  it("carries no second manifest file — SKILL.md frontmatter is the only one", () => {
    const strays = dirs.filter((dir) => fs.existsSync(path.join(SKILLS_DIR, dir, "skill.json")));
    expect(strays).toEqual([]);
  });

  it.each(dirs)("%s frontmatter parses, and its metadata.nomi validates", (dir) => {
    const body = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
    const front = parseSkillFrontmatter(body);
    expect(front.error ?? "").toBe("");
    const { error } = readSkillManifest(front);
    expect(error ?? "").toBe("");
  });

  it("rejects a metadata.nomi block that pins a vendor archetype", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: [],
      "required-providers": ["video"],
      stages: [{ id: "generate", goal: "生成", tools: [], "model-prefs": [{ kind: "video", archetypeId: "seedance-pro" }] }],
    });
    expect(result.ok).toBe(false);
  });

  it("brand-promo retains script-stage methodology references", () => {
    const stages = manifestOf("brand-promo").stages ?? [];
    expect(stages).toHaveLength(5);
    expect(stages.find((stage) => stage.id === "script")?.skillRefs).toEqual([
      "writer-screenwriter",
      "writer-structure",
      "writer-dialogue",
      "writer-review",
    ]);
  });

  it("marks the storyboard planner as a user-selectable Workbench Skill", () => {
    expect(manifestOf("workbench-storyboard-planner").selectableInWorkbench).toBe(true);
  });

  it("keeps migrated developer skills in agent-skills/ and out of creator-visible skills/", () => {
    for (const devSkill of ["model-integration", "release-media-pack"]) {
      expect(fs.existsSync(path.join(SKILLS_DIR, devSkill, "SKILL.md")), `${devSkill} must not live in skills/`).toBe(false);
      const devFile = path.join(process.cwd(), "agent-skills", devSkill, "SKILL.md");
      expect(fs.existsSync(devFile), `${devSkill} must live in agent-skills/`).toBe(true);
      const raw = fs.readFileSync(devFile, "utf8");
      const { manifest, error } = readSkillManifest(parseSkillFrontmatter(raw));
      expect(error ?? "").toBe("");
      expect(manifest?.selectableInWorkbench).toBe(false);
      expect(isCreatorVisibleSkill({ origin: "builtin", manifest })).toBe(false);
    }
    const releaseBody = fs.readFileSync(path.join(process.cwd(), "agent-skills/release-media-pack/SKILL.md"), "utf8");
    const releaseManifest = readSkillManifest(parseSkillFrontmatter(releaseBody)).manifest!;
    expect(releaseManifest.tools).not.toContain("tikhub_search");
    expect(releaseManifest.tools).not.toContain("ffmpeg");
    expect(releaseBody.split(/\r?\n/).length).toBeLessThanOrEqual(260);
    const top = new Set(releaseManifest.tools);
    for (const stage of releaseManifest.stages ?? []) {
      for (const tool of stage.tools) expect(top.has(tool)).toBe(true);
    }
  });

  it("forbids developer CLI commands or external-host developer packages inside skills/", () => {
    const devCommandPattern = /\b(?:pnpm|npm|yarn|bun)\s+run\b/;
    const violations: string[] = [];
    for (const dir of dirs) {
      const body = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
      const front = parseSkillFrontmatter(body);
      const metadata = (front.values.metadata ?? {}) as Record<string, unknown>;
      if (devCommandPattern.test(body)) {
        violations.push(`${dir}: contains developer CLI run command`);
      }
      if (metadata["nomi-audience"] === "external-host") {
        violations.push(`${dir}: external-host developer package belongs in agent-skills/`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps workbench and playbook skill instructions free of retired protocols and stale tool claims", () => {
    const creation = fs.readFileSync(path.join(SKILLS_DIR, "workbench-creation", "SKILL.md"), "utf8");
    expect(creation).not.toMatch(/replace_selection|insert_at_cursor|append_to_end/);
    expect(creation).not.toMatch(/Midjourney|Stable\s+Diffusion/i);
    expect(creation).toContain("read_script");
    expect(creation).toContain("write_script");

    const generation = fs.readFileSync(path.join(SKILLS_DIR, "workbench-generation", "SKILL.md"), "utf8");
    expect(generation).not.toMatch(/排时间轴：无对应动词|没有对应的动词/);
    expect(generation).toContain("read_timeline");
    expect(generation).toContain("edit_timeline");

    for (const playbook of ["brand-promo", "drama-short"]) {
      const text = fs.readFileSync(path.join(SKILLS_DIR, playbook, "SKILL.md"), "utf8");
      expect(text, playbook).not.toMatch(/排时间轴：无对应动词|没有对应的模型动词/);
      expect(text, playbook).toContain("skill-refs");
      expect(text, playbook).toContain("`read`");
      expect(text, playbook).toContain("writer-screenwriter");
      expect(text, playbook).toContain("director-consistency");
    }
  });

  it("forbids hardcoded prompt or response language directives inside skills/ (owned solely by buildGenerationPromptLanguageRule)", () => {
    const hardcodedLanguagePattern =
      /(?:一律用?(?:简体)?(?:中文|英文)|用(?:简体)?(?:中文|英文)写提示词|(?:输出|写|使用|必须用?)(?:简体)?(?:中文|英文)(?:提示词|叙事|正文|章节|小标签)?|(?:中文|英文)(?:生成)?提示词|(?:中文|英文)叙事(?:正文|段落|式)?|（简体中文用户\s*→\s*中文提示词）|\*\*必须(?:中文|英文)\*\*|用一句(?:中文|英文)说|(?:write|output|all)\s+(?:all\s+|every\s+)?(?:generation\s+)?prompts?\s+(?:must\s+be\s+)?(?:written\s+)?in\s+(?:English|(?:Simplified\s+)?Chinese)|prompts?\s+(?:must\s+be\s+|always\s+)?(?:written\s+)?in\s+(?:English|(?:Simplified\s+)?Chinese))/i;
    const violations: string[] = [];
    for (const dir of dirs) {
      const raw = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
      const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
      body.split(/\r?\n/).forEach((line, idx) => {
        if (hardcodedLanguagePattern.test(line)) {
          violations.push(`skills/${dir}/SKILL.md#${idx + 1}: ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it("every brand-promo stage tool is also declared in the top-level tools whitelist", () => {
    const manifest = manifestOf("brand-promo");
    const top = new Set(manifest.tools);
    for (const stage of manifest.stages ?? []) {
      for (const tool of stage.tools) expect(top.has(tool)).toBe(true);
    }
  });

  // 2026-09-07：`name` 从点号分段（`workbench.generation.canvas-planner`）改成目录名，
  // 而查找归一只把 `.` 换成 `-`——所以归一后仍对不上目录名的那几个 skillKey 会**静默**
  // 失效：拿不到 manifest 就等于「不收窄能力、也不显示阶段」，CI 一片绿。这条断言把
  // 「代码里写死的 skillKey 必须指得到一个真实技能」变成机器判据（R28）。
  it("every hardcoded launcher skillKey still resolves to a real skill record", async () => {
    const records = (await discoverSkillRecords([{ path: SKILLS_DIR, origin: "builtin" }])).records;
    const launcherKeys = [
      "workbench-generation",
      "workbench-storyboard-planner",
      "workbench-fixation-planner",
      "skill-author",
      "brand-promo",
    ];
    for (const key of launcherKeys) {
      expect(findSkillRecord(key, key, records)?.directoryName, key).toBe(key);
    }
  });

  it("still resolves the pre-convergence dotted keys that live in persisted data", async () => {
    const records = (await discoverSkillRecords([{ path: SKILLS_DIR, origin: "builtin" }])).records;
    for (const [legacyKey, directoryName] of [
      ["workbench.storyboard.planner", "workbench-storyboard-planner"],
      ["workbench.fixation.planner", "workbench-fixation-planner"],
      ["brand.promo", "brand-promo"],
      ["drama.short", "drama-short"],
    ] as const) {
      expect(findSkillRecord(legacyKey, legacyKey, records)?.directoryName, legacyKey).toBe(directoryName);
    }
  });
  // 跨技能引用：`stages[].skill-refs`（解析后是 `skillRefs`）点名的是**另一个技能的目录名**。
  // 此前只有 release-media-pack 那条用例顺带验了它自己那几条；其余技能的引用没有任何东西核。
  // 这条不变量没有主人时的后果很安静：引用一个不存在的技能，加载时只是少拿到一份手艺参考，
  // 既不抛也不警告——和 2026-09-18 挖出的那一整类「指向必须存在的东西却没人核」同形。
  it("every stage skill-ref across all skill packs resolves to a real skill directory", () => {
    let checked = 0;
    for (const dir of dirs) {
      for (const stage of manifestOf(dir).stages ?? []) {
        for (const skillRef of stage.skillRefs ?? []) {
          checked += 1;
          expect(
            fs.existsSync(path.join(SKILLS_DIR, skillRef, "SKILL.md")),
            `${dir} 阶段「${stage.id}」的 skill-refs 指向不存在的技能「${skillRef}」`,
          ).toBe(true);
        }
      }
    }
    // 断言不许是空的：键名写错（`skillRefs` vs `skill-refs`）会让上面整个循环一次都不进，
    // 而那种失效看起来和真绿一模一样。2026-09-18 已经因此造出过两个空转的判据。
    expect(checked, "一条 skill-ref 都没扫到——多半是键名对不上，不是真的没有引用").toBeGreaterThan(0);
  });

  it("maps all 34 retired marketing /skills/* and /en/skills/* routes to existing 301 targets, removes orphan HTML pages, and excludes them from sitemap.xml", () => {
    const marketingDir = path.resolve(process.cwd(), "marketing");
    const redirectsRaw = fs.readFileSync(path.join(marketingDir, "_redirects"), "utf8");
    const sitemapRaw = fs.readFileSync(path.join(marketingDir, "sitemap.xml"), "utf8");

    const rules = new Map<string, { to: string; status: string }>();
    for (const rawLine of redirectsRaw.split(/\r?\n/)) {
      const cleaned = rawLine.replace(/#.*$/, "").trim();
      if (!cleaned) continue;
      const [from, to, status = "301"] = cleaned.split(/\s+/);
      if (from && to) rules.set(from, { to, status });
    }

    const resolveStaticHtml = (routePath: string): string | null => {
      const trimmed = routePath.replace(/^\/+/, "");
      const candidates =
        routePath === "/" || routePath.endsWith("/")
          ? [`${trimmed}index.html`]
          : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`];
      for (const candidate of candidates) {
        const full = path.join(marketingDir, candidate);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      }
      return null;
    };

    const expectedMapping: Readonly<Record<string, string>> = {
      "curated-cross-view": "/prompts/composition",
      "curated-expression-reference": "/prompts/character",
      "curated-expression-sheet": "/prompts/character",
      "curated-film-storyboard": "/prompts/storyboard",
      "curated-multi-view": "/prompts/character",
      "curated-outpaint": "/prompts/editing",
      "curated-restore-image": "/prompts/editing",
      "curated-candle-mood": "/prompts/advertising",
      "curated-coffee-pour": "/prompts/advertising",
      "curated-eyewear-light": "/prompts/advertising",
      "curated-product-before-after": "/prompts/advertising",
      "curated-product-condensation": "/prompts/advertising",
      "curated-product-exploded-view": "/prompts/advertising",
      "curated-product-turntable": "/prompts/advertising",
      "curated-product-unboxing": "/prompts/advertising",
      "model-integration": "/skills",
      "release-media-pack": "/skills",
    };

    const entries = Object.entries(expectedMapping);
    expect(entries).toHaveLength(17);

    for (const [slug, zhTarget] of entries) {
      const enTarget = `/en${zhTarget}`;
      for (const [from, expectedTo] of [
        [`/skills/${slug}`, zhTarget],
        [`/en/skills/${slug}`, enTarget],
      ] as const) {
        const rule = rules.get(from);
        expect(rule, `missing 301 rule for ${from}`).toEqual({ to: expectedTo, status: "301" });
        expect(resolveStaticHtml(from), `orphan static file still exists for ${from}`).toBeNull();
        expect(resolveStaticHtml(expectedTo), `301 target page missing for ${from} -> ${expectedTo}`).not.toBeNull();
        expect(sitemapRaw.includes(`${from}<`), `sitemap.xml must not list retired route ${from}`).toBe(false);
      }
    }
  });
});
