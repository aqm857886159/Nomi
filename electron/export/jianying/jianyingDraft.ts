// 把一份 compile 清单变成剪映里的一份新草稿。原子性和路径规则都在这里：
// 临时处写全 → 路径改成最终位置 → 一次改名移进草稿文件夹 → 之后不再动。
// 只往草稿文件夹里加这一个新文件夹：不读、不改、不删里面任何别的东西（含剪映的草稿登记文件）。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { renameWithRetry } from "../../jsonFile";

export const STAGING_PREFIX = ".nomi-jianying-staging-";
const DISK_MARGIN_BYTES = 100 * 1024 * 1024;

export const pathExists = (target: string): Promise<boolean> =>
  fs.promises.access(target).then(() => true, () => false);

export type JianyingHome = { draftsDir: string; appPath: string | null };

/** 剪映在这台电脑上的位置；没找到返回 null。`NOMI_JIANYING_DRAFTS_DIR` 给测试和走查指到临时目录。 */
export async function findJianying(env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform = process.platform): Promise<JianyingHome | null> {
  const override = String(env.NOMI_JIANYING_DRAFTS_DIR || "").trim();
  if (override) return (await pathExists(override)) ? { draftsDir: override, appPath: null } : null;
  if (platform !== "darwin") return null;
  const draftsDir = path.join(home, "Movies/JianyingPro/User Data/Projects/com.lveditor.draft");
  if (!(await pathExists(draftsDir))) return null;
  for (const root of ["/Applications", path.join(home, "Applications")]) {
    const appPath = path.join(root, "VideoFusion-macOS.app");
    if (await pathExists(appPath)) return { draftsDir, appPath };
  }
  return null;
}

/** 项目名 + 月-日 时分。不带冒号（访达里会显示成斜杠），同名加序号，绝不覆盖。 */
export async function draftNameFor(title: string, now: Date, draftsDir: string): Promise<string> {
  const two = (value: number): string => String(value).padStart(2, "0");
  // eslint-disable-next-line no-control-regex -- 文件夹名要剔掉控制字符。
  const clean = title.replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").slice(0, 60).trim() || "Nomi";
  const base = `${clean} ${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}`;
  let name = base;
  for (let index = 2; await pathExists(path.join(draftsDir, name)); index += 1) name = `${base} ${index}`;
  return name;
}

export class JianyingDiskFullError extends Error {
  constructor(readonly missingMb: number) {
    super("not enough disk space for the JianYing draft");
    this.name = "JianyingDiskFullError";
  }
}

/** 同一个盘上是克隆，不占地方；别的盘上是整份复制。 */
export async function assertDiskSpace(sourcePaths: readonly string[], targetDir: string): Promise<void> {
  const targetDevice = (await fs.promises.stat(targetDir)).dev;
  let needed = DISK_MARGIN_BYTES;
  for (const sourcePath of new Set(sourcePaths)) {
    const stat = await fs.promises.stat(sourcePath);
    if (stat.dev !== targetDevice) needed += stat.size;
  }
  const volume = await fs.promises.statfs(targetDir);
  const free = volume.bavail * volume.bsize;
  if (free < needed) throw new JianyingDiskFullError(Math.ceil((needed - free) / (1024 * 1024)));
}

/** 临时目录放在草稿文件夹旁边：同一个盘（能克隆、能原子改名），又不在剪映扫描的文件夹里。 */
export async function createStaging(draftsDir: string): Promise<string> {
  const parent = path.dirname(await fs.promises.realpath(draftsDir));
  for (const entry of await fs.promises.readdir(parent)) {
    // 上次退出没清掉的残留；只认我们自己的前缀。
    if (entry.startsWith(STAGING_PREFIX)) await fs.promises.rm(path.join(parent, entry), { recursive: true, force: true });
  }
  return fs.promises.mkdtemp(path.join(parent, STAGING_PREFIX));
}

export type CompileRunner = (input: { specPath: string; outDir: string; homeDir: string; signal: AbortSignal }) => Promise<void>;

