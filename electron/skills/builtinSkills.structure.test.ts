import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { readSkillCuration } from "../shared/skillCuration";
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

// ── 入仓第三方技能的内容与出处判据（一个函数，真技能与反例夹具走同一条路）──────────────
// 技能正文会原样进 Agent 的上下文，创作者照着做：脚本、外部 API 调用、密钥用法走不通也不安全，入仓前就拦下。
const SECRET_USAGE_PATTERN = /\b[A-Z0-9_]*API_KEY\b|Authorization:\s*Bearer/;
const EXTERNAL_COMMAND_PATTERN = /\b(?:curl|wget|npx)\b|\bpip3?\s+install\b/;

/** 返回文本里的每一处违规（空数组 = 干净）。 */
function findForbiddenSkillContent(text: string): string[] {
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (SECRET_USAGE_PATTERN.test(line)) problems.push(`#${index + 1} 密钥用法: ${line.trim()}`);
    if (EXTERNAL_COMMAND_PATTERN.test(line)) problems.push(`#${index + 1} 外部命令: ${line.trim()}`);
  });
  return problems;
}

/** 技能包里的文本文件：`{ 相对路径: 内容 }`（SKILL.md、references/**、LICENSE.txt；封面等二进制不读）。 */
function readSkillTextFiles(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (relative: string): void => {
    for (const entry of fs.readdirSync(path.join(SKILLS_DIR, dir, relative), { withFileTypes: true })) {
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(next);
      else if (/\.(?:md|txt)$/i.test(entry.name)) files[next] = fs.readFileSync(path.join(SKILLS_DIR, dir, next), "utf8");
    }
  };
  walk("");
  return files;
}

const OWN_REPO_SOURCE_PREFIX = "https://github.com/aqm857886159/Nomi/";

