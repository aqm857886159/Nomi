// 新版从亮点清单生成 Markdown。保留摘要结构检查，旧客户端继续从 GitHub 读取。
// 结构不对界面就只剩一个空壳（0.23.0 缺英文段，英文用户的更新弹窗什么都没有）。
// 从 0.23.0 起每份说明必须有：中文标题句（H1「—」后）、英文标题句（「What changed」下第一段）、
// 至少一条加粗开头的中文条目和英文条目；写了「适用平台：…」就必须认得出是哪个平台。
// 解析和运行时共用 electron/shared/releaseNotesDigest.ts，门岗与产品对「合格」的定义只有一份。
import fs from "node:fs";
import path from "node:path";
import { marked } from "marked";
import { digestReleaseNotesHtml } from "../electron/shared/releaseNotesDigest";
import { auditReleaseHighlights, findPreviousReleaseTag, readShowcase, releaseManifest, resolveGitRef } from "./prepare-release-showcase.mjs";
import { latestChangelog, requiresPrAudit } from "./lib/releaseHighlightAudit.mjs";
import { compareVersions } from "../electron/shared/updateReminder";
import { listOldProjectFiles } from "../tests/world/oldUserData.mjs";

const FIRST_GATED_VERSION = "0.23.0";
// 从这一版起，标题句和条目里不许出现内部用词（它们会原样显示在更新弹窗、横幅和「已更新」卡上）。0.23.1 已发布，标题里的旧写法追不回来。
const FIRST_PLAIN_WORDING_VERSION = "0.23.2";
const INTERNAL_TERMS = /攒批|热修|hotfix|batch release|批量发版|灰度/i;
// 0.25.1 已发布且不可变；从下一版起强制要求正式亮点清单覆盖全部新增内置供应商（防重演漏掉秘塔 AI）。
const FIRST_VENDOR_AUDIT_VERSION = "0.25.2";
// 从 0.26.0 起每个正式版必须保留至少一份用该版本真代码写出的项目样本（供合并前全量往返打开）。
const FIRST_PROJECT_FIXTURE_VERSION = "0.26.0";
const root = path.resolve(process.cwd(), "docs/release-notes");
const problems: string[] = [];
const changelog = fs.readFileSync(path.resolve("CHANGELOG.md"), "utf8");
const releases = new Map<string, ReturnType<typeof readShowcase> | null>();
let latest = latestChangelog(changelog).version;

for (const file of fs.readdirSync(root).sort()) {
  if (file.endsWith(".showcase.json")) {
    const showcase = readShowcase(path.join(root, file));
    const tag = `v${showcase.version}`;
    if (!showcase.preview || fs.existsSync(path.join(root, tag + ".md"))) releaseManifest(tag, root);
    if (!showcase.preview && compareVersions(showcase.version, FIRST_VENDOR_AUDIT_VERSION) >= 0) {
      releases.set(showcase.version, showcase);
    }
    continue;
  }
  const match = /^v(\d+\.\d+\.\d+)\.md$/.exec(file);
  if (!match || compareVersions(match[1], FIRST_GATED_VERSION) < 0) continue;
  if (!latest || compareVersions(match[1], latest) > 0) latest = match[1];
  const markdown = fs.readFileSync(path.join(root, file), "utf8");
  const notes = digestReleaseNotesHtml(marked.parse(markdown, { async: false }), match[1]);
  const fail = (message: string): void => { problems.push(`docs/release-notes/${file}：${message}`); };
  if (!notes.zh.title) fail("缺中文标题句（H1 写成「# Nomi vX — 标题」）");
  if (!notes.en.title) fail("缺英文标题句（「## What changed」下面先写一段英文一句话标题）");
  if (!notes.zh.groups.some((group) => group.items.length > 0)) fail("中文段没有加粗开头的条目（`- **短语**：说明`）");
  if (!notes.en.groups.some((group) => group.items.length > 0)) fail("英文段没有加粗开头的条目（`- **Phrase**: detail`）");
  if (compareVersions(match[1], FIRST_PLAIN_WORDING_VERSION) >= 0) {
    const shown = [notes.zh.title, notes.en.title, ...[...notes.zh.groups, ...notes.en.groups].flatMap((group) => [group.heading, ...group.items])]
    const leaked = shown.find((text) => text && INTERNAL_TERMS.test(text))
    if (leaked) fail(`标题 / 分组 / 条目里有内部用词「${leaked}」：这些文字会原样显示给用户，换成用户看得懂的说法（如「修复」「常规更新」）`)
  }
  if (/^(?:适用平台|平台|Platforms?)\s*[:：]/im.test(markdown) && notes.platforms === null) fail("「适用平台」写了但认不出平台（可用 Mac / Windows / Linux）");
}

