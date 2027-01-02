// 把一份 compile 清单变成剪映里的一份新草稿。原子性和路径规则都在这里：
// 临时处写全 → 路径改成最终位置 → 一次改名移进草稿文件夹 → 之后不再动。
// 只往草稿文件夹里加这一个新文件夹：不读、不改、不删里面任何别的东西（含剪映的草稿登记文件）。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readJsonFileAsync, renameWithRetry, USER_FILE_MODE, writeJsonFileAtomicAsync } from "../../jsonFile";
import type { JianyingSpec } from "./jianyingSpec";

export const STAGING_PREFIX = ".nomi-jianying-staging-";
const DISK_MARGIN_BYTES = 100 * 1024 * 1024;

export const pathExists = (target: string): Promise<boolean> =>
  fs.promises.access(target).then(() => true, () => false);

export type JianyingLocation =
  | { state: "ready"; draftsDir: string; appPath: string | null }
  | { state: "not_installed" }
  /** 剪映记着一个改过的草稿文件夹，现在打不开（多半是外接硬盘没接上）。 */
  | { state: "drafts_unavailable" };

const isDirectory = (target: string): Promise<boolean> =>
  fs.promises.stat(target).then((stat) => stat.isDirectory(), () => false);

/**
 * 剪映自己记的草稿文件夹。`globalSetting` 是「键=值」一行一条的文本，只取这一个键；同目录别的文件不碰。
 * 这个键没有官方说明，是从真机上看到的。真机上看到非 ASCII 是直接写的，值照原样用。
 * 路径不进日志、遥测、诊断包和界面。
 */