/** 出处不是本仓的技能必须随包带上游许可证原文（署名与再分发条件的凭据）。 */
function findLicenseProblems(sourceUrl: string, files: Record<string, string>): string[] {
  if (sourceUrl.startsWith(OWN_REPO_SOURCE_PREFIX)) return [];
  const license = files["LICENSE.txt"];
  if (!license?.trim()) return ["第三方技能缺 LICENSE.txt（上游许可证原文）"];
  if (!/copyright|creative commons|attribution/i.test(license)) return ["LICENSE.txt 里没有版权 / 署名声明"];
  return [];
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

  // 这几种拍法都是搜到才有的（不进常驻清单），助手平时只看得见 brand-promo：指路断了，点名要的拍法就会被拍成宣传片。
  it("brand-promo hands the other ad structures over to their own packs", () => {
    const curationOf = (dir: string) => {
      const curation = readSkillCuration(parseSkillFrontmatter(fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8")).values);
      if (!curation) throw new Error(`${dir}: no library metadata`);
      return curation;
    };
    const body = fs.readFileSync(path.join(SKILLS_DIR, "brand-promo", "SKILL.md"), "utf8").split("\n---\n")[1];
    for (const target of ["explain-first-ad", "cliffhanger-ad", "content-first-ad"]) {
      expect(dirs).toContain(target);
      expect(curationOf(target).indexTier).toBe("search-only");
      expect(body).toContain(`改读 \`${target}\``);
    }
    const target = "explain-first-ad";
    const { title } = curationOf(target);
    // 这句说明也原样显示在技能库卡片和官网上：给人看的地方写技能的名字，编号留在正文里给助手用。
    const { summary } = curationOf("brand-promo");
    for (const locale of ["zh-CN", "en"] as const) {
      expect(summary[locale]).toContain(title[locale]);
      expect(summary[locale]).not.toContain(target);
    }
  });

  // 正文叫助手去读的另一份文件，助手只会照着念：改名、挪走以后没人报错，那一段做法就悄悄没了。
  it("every skill:// address and references/ file named in a pack points at a real file", () => {
    const broken = dirs.flatMap((dir) => Object.entries(readSkillTextFiles(dir)).flatMap(([file, text]) => [
      ...[...text.matchAll(/skill:\/\/([\w./-]+[\w-])/g)].map((match) => path.join(SKILLS_DIR, match[1])),
      ...(file === "SKILL.md" ? [...text.matchAll(/(?<![\w/.-])references\/[\w./-]+\.md/g)] : []).map((match) => path.join(SKILLS_DIR, dir, match[0])),
    ].filter((target) => !fs.existsSync(target)).map((target) => `${dir}/${file} → ${path.relative(SKILLS_DIR, target)}`)));
    expect(broken).toEqual([]);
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
    expect(generation).toContain("add_clips");
    // 首尾帧接力早就实现了；模型和画幅是整批写一次的参数，不是每镜一格（技能只写做法，参数以工具说明为准）。
    expect(generation).not.toMatch(/当前未实现|每个节点给 `model`|每镜 `aspectRatio`|id 取 `add_shots` 返回/);
    const planner = fs.readFileSync(path.join(SKILLS_DIR, "workbench-storyboard-planner", "SKILL.md"), "utf8");
    expect(planner).not.toMatch(/最多 40|含锚与镜头|时长 = 算出值/);
    expect(creation).toContain("就照那个来，不套三幕");

    // search_media / inspect_media 只报文件数据与有声帧、从不描述看得见听得见什么；技能说它能「看画面」，助手就会以为自己看过了。
    for (const dir of dirs) {
      const text = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
      expect(text, dir).not.toMatch(/`(?:look_at_media|search_media|inspect_media)`\s*(?:来)?(?:看|听|读)(?:画面|台词|内容|声音)/);
    }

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

  it("gives every curated advertising recipe a distinct, non-template English summary", () => {
    const adDirs = dirs.filter((dir) => dir.startsWith("curated-"));
    expect(adDirs).toHaveLength(52);
    const englishSummaries = new Set<string>();
    for (const dir of adDirs) {
      const body = fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
      const curation = readSkillCuration(parseSkillFrontmatter(body).values);
      const enSummary = curation?.summary.en.trim() ?? "";
      expect(enSummary.length, `${dir}: missing summary.en`).toBeGreaterThan(12);
      expect(
        enSummary,
        `${dir}: summary.en must not use generic "Adapt ... to the supplied references" boilerplate`,
      ).not.toMatch(/^Adapt .+ to the supplied references and check continuity\.$/i);
      englishSummaries.add(enSummary);
    }
    expect(englishSummaries.size).toBe(adDirs.length);
  });
  it("keeps secret usage and external commands out of every shipped Skill (SKILL.md and references)", () => {
    const violations: string[] = [];
    let scannedPackages = 0;
    let scannedFiles = 0;
    for (const dir of dirs) {
      const files = readSkillTextFiles(dir);
      scannedPackages += 1;
      for (const [relative, text] of Object.entries(files)) {
        if (relative === "LICENSE.txt") continue;
        scannedFiles += 1;
        for (const problem of findForbiddenSkillContent(text)) violations.push(`skills/${dir}/${relative} ${problem}`);
      }
    }
    expect(scannedPackages, "一个技能包都没扫到——判据空转").toBe(dirs.length);
    expect(scannedFiles).toBeGreaterThanOrEqual(dirs.length);
    expect(violations).toEqual([]);
  });

  it("turns red on a real third-party skill excerpt that reads OPENAI_API_KEY (counter-example)", () => {
    const fixture = fs.readFileSync(path.join(process.cwd(), "tests/fixtures/skills/wuyoscar-gpt-image-key-rule.md"), "utf8");
    const problems = findForbiddenSkillContent(fixture);
    expect(problems.some((problem) => problem.includes("密钥用法"))).toBe(true);
    expect(findForbiddenSkillContent("Authorization: Bearer abc")).not.toEqual([]);
    expect(findForbiddenSkillContent("run `npx foo`\nthen pip install bar\nor wget https://x\nor curl https://x")).toHaveLength(4);
    // 正例：词边界——「steam curls off it」不是 curl 命令
    expect(findForbiddenSkillContent("steam curls off the crema")).toEqual([]);
  });

  it("requires upstream license text for every non-first-party Skill", () => {
    let thirdParty = 0;
    for (const dir of dirs) {
      const curation = readSkillCuration(parseSkillFrontmatter(fs.readFileSync(path.join(SKILLS_DIR, dir, "SKILL.md"), "utf8")).values);
      expect(curation, `${dir}: no library metadata`).toBeDefined();
      if (!curation!.source.url.startsWith(OWN_REPO_SOURCE_PREFIX)) thirdParty += 1;
      expect(findLicenseProblems(curation!.source.url, readSkillTextFiles(dir)), dir).toEqual([]);
      if (curation!.indexTier !== undefined) {
        expect(["resident", "search-only"], `${dir}: invalid indexTier`).toContain(curation!.indexTier);
      }
    }
    expect(thirdParty, "没有一个第三方技能被核——判据空转").toBeGreaterThan(0);
  });

  describe("seedance-2-prompt-guide (bytedance/agentkit-samples, Apache-2.0 + preserved dexhunter camera table)", () => {
    const DIR = "seedance-2-prompt-guide";
    const PINNED = "d90d3a09b17718398dec4dbc58c55bf76a8b7492";
    const frontValues = () => parseSkillFrontmatter(fs.readFileSync(path.join(SKILLS_DIR, DIR, "SKILL.md"), "utf8")).values;

    it("ships body, Apache-2.0 license, NOTICE, 6 Volcano Engine references, preserved dexhunter camera table, and cover", () => {
      const files = readSkillTextFiles(DIR);
      expect(files["LICENSE.txt"]).toContain("Apache License");
      expect(fs.readFileSync(path.join(SKILLS_DIR, DIR, "NOTICE"), "utf8")).toContain("Volcano Engine");
      expect(files["references/dexhunter-LICENSE.txt"]).toContain("Copyright (c) 2026 Dex");
      expect(files["references/dexhunter-camera-table.md"]).toContain("Seedance 2.0");
      expect(files["references/prompt-guide.md"]).toBeDefined();
      expect(files["references/api-doc-rules.md"]).toBeDefined();
      expect(files["references/business-guide-examples.md"]).toBeDefined();
      expect(files["references/engineering-prompt-methodology.md"]).toBeDefined();
      expect(files["references/seedance-2-troubleshooting-guide.md"]).toBeDefined();
      expect(files["references/typical-effect-cases.md"]).toBeDefined();
      expect(files["SKILL.md"]).toContain("references/dexhunter-camera-table.md");
      // 指路行必须声明 Nomi 里以所选模型为准，否则 Agent 会把上游平台限制当成 Nomi 的上限。
      expect(files["SKILL.md"]).toContain("时长、清晰度和参考素材数量以 Nomi 中所选模型的参数为准；下文列出的平台限制仅供参考。");
      expect(files["SKILL.md"]).toContain("follow the parameters of the model selected in Nomi");
      expect(fs.statSync(path.join(SKILLS_DIR, DIR, "assets/cover.webp")).size).toBeGreaterThan(0);
    });

    it("declares Apache-2.0 license, a pinned 40-char upstream commit and provenance the schema accepts", () => {
      const curation = readSkillCuration(frontValues())!;
      expect(curation.license).toBe("Apache-2.0");
      expect(curation.kind).toBe("skill");
      expect(curation.appliesTo).toEqual(["video"]);
      expect(curation.source.revision).toBe(PINNED);
      expect(curation.source.url).toContain(`/blob/${PINNED}/`);
      expect(curation.preview?.provenance).toBe("local-output");
      expect(curation.title["zh-CN"]).not.toBe(curation.title.en);
      expect(curation.summary["zh-CN"]).not.toBe(curation.summary.en);
    });

    it("is visible to creators and found by the Agent catalog", async () => {
      const records = (await discoverSkillRecords([{ path: SKILLS_DIR, origin: "builtin" }])).records;
      const record = records.find((item) => item.directoryName === DIR);
      expect(record, "目录里没有它").toBeDefined();
      expect(isCreatorVisibleSkill(record!)).toBe(true);
    });

    // ★9.7 反例：许可证与固定提交是入仓的凭据，缺了必须红
    it("goes red without its LICENSE.txt, or with a short revision instead of a full SHA", () => {
      const curation = readSkillCuration(frontValues())!;
      const files = readSkillTextFiles(DIR);
      expect(findLicenseProblems(curation.source.url, files)).toEqual([]);
      const { "LICENSE.txt": _removed, ...withoutLicense } = files;
      expect(findLicenseProblems(curation.source.url, withoutLicense)).not.toEqual([]);

      const shortRevision = structuredClone(frontValues()) as { metadata: { nomi: { library: { source: { revision: string } } } } };
      shortRevision.metadata.nomi.library.source.revision = PINNED.slice(0, 12);
      expect(() => readSkillCuration(shortRevision as unknown as Record<string, unknown>)).toThrow();
    });
  });
});
