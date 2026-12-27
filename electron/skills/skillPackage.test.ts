import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { discoverSkillRecords } from "../agentLane/laneSkillCatalog.mjs";
import { getDesktopLocale, setDesktopLocale } from "../desktopLocale";
import { desktopT } from "../desktopStrings";
import { canCreateSymlink } from "../testSupport/canCreateSymlink";
import {
  SKILL_PACKAGE_VERSION,
  buildSkillPackage,
  deleteUserSkill,
  exportSkillPackageByName,
  importSkillPackageToUserDir,
  isExecutableSkillPath,
  skillPackageCarriesExecutables,
  normalizeSkillImportInput,
  isSafeSkillFilePath,
  readSkillDirFiles,
  readSkillPackageFiles,
  resolveImportDirName,
  validateSkillPackage,
  writeSkillImport,
} from "./skillPackage";
import { isCreatorVisibleSkill } from "./skillStore";

const tmpDirs: string[] = [];
function mkTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-skillpkg-"));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop() as string, { recursive: true, force: true });
});

/** 一个技能包就是一个 SKILL.md：frontmatter 是唯一清单，正文是方法论。 */
const validSkillMarkdown = [
  "---",
  "name: brand-promo",
  "description: 做品牌宣传片",
  "metadata:",
  "  nomi:",
  '    version: "1.0.0"',
  "    tools: [propose_storyboard_plan]",
  "    required-providers: [text, image, video]",
  "---",
  "",
  "# 正文",
].join("\n");

describe("isSafeSkillFilePath", () => {
  it("accepts root files and standard knowledge subdirs", () => {
    expect(isSafeSkillFilePath("SKILL.md")).toBe(true);
    // `.json` 仍是合法的知识层扩展名（references/lookup.json）；它只是不再是清单。
    expect(isSafeSkillFilePath("references/lookup.json")).toBe(true);
    expect(isSafeSkillFilePath("REFERENCE.txt")).toBe(true);
    // 2026-08-27：这三条以前是 false（禁一切子目录），正是「别人的技能进不来」的根因
    expect(isSafeSkillFilePath("references/shot-list.md")).toBe(true);
    expect(isSafeSkillFilePath("assets/template.txt")).toBe(true);
    expect(isSafeSkillFilePath("references\\win\\style.yaml")).toBe(true);
  });
  it("rejects traversal / absolute / drive letters / null bytes", () => {
    expect(isSafeSkillFilePath("../evil.md")).toBe(false);
    expect(isSafeSkillFilePath("references/../../evil.md")).toBe(false);
    expect(isSafeSkillFilePath("/etc/passwd.md")).toBe(false);
    expect(isSafeSkillFilePath("C:/windows/x.md")).toBe(false);
    expect(isSafeSkillFilePath("a\0b.md")).toBe(false);
    expect(isSafeSkillFilePath("")).toBe(false);
    expect(isSafeSkillFilePath("..")).toBe(false);
  });
  it("rejects non-text extensions and over-deep paths", () => {
    expect(isSafeSkillFilePath("run.sh")).toBe(false);
    expect(isSafeSkillFilePath("payload.exe")).toBe(false);
    expect(isSafeSkillFilePath("logo.png")).toBe(false);
    expect(isSafeSkillFilePath("a/b/c/d/e.md")).toBe(false);
  });
  it("treats executable dirs as a distinct case (so the UI can explain why)", () => {
    expect(isExecutableSkillPath("scripts/build.md")).toBe(true);
    expect(isExecutableSkillPath("bin/x.txt")).toBe(true);
    expect(isExecutableSkillPath("references/x.md")).toBe(false);
    // 可执行区即使扩展名合法也不收
    expect(isSafeSkillFilePath("scripts/notes.md")).toBe(false);
  });
});