async function recordedDraftsDir(home: string): Promise<string | null> {
  let text: string;
  try {
    text = await fs.promises.readFile(path.join(home, "Movies/JianyingPro/User Data/Config/globalSetting"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const line = text.split(/\r?\n/).find((candidate) => candidate.startsWith("currentCustomDraftPath="));
  const value = line?.slice("currentCustomDraftPath=".length).trim();
  return value ? path.resolve(value) : null;
}

/** 剪映在这台电脑上的位置。`NOMI_JIANYING_DRAFTS_DIR` 给测试和走查指到临时目录。 */
export async function findJianying(env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform = process.platform): Promise<JianyingLocation> {
  const override = String(env.NOMI_JIANYING_DRAFTS_DIR || "").trim();
  if (override) return (await pathExists(override)) ? { state: "ready", draftsDir: override, appPath: null } : { state: "not_installed" };
  if (platform !== "darwin") return { state: "not_installed" };
  let appPath: string | null = null;
  for (const root of ["/Applications", path.join(home, "Applications")]) {
    const candidate = path.join(root, "VideoFusion-macOS.app");
    if (!appPath && (await pathExists(candidate))) appPath = candidate;
  }
  if (!appPath) return { state: "not_installed" };
  const defaultDir = path.join(home, "Movies/JianyingPro/User Data/Projects/com.lveditor.draft");
  const draftsDir = (await recordedDraftsDir(home)) ?? defaultDir;
  if (await isDirectory(draftsDir)) return { state: "ready", draftsDir, appPath };
  // 默认位置不在 = 装了还没打开过。
  return { state: draftsDir === defaultDir ? "not_installed" : "drafts_unavailable" };
}

/**
 * 项目名 + 月-日 时分，并当场建空目录把名字占住。不带冒号（访达里会显示成斜杠），撞名往后数一个。
 * 占住 = `mkdir` 成功；「已存在」之外的错误（没权限之类）照抛，从不当成「没有」。
 */
export async function claimDraftName(title: string, now: Date, draftsDir: string): Promise<string> {
  const two = (value: number): string => String(value).padStart(2, "0");
  // eslint-disable-next-line no-control-regex -- 文件夹名要剔掉控制字符。
  const clean = title.replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").slice(0, 60).trim() || "Nomi";
  const base = `${clean} ${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}`;
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? base : `${base} ${index}`;
    try {
      await fs.promises.mkdir(path.join(draftsDir, name));
      return name;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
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

/** 这一次在盘上占的两处：临时目录，和草稿文件夹里先占下的空目录。 */
export type Owned = { staging?: string; claim?: string };

/**
 * 只删 Nomi 自己建的那两处，从不按名字找别人的目录。占下的目录用 rmdir：里面有东西（已经发布成草稿，
 * 或别人放了文件）就删不掉。临时目录删不掉时记录留着，下次再清。
 */
export async function removeOwned({ staging, claim }: Owned, recordPath: string): Promise<void> {
  if (claim) await fs.promises.rmdir(claim).catch(() => undefined);
  if (staging && path.basename(staging).startsWith(STAGING_PREFIX)) await fs.promises.rm(staging, { recursive: true, force: true });
  await fs.promises.rm(recordPath, { force: true });
}

/** 上次没走到收尾（崩了、断电）留下的，靠那次记下的路径清。 */
export async function removeRecordedLeftover(recordPath: string): Promise<void> {
  const record = await readJsonFileAsync(recordPath).catch(() => null);
  if (record) await removeOwned(record as Owned, recordPath);
}

export const recordOwned = async (owned: Owned, recordPath: string): Promise<void> => await writeJsonFileAtomicAsync(recordPath, owned);

/** 临时目录放在草稿文件夹旁边：同一个盘（能克隆、能原子改名），又不在剪映扫描的文件夹里。 */
export async function createStaging(draftsDir: string): Promise<string> {
  return fs.promises.mkdtemp(path.join(path.dirname(await fs.promises.realpath(draftsDir)), STAGING_PREFIX));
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
        // 取消后这个进程写的东西整个删掉，不用给它收尾的机会。
        killSignal: "SIGKILL",
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-2000);
      });
      // 只在 close 时收场：取消、起不来都先报 error，那时进程可能还在写临时目录。
      let failure: Error | null = null;
      child.on("error", (error) => { failure = error; });
      child.on("close", (code) => {
        if (failure) reject(failure);
        else if (code === 0) resolve();
        else reject(new Error(`capcut compile exited ${code}: ${stderr.trim()}`));
      });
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
    // 剪映草稿交到外部软件手里：走原子写但不走 configFileStore，避免在草稿文件夹里多出 .bak.json。
    await writeJsonFileAtomicAsync(file, relocate(json, pairs), { mode: USER_FILE_MODE });
  }
}

/** 移入前的最后一关：段数和要写的一样多，没有一处还指着临时目录，素材都在草稿文件夹里且真的在。 */
export async function assertPublishable(stagedDraft: string, stagingRoot: string, finalDraft: string, segments: number): Promise<void> {
  for (const file of (await filesUnder(stagedDraft)).filter((name) => !name.includes(`${path.sep}assets${path.sep}`))) {
    if ((await fs.promises.readFile(file, "utf8")).includes(stagingRoot)) {
      throw new Error(`draft still points at the staging folder: ${path.basename(file)}`);
    }
  }
  const info = JSON.parse(await fs.promises.readFile(path.join(stagedDraft, "draft_info.json"), "utf8")) as {
    materials?: Record<string, Array<{ path?: unknown }>>;
    tracks?: Array<{ segments?: unknown[] }>;
  };
  const written = (info.tracks ?? []).reduce((total, track) => total + (track.segments?.length ?? 0), 0);
  if (written !== segments) throw new Error(`draft holds ${written} segments, the timeline needs ${segments}`);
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
  spec: JianyingSpec;
  compile: CompileRunner;
  signal: AbortSignal;
}): Promise<string> {
  const { staging, name, signal } = input;
  const draftsDir = await fs.promises.realpath(input.draftsDir);
  const specPath = path.join(staging, "spec.json");
  const homeDir = path.join(staging, "home");
  await fs.promises.mkdir(homeDir, { recursive: true });
  // 一次性 mkdtemp 暂存目录里的 capcut-cli 输入，不覆写任何用户或草稿文件，跑完即删。
  // eslint-disable-next-line hot-path-sync-fs/no-restricted-syntax -- 一次性 staging 临时输入文件，发完即删
  await fs.promises.writeFile(specPath, JSON.stringify(input.spec));
  // compile 会在输出目录的上一层写草稿登记文件——给它一层我们自己的空目录。
  const workRoot = path.join(staging, "work");
  await fs.promises.mkdir(workRoot);
  const stagedDraft = path.join(workRoot, name);
  await input.compile({ specPath, outDir: stagedDraft, homeDir, signal });
  const finalDraft = path.join(draftsDir, name);
  await relocateDraft(stagedDraft, workRoot, finalDraft);
  await assertPublishable(stagedDraft, staging, finalDraft, input.spec.tracks.reduce((total, track) => total + track.items.length, 0));
  signal.throwIfAborted();
  // 换进先占下的空目录：里面一旦有了别的东西，改名会失败（ENOTEMPTY），不会盖掉。
  await renameWithRetry(stagedDraft, finalDraft);
  return finalDraft;
}