// CHANGELOG 标题里的日期只能是真发布那天（site:refresh-releases 从标签读进 release-dates.json）。切版时还没发，不写。
const headVersion = latestChangelog(changelog).version;
const headDate = headVersion ? new RegExp(`^## v${headVersion.replaceAll(".", "\\.")}\\b.*(\\d{4}-\\d{2}-\\d{2})`, "m").exec(changelog)?.[1] : undefined;
const releasedOn = headDate && JSON.parse(fs.readFileSync(path.resolve("marketing/data/release-dates.json"), "utf8")).dates[`v${headVersion}`];
if (headDate !== releasedOn) {
  problems.push(`CHANGELOG.md v${headVersion} 标题写了 ${headDate}，真发布日期是 ${releasedOn ?? "（还没发）"}：切版时不写日期`);
}

// 最新正式版即使只提交 CHANGELOG 或 Markdown，也不能绕开 PR 核对。历史清单沿用原供应商检查。
if (latest && requiresPrAudit(latest) && !releases.has(latest)) releases.set(latest, null);
for (const [version, showcase] of releases) {
  const tag = `v${version}`;
  const prevTag = findPreviousReleaseTag(process.cwd(), version);
  if (!prevTag) {
    problems.push(`找不到 ${tag} 之前的正式版本 tag，无法核对发版说明（请确保 fetch-depth: 0 且拉取 tags）`);
    continue;
  }
  const targetRef = resolveGitRef(process.cwd(), tag) ? tag : "HEAD";
  const audit = auditReleaseHighlights({
    repoRoot: process.cwd(), prevTag, targetRef, showcase, changelog, version: version === latest ? version : null,
  });
  problems.push(...audit.prErrors);
  for (const missing of audit.missingVendors) {
    problems.push(`docs/release-notes/${tag}.showcase.json：漏掉 ${prevTag}..${targetRef} 新增内置供应商 ${missing.name}（${missing.key}），缺失语言：${missing.missingIn.join("/")}`);
  }
}

const fixtureVersions = new Set<string>();
if (latest && compareVersions(latest, FIRST_PROJECT_FIXTURE_VERSION) >= 0) fixtureVersions.add(latest);
try {
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")) as { version?: unknown };
  if (typeof pkg.version === "string" && /^\d+\.\d+\.\d+$/.test(pkg.version)
    && compareVersions(pkg.version, FIRST_PROJECT_FIXTURE_VERSION) >= 0) {
    fixtureVersions.add(pkg.version);
  }
} catch { /* test fixtures may omit package.json */ }

if (fixtureVersions.size > 0) {
  const fixturesRoot = path.resolve("tests/fixtures/old-user-data");
  let oldProjects: Array<{ name: string; file: string }> = [];
  if (fs.existsSync(path.join(fixturesRoot, "projects"))) {
    oldProjects = listOldProjectFiles(fixturesRoot);
  }
  for (const version of fixtureVersions) {
    const tag = `v${version}`;
    const hasSample = oldProjects.some(
      ({ name }) => name.startsWith(`${tag}-`) || name.startsWith(`${tag}/`) || name === tag,
    );
    if (!hasSample) {
      problems.push(`缺少 ${tag} 的真实项目样本（tests/fixtures/old-user-data/projects/${tag}-*/.../.nomi/project.json）：请用该正式版真实代码生成并提交`);
    }
  }
}

if (problems.length) {
  console.error(`check-release-notes: ${problems.length} 处发版说明不合格\n${problems.map((line) => `  - ${line}`).join("\n")}`);
  process.exit(1);
}
console.log("check-release-notes: ok");