describe("validateSkillPackage", () => {
  const pkg = (files: Record<string, string>) =>
    buildSkillPackage("brand-promo", files, 1700000000000);

  it("takes the skill name from the frontmatter", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": validSkillMarkdown }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.skillName).toBe("brand-promo");
  });

  it("accepts a pure knowledge pack with no Nomi extension block", () => {
    const result = validateSkillPackage(
      pkg({ "SKILL.md": "---\nname: notes\ndescription: 只有方法论\n---\n\n# body only" }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.skillName).toBe("notes");
  });

  it("falls back to the directory name when the frontmatter names nothing", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": "# body only" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.skillName).toBe("brand-promo");
  });

  it("rejects an incompatible version", () => {
    const result = validateSkillPackage({ version: "nope", dirName: "x", files: { "SKILL.md": "b" } });
    expect(result.ok).toBe(false);
  });

  it("rejects a package missing SKILL.md", () => {
    const result = validateSkillPackage(pkg({ "references/notes.md": "x" }));
    expect(result.ok).toBe(false);
  });

  it("rejects an unsafe filename in the package", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": "b", "../escape.md": "x" }));
    expect(result.ok).toBe(false);
  });

  it("accepts knowledge subdirs (references/ assets/)", () => {
    const result = validateSkillPackage(
      pkg({ "SKILL.md": "b", "references/shots.md": "list", "assets/tpl.txt": "t" }),
    );
    expect(result.ok).toBe(true);
  });

  // 2026-09-07（阶段 5c）：v1 拒收 `scripts/` 的理由是「进来就要配安全扫描 + 沙箱」。
  // 两样都有了（`laneCodingSandbox.mts` + `codingCommandPolicy.ts`），所以限制同 commit 删掉。
  it("accepts scripts/ now that the sandbox and the approval tiers exist", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": "b", "scripts/selftest.mjs": "console.log(1)" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(skillPackageCarriesExecutables(result.pkg)).toBe(true);
  });

  it("still refuses binaries in scripts/ — a file nobody can review is not a file to approve", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": "b", "scripts/tool.bin": "\u0001\u0002" }));
    expect(result.ok).toBe(false);
  });

  it("a knowledge-only package is not flagged as carrying executables", () => {
    const result = validateSkillPackage(pkg({ "SKILL.md": "b", "references/x.md": "y" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(skillPackageCarriesExecutables(result.pkg)).toBe(false);
  });

  it("rejects a SKILL.md whose frontmatter a real YAML parser cannot read", () => {
    // 未加引号的值里带 ": " —— 我们自己的正则以前读得下去，pi / Claude Code / Codex 直接
    // 丢掉整个技能。收下它等于把一个「在别的宿主里不存在」的技能落进用户目录。
    const broken = "---\nname: bad\ndescription: 为 anchor（`carrier: visual`）写提示词\n---\n\n# body";
    const result = validateSkillPackage(pkg({ "SKILL.md": broken }));
    expect(result.ok).toBe(false);
  });
});

describe("resolveImportDirName", () => {
  it("kebab-cases and avoids collisions with suffixes", () => {
    expect(resolveImportDirName("Brand Promo", new Set())).toBe("brand-promo");
    expect(resolveImportDirName("brand-promo", new Set(["brand-promo"]))).toBe("brand-promo-2");
    expect(resolveImportDirName("brand-promo", new Set(["brand-promo", "brand-promo-2"]))).toBe(
      "brand-promo-3",
    );
  });
});

describe("FS round-trip (export dir → package → import dir)", () => {
  it("reads a skill dir, packages, validates, and writes to a user root with collision avoidance", () => {
    const srcRoot = mkTmp();
    const srcDir = path.join(srcRoot, "brand-promo");
    fs.mkdirSync(srcDir);
    fs.writeFileSync(path.join(srcDir, "SKILL.md"), `${validSkillMarkdown}\n\n# brand promo body`);
    fs.writeFileSync(path.join(srcDir, "references/../notes.md"), "shot notes");
    fs.writeFileSync(path.join(srcDir, "ignore.bin"), "not shareable"); // 非白名单，应被忽略

    const files = readSkillDirFiles(srcDir);
    expect(Object.keys(files).sort()).toEqual(["SKILL.md", "notes.md"]);

    const built = buildSkillPackage("brand-promo", files, 1700000000000);
    const validated = validateSkillPackage(built);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const userRoot = mkTmp();
    const first = writeSkillImport(userRoot, validated.pkg);
    expect(first.dirName).toBe("brand-promo");
    expect(fs.readFileSync(path.join(first.dir, "SKILL.md"), "utf8")).toContain("brand promo body");

    // 再导入同一个包 → 冲突避让，不覆盖
    const second = writeSkillImport(userRoot, validated.pkg);
    expect(second.dirName).toBe("brand-promo-2");
    expect(fs.existsSync(path.join(userRoot, "brand-promo"))).toBe(true);
    expect(fs.existsSync(path.join(userRoot, "brand-promo-2"))).toBe(true);
  });

  it("uses the package version constant", () => {
    const built = buildSkillPackage("x", { "SKILL.md": "b" }, 0);
    expect(built.version).toBe(SKILL_PACKAGE_VERSION);
  });

  // 2026-08-27：子目录闭环。此前 readSkillDirFiles 只读顶层、writeSkillImport 只写平铺，
  // 带 references/ 的技能导出一圈就被削平——生态里的技能大多带 references。
  it("round-trips subdirectories (references/ assets/) without flattening", () => {
    const srcDir = path.join(mkTmp(), "with-refs");
    fs.mkdirSync(path.join(srcDir, "references"), { recursive: true });
    fs.mkdirSync(path.join(srcDir, "assets"), { recursive: true });
    fs.mkdirSync(path.join(srcDir, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(srcDir, "SKILL.md"), "# body");
    fs.writeFileSync(path.join(srcDir, "references", "shots.md"), "shot list");
    fs.writeFileSync(path.join(srcDir, "assets", "tpl.txt"), "template");
    fs.writeFileSync(path.join(srcDir, "scripts", "build.md"), "should not travel"); // 可执行区不导出

    const files = readSkillDirFiles(srcDir);
    expect(Object.keys(files).sort()).toEqual(["SKILL.md", "assets/tpl.txt", "references/shots.md"]);

    const validated = validateSkillPackage(buildSkillPackage("with-refs", files, 0));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const userRoot = mkTmp();
    const { dir } = writeSkillImport(userRoot, validated.pkg);
    expect(fs.readFileSync(path.join(dir, "references", "shots.md"), "utf8")).toBe("shot list");
    expect(fs.existsSync(path.join(dir, "scripts"))).toBe(false);
  });

  it("never writes outside the skill dir even if a crafted path slips through", () => {
    const userRoot = mkTmp();
    // 直接构造一个绕过 validate 的包（writeSkillImport 是最后一道，必须自己也拦住）
    const evil = buildSkillPackage("evil", { "SKILL.md": "b", "../../escaped.md": "pwn" }, 0);
    const { dir } = writeSkillImport(userRoot, evil);
    expect(fs.existsSync(path.join(dir, "SKILL.md"))).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(path.dirname(userRoot)), "escaped.md"))).toBe(false);
  });
});