/** 异步子进程跑 capcut-cli。环境只给它要的几项：HOME 指到临时处（它会写自己的版本缓存），密钥类变量不带过去。 */
export function capcutCompileRunner(options: { execPath: string; cliPath: string; ffprobePath: string }): CompileRunner {
  return ({ specPath, outDir, homeDir, signal }) =>
    new Promise((resolve, reject) => {
      const child = spawn(options.execPath, [options.cliPath, "compile", specPath, "--out", outDir], {
        env: {
          ELECTRON_RUN_AS_NODE: "1",
          HOME: homeDir,
          CAPCUT_CLI_APP_VERSIONS: path.join(homeDir, "app-versions.json"),
          PATH: [path.dirname(options.ffprobePath), "/usr/bin", "/bin"].join(path.delimiter),
        },
        stdio: ["ignore", "ignore", "pipe"],
        signal,
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-2000);
      });
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`capcut compile exited ${code}: ${stderr.trim()}`))));
    });
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => !entry.isDirectory()).map((entry) => path.join(entry.parentPath, entry.name));
}

/** JSON 里的每个字符串：素材路径、草稿文件夹路径都写成移过去之后的位置。 */
function relocate(value: unknown, pairs: ReadonlyArray<readonly [string, string]>): unknown {
  if (typeof value === "string") return pairs.reduce((text, [from, to]) => text.split(from).join(to), value);
  if (Array.isArray(value)) return value.map((entry) => relocate(entry, pairs));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, relocate(entry, pairs)]));
  }
  return value;
}

export async function relocateDraft(stagedDraft: string, stagingRoot: string, finalDraft: string): Promise<void> {
  // 编辑历史和备份里还是临时路径，草稿用不到。
  await fs.promises.rm(path.join(stagedDraft, ".capcut-cli-history"), { recursive: true, force: true });
  for (const file of await filesUnder(stagedDraft)) {
    if (file.endsWith(".bak")) await fs.promises.rm(file);
  }
  const pairs = [[stagedDraft, finalDraft], [stagingRoot, path.dirname(finalDraft)]] as const;
  for (const file of (await filesUnder(stagedDraft)).filter((name) => name.endsWith(".json"))) {
    const json: unknown = JSON.parse(await fs.promises.readFile(file, "utf8"));
    await fs.promises.writeFile(file, JSON.stringify(relocate(json, pairs)));
  }
}

/** 移入前的最后一关：没有一处还指着临时目录，素材都在草稿文件夹里且真的在。 */
export async function assertPublishable(stagedDraft: string, stagingRoot: string, finalDraft: string): Promise<void> {
  for (const file of (await filesUnder(stagedDraft)).filter((name) => !name.includes(`${path.sep}assets${path.sep}`))) {
    if ((await fs.promises.readFile(file, "utf8")).includes(stagingRoot)) {
      throw new Error(`draft still points at the staging folder: ${path.basename(file)}`);
    }
  }
  const info = JSON.parse(await fs.promises.readFile(path.join(stagedDraft, "draft_info.json"), "utf8")) as {
    materials?: Record<string, Array<{ path?: unknown }>>;
  };
  const materials = [...(info.materials?.videos ?? []), ...(info.materials?.audios ?? [])];
  for (const material of materials) {
    const target = typeof material.path === "string" ? material.path : "";
    const inside = path.relative(finalDraft, target);
    if (!target || inside.startsWith("..") || path.isAbsolute(inside) || !(await pathExists(path.join(stagedDraft, inside)))) {
      throw new Error("draft material is missing or outside the draft folder");
    }
  }
}

export async function publishDraft(input: {
  staging: string;
  draftsDir: string;
  name: string;
  spec: unknown;
  compile: CompileRunner;
  signal: AbortSignal;
}): Promise<string> {
  const { staging, name, signal } = input;
  const draftsDir = await fs.promises.realpath(input.draftsDir);
  const specPath = path.join(staging, "spec.json");
  const homeDir = path.join(staging, "home");
  await fs.promises.mkdir(homeDir, { recursive: true });
  await fs.promises.writeFile(specPath, JSON.stringify(input.spec));
  // compile 会在输出目录的上一层写草稿登记文件——给它一层我们自己的空目录。
  const workRoot = path.join(staging, "work");
  await fs.promises.mkdir(workRoot);
  const stagedDraft = path.join(workRoot, name);
  await input.compile({ specPath, outDir: stagedDraft, homeDir, signal });
  const finalDraft = path.join(draftsDir, name);
  await relocateDraft(stagedDraft, workRoot, finalDraft);
  await assertPublishable(stagedDraft, staging, finalDraft);
  signal.throwIfAborted();
  if (await pathExists(finalDraft)) throw new Error("a draft with this name already exists");
  await renameWithRetry(stagedDraft, finalDraft);
  return finalDraft;
}
