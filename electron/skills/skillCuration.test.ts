import { resolveSkillPreview } from "./skillPreview";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { parseSkillFrontmatter, readSkillFrontmatterIdentity } from "./skillFrontmatter";
import { readSkillCuration, resolveSkillIndexTier } from "../shared/skillCuration";
import { discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { isCreatorVisibleSkill, type SkillRecord } from "./skillStore";
import { buildSkillPackage, validateSkillPackage, readSkillDirFiles, exportSkillPackageByName } from "./skillPackage";
import { getCuratedPrompts } from "../promptLibrary/curatedPrompts";
import { repoSkillTruth } from "../../tests/fixtures/skills/repoSkillTruth";

const root = path.resolve(__dirname, "../..");
const read = (relative: string): string => fs.readFileSync(path.join(root, relative), "utf8");
function rewrite(source: string, mutate: (front: Record<string, unknown>) => void): string {
  const front = parseSkillFrontmatter(source).values;
  mutate(front);
  return `---\n${yaml.dump(front)}---\n${source.replace(/^---\n[\s\S]*?\n---\n/, "")}`;
}
// 仓内全部内置技能经 pi 的加载器读一次（目录 owner 在岛上）；同一份记录喂本文件的每条断言。
const builtin = async (): Promise<SkillRecord[]> => (await discoverSkillRecords([{ path: path.join(root, "skills"), origin: "builtin" }])).records;

describe("curated Skill and effect intake", () => {
  it("resolves a real media file for every bundled Skill, including legacy knowledge packs", async () => {
    const records = await builtin()
    expect(records).toHaveLength(repoSkillTruth().packages)
    for (const record of records) {
      expect(record.manifestError, record.directoryName).toBeUndefined()
      expect(record.curation?.preview, record.directoryName).toBeDefined()
      expect(fs.statSync(path.join(path.dirname(record.filePath), record.curation!.preview!.path)).size).toBeGreaterThan(0)
    }
  })

  it("explicitly exposes all curated creator Skills through the unified visibility predicate", async () => {
    const records = await builtin()
    const library = records.filter(record => record.curation?.kind === 'skill')
    expect(library).toHaveLength(repoSkillTruth().skills)
    expect(library.filter(isCreatorVisibleSkill).map(record => record.name).sort()).toEqual(library.map(record => record.name).sort())
    expect(records.filter(isCreatorVisibleSkill)).toHaveLength(repoSkillTruth().skills)
  })

  it("gives every curated creator Skill a human-only title and creatorSummary free of routing or methodology jargon", async () => {
    const records = await builtin()
    const skills = records.filter(record => record.curation?.kind === 'skill')
    const bannedSummary = /你是\s*Nomi\s*的|add_anchors|add_shots|只返回\s*JSON|纯\s*Markdown|说「|定妆|\bcarrier:\s*visual\b|\banchorIds\b|工业化套件|全资产大师|四区微表情|好莱坞剧作法|灰模预演|白模预演|3D-BOX|\bFACS\b|\bprevis\b|方法论/i
    const bannedTitle = /工业化套件|全资产大师|四区微表情|灰模预演|白模预演|3D-BOX|\bFACS\b|\bprevis\b/i
    expect(skills.length).toBeGreaterThan(0)
    for (const record of skills) {
      const title = record.curation?.title
      expect(title?.["zh-CN"], `${record.directoryName}: title.zh-CN`).not.toMatch(bannedTitle)
      expect(title?.en, `${record.directoryName}: title.en`).not.toMatch(bannedTitle)
      const cs = record.curation?.creatorSummary
      expect(cs, `${record.directoryName}: missing curation.creatorSummary`).toBeDefined()
      expect(cs?.["zh-CN"], `${record.directoryName}: creatorSummary.zh-CN`).not.toMatch(bannedSummary)
      expect(cs?.en, `${record.directoryName}: creatorSummary.en`).not.toMatch(bannedSummary)
    }
  })

  it("accepts the repository's declared AGPL license without relabeling first-party cover metadata", () => {
    const front = parseSkillFrontmatter(read('skills/director-consistency/SKILL.md')).values
    front.license = JSON.parse(read('package.json')).license
    expect(readSkillCuration(front)?.license).toBe('AGPL-3.0-only')
  })

  it("parses optional curation indexTier, defaults curated skills to search-only and user skills to resident, and rejects unknown tiers", () => {
    const base = parseSkillFrontmatter(read("skills/director-action/SKILL.md")).values;
    expect(readSkillCuration(base)?.indexTier).toBeUndefined();
    expect(resolveSkillIndexTier({ curation: readSkillCuration(base) })).toBe("search-only");
    expect(resolveSkillIndexTier({ curation: undefined })).toBe("resident");

    for (const tier of ["resident", "search-only"] as const) {
      const withTier = structuredClone(base) as { metadata: { nomi: { library: { indexTier?: string } } } };
      withTier.metadata.nomi.library.indexTier = tier;
      const parsed = readSkillCuration(withTier as unknown as Record<string, unknown>);
      expect(parsed?.indexTier).toBe(tier);
      expect(resolveSkillIndexTier({ curation: parsed })).toBe(tier);
    }

    const invalid = structuredClone(base) as { metadata: { nomi: { library: { indexTier?: string } } } };
    invalid.metadata.nomi.library.indexTier = "hidden";
    expect(() => readSkillCuration(invalid as unknown as Record<string, unknown>)).toThrow();

    const invalidMarkdown = rewrite(read("skills/director-action/SKILL.md"), (front) => {
      const metadata = front.metadata as { nomi: { library: { indexTier?: string } } };
      metadata.nomi.library.indexTier = "hidden";
    });
    expect(parseSkillFrontmatter(invalidMarkdown).error).toBeDefined();
  })

  it.each(["tests/fixtures/standard-formats/agent-skill/SKILL.md", "tests/fixtures/standard-formats/agent-skill/anthropic-algorithmic-art.md"])("reads unmodified official sample %s", (file) => {
    const source = read(file);
    expect(readSkillFrontmatterIdentity(source).error).toBeUndefined();
    expect(validateSkillPackage(buildSkillPackage("official", { "SKILL.md": source }, 0)).ok).toBe(true);
  });

  for (const dir of ["director-consistency", "effect-character-three-view"]) {
    const source = read(`skills/${dir}/SKILL.md`);
    it(`${dir}: rejects missing redistribution license through the real importer`, () => {
      const broken = rewrite(source, (front) => { delete front.license; });
      expect(validateSkillPackage(buildSkillPackage(dir, { "SKILL.md": broken }, 0)).ok).toBe(false);
    });
    it(`${dir}: rejects unsupported node applicability`, () => {
      const broken = rewrite(source, (front) => {
        const metadata = front.metadata as { nomi: { library: { appliesTo: string[] } } };
        metadata.nomi.library.appliesTo = ["audio"];
      });
      expect(validateSkillPackage(buildSkillPackage(dir, { "SKILL.md": broken }, 0)).ok).toBe(false);
    });
    it(`${dir}: rejects a preview escaping its own package`, () => {
      const broken = rewrite(source, (front) => {
        const metadata = front.metadata as { nomi: { library: { preview: unknown } } };
        metadata.nomi.library.preview = { path: "assets/../../private.png", type: "image", provenance: "illustration" };
      });
      expect(validateSkillPackage(buildSkillPackage(dir, { "SKILL.md": broken }, 0)).ok).toBe(false);
    });
  }

  it("discovers every creator Skill and projects every effect from the same packages", async () => {
    const records = await builtin();
    expect(records.filter((record) => record.curation?.kind === "skill")).toHaveLength(repoSkillTruth().skills);
    const prompts = getCuratedPrompts(records);
    expect(prompts).toHaveLength(repoSkillTruth().effects);
    expect(new Set(prompts.map((prompt) => prompt.id)).size).toBe(repoSkillTruth().effects);
    for (const record of records.filter((record) => record.curation)) {
      expect(record.manifestError, record.directoryName).toBeUndefined();
      const item = readSkillCuration(parseSkillFrontmatter(record.body).values)!;
      for (const slot of item.slots) expect(record.body).toContain(slot.token);
      if (item.preview) expect(fs.existsSync(path.join(path.dirname(record.filePath), item.preview.path))).toBe(true);
    }
    // S27：库拿到的是方法正文的投影（pi 已去 frontmatter 的 `content`），不是第二份正文文件，也不带清单。
    for (const prompt of prompts) expect(prompt.prompt.startsWith("---"), prompt.id).toBe(false);
    const record = records.find((item) => item.directoryName === "effect-character-three-view")!;
    const changed = { ...record, content: record.content.replace("纯白背景", "中性背景") };
    expect(getCuratedPrompts([changed])[0].prompt).toContain("中性背景");
    expect(getCuratedPrompts([{ ...changed, origin: "user" }])).toEqual([]);
  });
});

it("rejects a declared binary preview omitted by the text transport", () => {
  const dir = "director-consistency";
  const files = readSkillDirFiles(path.join(root, "skills", dir));
  const preview = readSkillCuration(parseSkillFrontmatter(files["SKILL.md"]).values)!.preview!;
  expect(files[preview.path]).toBeUndefined();
  expect(validateSkillPackage(buildSkillPackage(dir, files, 0)).ok).toBe(false);
});
it("projects a preview address independent of dev or packaged renderer location", async () => {
  const records = await builtin();
  const record = records.find((item) => item.directoryName === "curated-candle-mood")!;
  const address = getCuratedPrompts([record])[0].mediaUrl;
  for (const renderer of ["http://localhost:5198/", "file:///Applications/Nomi.app/Contents/Resources/app.asar/dist/index.html"]) {
    expect(new URL(address, renderer).href).toBe("nomi-local://skill-preview/curated-candle-mood");
  }
});

it("never exports a text envelope with dangling media declarations", async () => {
  // 导出按句柄在**同一份目录**里找包（不再自己走一遍根）：媒体声明进不了文本信封，就整包不导。
  const records = await builtin();
  expect(exportSkillPackageByName("director-consistency", 0, records)).toBeNull();
  expect(exportSkillPackageByName("effect-character-three-view", 0, records)).toBeNull();
  expect(exportSkillPackageByName("not-installed", 0, records)).toBeNull();
});
// 文件符号链接在 Windows 上要 SeCreateSymbolicLinkPrivilege（开发者模式 / 管理员），没有就报 EPERM。约定同
// electron/ai/antigravityMedia.test.ts：只在 Windows 的 EPERM 上放过「建链接」这一步、明说跳过原因，Linux CI 上照样真测。
const SYMLINK_UNAVAILABLE = "Windows 没有建文件符号链接的权限（EPERM，未开开发者模式）：符号链接逃逸只在能建链接的机器上真测，Linux CI 照测";

async function packagedPreviewFixture() {
  const records = await builtin();
  const record = records.find((item) => item.directoryName === "curated-candle-mood")!;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "curated-preview-"));
  const dir = path.join(temp, "app.asar", "skills", record.directoryName);
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  const outside = path.join(temp, "secret.jpg");
  fs.writeFileSync(outside, "not allowed");
  const media = path.join(dir, record.curation!.preview!.path);
  return { record, temp, outside, media, fixture: { ...record, filePath: path.join(dir, "SKILL.md") } };
}

it("refuses user media and resolves declared output inside packaged directory layouts", async () => {
  const { record, temp, media, fixture } = await packagedPreviewFixture();
  try {
    expect(resolveSkillPreview([record.directoryName], [{ ...record, origin: "user" }])).toBeNull();
    fs.writeFileSync(media, "declared output");
    expect(resolveSkillPreview([record.directoryName], [fixture])?.filePath).toBe(fs.realpathSync(media));
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

it("refuses a preview that is a symlink outside the skill, including packaged directory layouts", async (context) => {
  const { record, temp, outside, media, fixture } = await packagedPreviewFixture();
  try {
    try {
      fs.symlinkSync(outside, media);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM" && process.platform === "win32") context.skip(SYMLINK_UNAVAILABLE);
      throw error;
    }
    expect(resolveSkillPreview([record.directoryName], [fixture])).toBeNull();
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