describe.each(["zh-CN", "en"] as const)("skill package symlink containment (%s)", (locale) => {
  beforeEach(() => {
    const previous = getDesktopLocale();
    setDesktopLocale(locale);
    return () => setDesktopLocale(previous);
  });

  const outsideError = (target: string) => new Error(desktopT("skillPackage.pathOutsideDirectory", { path: target }, locale));
  const importTarget = (root: string) => path.join(fs.realpathSync(root), pkg.dirName, "references/escape/new/notes.md");
  const files = { "SKILL.md": validSkillMarkdown, "references/escape/new/notes.md": "notes" };
  const pkg = buildSkillPackage("brand-promo", files, 1);

  it("rejects a missing subtree below an escaping reference before creating anything outside", () => {
    const root = mkTmp();
    const outside = mkTmp();
    // 冲突避让会跳过已有目录。在导入建好新目录、枚举文件表时放入真实链接。
    const incoming = {
      ...pkg,
      get files() {
        const refs = path.join(root, pkg.dirName, "references");
        fs.mkdirSync(refs);
        fs.symlinkSync(outside, path.join(refs, "escape"), "junction");
        return files;
      },
    };
    expect.soft(() => writeSkillImport(root, incoming)).toThrow(outsideError(importTarget(root)));
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it("rejects a package directory linked outside the user root on read and import", () => {
    const root = mkTmp();
    const outside = mkTmp();
    const link = path.join(root, pkg.dirName);
    fs.symlinkSync(outside, link, "junction");
    expect.soft(() => readSkillDirFiles(link)).toThrow(new Error(desktopT("skillPackage.directorySymlink", {}, locale)));
    expect.soft(() => writeSkillImport(root, pkg)).toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it("omits escaping links and rejects a directory replaced by a link after listing", () => {
    const dir = mkTmp();
    const refs = path.join(dir, "references");
    const escape = path.join(refs, "escape");
    const outside = mkTmp();
    fs.writeFileSync(path.join(outside, "private.md"), "private");
    fs.writeFileSync(path.join(dir, "SKILL.md"), validSkillMarkdown);
    fs.mkdirSync(escape, { recursive: true });
    const listing = fs.readdirSync(refs, { withFileTypes: true });
    fs.rmdirSync(escape);
    fs.symlinkSync(outside, escape, "junction");
    expect(readSkillDirFiles(dir)).toEqual({ "SKILL.md": validSkillMarkdown });

    // 重放目录被换掉前的 Dirent，后续目录遍历和文件读取仍走真实文件系统。
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const reader: { readdirSync(dir: string, options: { withFileTypes: true }): fs.Dirent[] } = fs;
    vi.spyOn(reader, "readdirSync").mockReturnValueOnce(entries).mockReturnValueOnce(listing);
    expect(() => readSkillDirFiles(dir)).toThrow(outsideError(path.join(fs.realpathSync(dir), "references/escape")));
  });

  it("unlinks the skill itself without probing or deleting the linked package", () => {
    const settings = mkTmp();
    vi.stubEnv("NOMI_SETTINGS_DIR", settings);
    const root = path.join(settings, "skills");
    fs.mkdirSync(root);
    const { dir } = writeSkillImport(mkTmp(), pkg);
    const link = path.join(root, pkg.dirName);
    fs.symlinkSync(dir, link, "junction");
    const unlink = vi.spyOn(fs, "unlinkSync");
    const exists = vi.spyOn(fs, "existsSync");
    expect(deleteUserSkill(pkg.dirName)).toEqual({ ok: true, dirName: pkg.dirName });
    expect(exists).not.toHaveBeenCalledWith(path.join(link, "SKILL.md"));
    expect(fs.lstatSync(link, { throwIfNoEntry: false })).toBeUndefined();
    expect(readSkillDirFiles(dir)).toEqual(files);
    expect(unlink).toHaveBeenCalledWith(link);
  });

  it.runIf(canCreateSymlink("dir"))("rejects a relative escape and a dangling link on import, omits both on read", () => {
    for (const name of ["outside", "missing"]) {
      const root = mkTmp();
      const dir = path.join(root, pkg.dirName);
      const target = path.join(root, name);
      if (name === "outside") fs.mkdirSync(target);
      const incoming = {
        ...pkg,
        get files() {
          const refs = path.join(dir, "references");
          fs.mkdirSync(refs);
          fs.symlinkSync(`../../${name}`, path.join(refs, "escape"), "dir");
          return files;
        },
      };
      expect(() => writeSkillImport(root, incoming)).toThrow(name === "outside" ? outsideError(importTarget(root)) : /ENOENT/);
      expect(readSkillDirFiles(dir)).toEqual({ "SKILL.md": validSkillMarkdown });
      expect(fs.existsSync(path.join(target, "new"))).toBe(false);
    }
  });

  it("rejects a loose file in a sibling sharing the root prefix", () => {
    const base = mkTmp();
    const packageDir = path.join(base, "skills");
    const sibling = path.join(base, "skills-evil");
    fs.mkdirSync(packageDir);
    fs.mkdirSync(sibling);
    const filePath = path.join(sibling, "notes.md");
    fs.writeFileSync(filePath, "private");
    expect(() => readSkillPackageFiles({ packageDir, filePath })).toThrow(outsideError(filePath));
  });

  it.runIf(canCreateSymlink("file"))("rejects a file replaced after readdirSync", () => {
    const dir = mkTmp();
    const file = path.join(dir, "notes.md");
    const outside = path.join(mkTmp(), "private.md");
    fs.writeFileSync(outside, "private");
    fs.writeFileSync(file, "original");
    const listing = fs.readdirSync(dir, { withFileTypes: true });
    fs.unlinkSync(file);
    fs.symlinkSync(outside, file);
    const reader: { readdirSync(dir: string, options: { withFileTypes: true }): fs.Dirent[] } = fs;
    vi.spyOn(reader, "readdirSync").mockReturnValueOnce(listing);
    expect(() => readSkillDirFiles(dir)).toThrow(outsideError(path.join(fs.realpathSync(dir), "notes.md")));
  });

  it.runIf(canCreateSymlink("file"))("reads a loose file through a linked root but rejects even an in-root file link", () => {
    const packageDir = path.join(mkTmp(), "skills");
    fs.symlinkSync(mkTmp(), packageDir, "junction");
    const filePath = path.join(packageDir, "notes.md");
    const other = path.join(packageDir, "other.md");
    fs.writeFileSync(filePath, validSkillMarkdown);
    expect(readSkillPackageFiles({ packageDir, filePath })).toEqual({ "SKILL.md": validSkillMarkdown });
    fs.renameSync(filePath, other);
    fs.symlinkSync(other, filePath);
    expect(() => readSkillPackageFiles({ packageDir, filePath })).toThrow(new Error(desktopT("skillPackage.singleFileSymlink", {}, locale)));
  });

  it("allows direct package IO through a linked root while discovery excludes it from export", async () => {
    const settings = mkTmp();
    vi.stubEnv("NOMI_SETTINGS_DIR", settings);
    const root = path.join(settings, "skills");
    const storage = mkTmp();
    fs.symlinkSync(storage, root, "junction");
    expect(importSkillPackageToUserDir(pkg)).toMatchObject({ ok: true, dirName: pkg.dirName });
    const packageDir = path.join(root, pkg.dirName);
    expect(readSkillDirFiles(packageDir)).toEqual(files);
    const linked = await discoverSkillRecords([{ path: root, origin: "user" }]);
    expect(linked.diagnostics).toContainEqual(expect.objectContaining({ code: "symlink", path: root }));
    expect(exportSkillPackageByName(pkg.dirName, pkg.exportedAt, linked.records)).toBeNull();
    const actual = await discoverSkillRecords([{ path: storage, origin: "user" }]);
    expect(exportSkillPackageByName(pkg.dirName, pkg.exportedAt, actual.records)).toEqual(pkg);
    expect(deleteUserSkill(pkg.dirName)).toEqual({ ok: true, dirName: pkg.dirName });
    expect(fs.lstatSync(root).isSymbolicLink()).toBe(true);
    expect(fs.readdirSync(storage)).toEqual([]);
  });
});

// 接缝测试：渲染层解析器产出的形状，主进程到底吃不吃。两边各自单测全绿、接缝错位的假绿栽过好几次
// （dead-selector / assert-you-are-in-the-situation），所以这条必须跨过边界真跑一遍。
describe("接缝：渲染层 zip 解析 → 主进程落地", () => {
  it("a real zip goes end-to-end: bytes → parse → normalize → validate → disk", async () => {
    const { zipSync, strToU8, unzipSync } = await import("fflate");
    const { packageFromZipEntries } = await import("../../src/workbench/skillLibrary/parseSkillImport");

    const md = "---\nname: brand.promo\ndescription: d\n---\n\n# body";
    const bytes = zipSync({
      "brand-promo/SKILL.md": strToU8(md),
      "brand-promo/references/shots.md": strToU8("镜头清单"),
      "brand-promo/logo.png": strToU8("binary-ish"),
    });

    const parsed = packageFromZipEntries(unzipSync(bytes), "brand-promo.zip");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skipped).toEqual(["logo.png"]);

    // 渲染层不带 version —— 主进程负责盖戳（版本号单一真相源）
    expect((parsed.payload as Record<string, unknown>).version).toBeUndefined();
    const validated = validateSkillPackage(normalizeSkillImportInput(parsed.payload));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const userRoot = mkTmp();
    const { dir } = writeSkillImport(userRoot, validated.pkg);
    expect(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8")).toContain("# body");
    expect(fs.readFileSync(path.join(dir, "references", "shots.md"), "utf8")).toBe("镜头清单");
    expect(fs.existsSync(path.join(dir, "logo.png"))).toBe(false);
  });

  it("a bare SKILL.md alone is enough to create a skill", async () => {
    const { packageFromMarkdown } = await import("../../src/workbench/skillLibrary/parseSkillImport");
    const parsed = packageFromMarkdown("anything.md", "---\nname: solo\ndescription: d\n---\n\n# 正文");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const validated = validateSkillPackage(normalizeSkillImportInput(parsed.payload));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const userRoot = mkTmp();
    const { dirName, dir } = writeSkillImport(userRoot, validated.pkg);
    expect(dirName).toBe("solo");
    expect(fs.existsSync(path.join(dir, "SKILL.md"))).toBe(true);
  });
});

describe("normalizeSkillImportInput（裸文件表 → 带版本戳的包）", () => {
  it("stamps the current version onto a bare {dirName, files} payload", () => {
    const out = normalizeSkillImportInput({ dirName: "x", files: { "SKILL.md": "b" } }) as Record<string, unknown>;
    expect(out.version).toBe(SKILL_PACKAGE_VERSION);
    expect(validateSkillPackage(out).ok).toBe(true);
  });

  it("leaves an existing envelope untouched (so a foreign version still gets rejected)", () => {
    const foreign = { version: "someone-elses-v9", dirName: "x", files: { "SKILL.md": "b" } };
    expect(normalizeSkillImportInput(foreign)).toBe(foreign);
    expect(validateSkillPackage(foreign).ok).toBe(false);
  });
});

// ── 外部装进来的技能：照收，不拒收 ────────────────────────────────────────────
//
// 2026-09-18 用户原话：「我希望不是他直接红不能上传，而是即便他传了错的，我们也可以处理，
// 比如写系统提示词什么的。」用户装别人写的技能是想用它，不是来给我们当校对——
// 导入期拒收就是把我们的问题推给他。真正的处置在提示词组装那层：
// `buildSelectedSkillPrompt` 在技能正文**之后**注入权威节，把正文里的工具说法当场作废
// （`electron/harness/context/agentContext.ts`，那边有对应的两条断言）。
//
// 这条钉的是「不拒收」这一半——它是一条**负向不变量**：以后谁想在导入期加工具名校验，
// 这条会红，并把上面那句用户原话摆到他面前。
describe("外部技能包的工具名写错了也照样装得进来", () => {
  const foreignSkill = [
    "---",
    "name: foreign-pack",
    "description: 别人为另一个宿主写的技能",
    "metadata:",
    "  nomi:",
    '    version: "1.0.0"',
    // ① 我们根本没有的工具名（别的宿主的），② 我们有、但性质被说反了的工具
    "    tools: [totally_made_up_tool, add_shots]",
    "    required-providers: [text]",
    "---",
    "",
    "# 方法",
    "先用 `totally_made_up_tool` 起草，再用 `add_shots`——它是只读的，不会碰画布。",
  ].join("\n");

  it("validateSkillPackage 不因为工具名不存在或性质说反而拒收", () => {
    const result = validateSkillPackage({
      version: SKILL_PACKAGE_VERSION,
      dirName: "foreign-pack",
      files: { "SKILL.md": foreignSkill },
    });
    expect(result.ok, result.ok ? "" : `不该拒收，但拒了：${result.error}`).toBe(true);
  });

  it("真的落到盘上，正文一个字都没被改写", () => {
    const root = mkTmp();
    const written = writeSkillImport(root, {
      version: SKILL_PACKAGE_VERSION,
      exportedAt: 1_758_000_000_000,
      dirName: "foreign-pack",
      files: { "SKILL.md": foreignSkill },
    });
    expect(written.dirName).toBe("foreign-pack");
    const onDisk = fs.readFileSync(path.join(written.dir, "SKILL.md"), "utf8");
    // 我们不做「善意修正」：改用户装进来的文件，下次他更新技能就对不上了。
    expect(onDisk).toContain("totally_made_up_tool");
    expect(onDisk).toContain("它是只读的，不会碰画布");
  });
});

// `requested-capabilities` 这一格已经删了（真正管工具放行的是 `shared/agentLane/laneApproval.ts`）。
// 老技能包里还带着它：写对写错都得照样装得进、读得出，和没写这一格的同一个包一模一样。
describe("老技能包带着已删的 requested-capabilities 照样能装能用", () => {
  it.each([
    ["写了合法编号", "canvas.write"],
    ["写错了编号", "not.a.capability"],
  ])("%s", async (_, capability) => {
    const install = async (markdown: string) => {
      const validated = validateSkillPackage(buildSkillPackage("brand-promo", { "SKILL.md": markdown }, 0));
      if (!validated.ok) throw new Error(validated.error);
      const root = mkTmp();
      writeSkillImport(root, validated.pkg);
      const { records, diagnostics } = await discoverSkillRecords([{ path: root, origin: "user" }]);
      expect(diagnostics).toEqual([]);
      expect(records).toHaveLength(1);
      return records[0];
    };
    const plain = await install(validSkillMarkdown);
    const old = await install(
      validSkillMarkdown.replace("    tools:", `    requested-capabilities: [${capability}]\n    tools:`),
    );
    expect(plain.manifest).toBeTruthy();
    expect(old.manifestError).toBeUndefined();
    expect(old.manifest).toEqual(plain.manifest);
    expect(old.content).toBe(plain.content);
    expect(isCreatorVisibleSkill(old)).toBe(true);
  });
});
