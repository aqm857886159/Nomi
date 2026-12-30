// 把一份 compile 清单变成剪映里的一份新草稿。原子性和路径规则都在这里：
// 临时处写全 → 路径改成最终位置 → 一次改名移进草稿文件夹 → 之后不再动。
// 只往草稿文件夹里加这一个新文件夹：不读、不改、不删里面任何别的东西（含剪映的草稿登记文件）。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readJsonFileAsync, renameWithRetry, writeJsonFileAtomicAsync } from "../../jsonFile";
import type { JianyingSpec } from "./jianyingSpec";

export const STAGING_PREFIX = ".nomi-jianying-staging-";
const DISK_MARGIN_BYTES = 100 * 1024 * 1024;

export type JianyingLocation =
  | { state: "ready"; draftsDir: string; appPath: string | null }
  | { state: "not_installed" }
  /** 剪映记着一个改过的草稿文件夹，现在打不开（多半是外接硬盘没接上）。 */
  | { state: "drafts_unavailable" };

const isDirectory = (target: string): Promise<boolean> =>
  fs.promises.stat(target).then((stat) => stat.isDirectory(), () => false);

// path.win32.isAbsolute 还接受依赖当前盘的 \目录、UNC 和设备路径；这里只认带盘符的本地位置。
const hasDriveRoot = (value: string): boolean => /^[a-z]:[\\/]/i.test(value);

/** globalSetting 只取草稿位置这一格。不存在或空值才用默认库，读不出或含糊时停止。 */
async function recordedDraftsDir(data: string, platform: "darwin" | "win32"): Promise<string | null> {
  const config = path.join(data, "Config/globalSetting");
  const stat = await fs.promises.lstat(config).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error("invalid Jianying settings file");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await fs.promises.readFile(config));
  if (text.includes("\0")) throw new Error("invalid Jianying settings encoding");
  // Windows 的根设置可能是裸键或在 [General] 下。别的节同名时不能写过去，也不能改投默认库。
  const entries: string[] = [];
  let atRoot = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) atRoot = /^\[General\]$/i.test(line);
    if (!/^currentCustomDraftPath\b/i.test(line)) continue;
    if (platform === "win32" && !atRoot) throw new Error("ambiguous Jianying draft location");
    entries.push(line);
  }
  if (!entries.length) return null;
  const entry = entries.length === 1 && /^currentCustomDraftPath\s*=\s*(?:"([^"]*)"|([^"]*))$/.exec(entries[0]);
  if (!entry) throw new Error("ambiguous Jianying draft location");
  const value = entry[1] ?? entry[2];
  if (!value) return null;
  if (platform === "win32" ? !hasDriveRoot(value) : !path.isAbsolute(value)) throw new Error("invalid Jianying draft location");
  // Qt 会把反斜杠写成双份。按路径归一，不能把 \notes、\tmp 等误当转义字符。
  return platform === "win32" ? path.win32.normalize(value) : path.normalize(value);
}

/** 程序位置只取安装约定，绝不取自草稿配置。测试临时目录没有可启动程序。 */
export async function findJianying(env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform = process.platform): Promise<JianyingLocation> {
  const override = String(env.NOMI_JIANYING_DRAFTS_DIR || "").trim();
  if (override) return (await isDirectory(override)) ? { state: "ready", draftsDir: override, appPath: null } : { state: "not_installed" };
  if (platform !== "darwin" && platform !== "win32") return { state: "not_installed" };
  const local = env.LOCALAPPDATA || path.join(home, "AppData/Local");
  if (platform === "win32" && !hasDriveRoot(local)) return { state: "not_installed" };
  const { base, apps } = {
    darwin: {
      base: path.join(home, "Movies"),
      apps: ["/Applications", path.join(home, "Applications")].map((dir) => path.join(dir, "VideoFusion-macOS.app")),
    },
    win32: { base: local, apps: [path.join(local, "JianyingPro/Apps/JianyingPro.exe")] },
  }[platform];
  let appPath: string | null = null;
  for (const candidate of apps) {
    const installed = platform === "win32"
      ? await fs.promises.lstat(candidate).then((stat) => stat.isFile(), () => false)
      : await isDirectory(candidate);
    if (installed) {
      appPath = candidate;
      break;
    }
  }
  if (!appPath) return { state: "not_installed" };
  const data = path.join(base, "JianyingPro/User Data");
  try {
    const custom = await recordedDraftsDir(data, platform);
    const defaultDir = path.join(data, "Projects/com.lveditor.draft");
    const draftsDir = custom ?? defaultDir;
    if (await isDirectory(draftsDir)) return { state: "ready", draftsDir, appPath };
    // Mac 显式记录默认位置时也提示先打开一次。失联的自定义目录绝不改投默认库。
    const isDefault = !custom || (platform === "darwin" && path.resolve(custom) === defaultDir);
    return { state: isDefault ? "not_installed" : "drafts_unavailable" };
  } catch {
    // 只传状态，位置和系统错误不进入日志或界面。
    return { state: "drafts_unavailable" };
  }
}

/**
 * 项目名 + 月-日 时分，撞名往后数一个。Mac 先占空目录，Windows 只挑名字，
 * 最后用不替换目标的目录移动来占名；不能让清理认领别人在这期间创建的目录。
 */
export async function claimDraftName(title: string, now: Date, draftsDir: string): Promise<string> {
  const two = (value: number): string => String(value).padStart(2, "0");
  // eslint-disable-next-line no-control-regex -- 文件夹名要剔掉控制字符。
  const clean = title.replace(/[\u0000-\u001f/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").slice(0, 60).trim() || "Nomi";
  const base = `${clean} ${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}`;
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? base : `${base} ${index}`;
    const target = path.join(draftsDir, name);
    try {
      if (process.platform === "win32") {
        await fs.promises.lstat(target); // 断链也已经占名。
        continue;
      }
      await fs.promises.mkdir(target);
      return name;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform === "win32" && code === "ENOENT") return name;
      if (code !== "EEXIST") throw error;
    }
  }
}

export class JianyingDiskFullError extends Error {
  constructor(readonly missingMb: number) {
    super("not enough disk space for the JianYing draft");
    this.name = "JianyingDiskFullError";
  }
}

/** 只有 Mac 同卷走克隆。Windows 即使同卷也是整份拷贝，复用素材只算一次。 */
export async function assertDiskSpace(sourcePaths: readonly string[], targetDir: string): Promise<void> {
  const targetDevice = (await fs.promises.stat(targetDir)).dev;
  let needed = DISK_MARGIN_BYTES;
  for (const sourcePath of new Set(sourcePaths)) {
    const stat = await fs.promises.stat(sourcePath);
    if (process.platform !== "darwin" || stat.dev !== targetDevice) needed += stat.size;
  }
  const volume = await fs.promises.statfs(targetDir);
  const free = volume.bavail * volume.bsize;
  if (free < needed) throw new JianyingDiskFullError(Math.ceil((needed - free) / (1024 * 1024)));
}

/** 目录名可以被复用。清理前核对本次建的目录本身，不跟随符号链接或 junction。 */
export type Owned = { staging?: string; claim?: string; stagingId?: string; claimId?: string };

async function directoryId(dir: string): Promise<string | undefined> {
  const stat = await fs.promises.lstat(dir, { bigint: true });
  if (stat.isDirectory() && stat.ino && stat.birthtimeNs > 0n) return [stat.dev, stat.ino, stat.birthtimeNs].join(":");
  return undefined;
}

export async function removeOwned(owned: Owned, recordPath: string): Promise<void> {
  const { staging, stagingId, claim, claimId } = owned;
  if (typeof staging !== "string" || !path.isAbsolute(staging) || !path.basename(staging).startsWith(STAGING_PREFIX) || !stagingId) return;
  if (await directoryId(staging) !== stagingId) return;
  if (typeof claim === "string" && claimId && path.dirname(path.dirname(claim)) === path.dirname(staging)
    && await directoryId(claim).catch(() => undefined) === claimId) {
    // 占位已变成成品、被换走或里面有文件，一律保留。
    await fs.promises.rmdir(claim).catch(() => undefined);
  }
  await fs.promises.rm(staging, { recursive: true, force: true });
  await fs.promises.rm(recordPath, { force: true });
}

/** 上次没走到收尾（崩了、断电）留下的，靠那次记下的身份清。 */
export async function removeRecordedLeftover(recordPath: string): Promise<void> {
  const record = await readJsonFileAsync(recordPath).catch(() => null);
  if (record) await removeOwned(record as Owned, recordPath);
}

export async function recordOwned(owned: Owned, recordPath: string): Promise<void> {
  if (owned.staging && !owned.stagingId) {
    // 旧版无身份或上次没清完：保留原凭据，不拿路径本身当成删除授权。
    try {
      await fs.promises.copyFile(recordPath, recordPath + "." + path.basename(owned.staging), fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    owned.stagingId = await directoryId(owned.staging);
  }
  if (owned.claim) owned.claimId = await directoryId(owned.claim);
  await writeJsonFileAtomicAsync(recordPath, owned);
}

/** 临时目录放在草稿文件夹旁边：同一个盘（能克隆、能原子改名），又不在剪映扫描的文件夹里。 */
export async function createStaging(draftsDir: string): Promise<string> {
  return fs.promises.mkdtemp(path.join(path.dirname(draftsDir), STAGING_PREFIX));
}

export type CompileRunner = (input: { specPath: string; outDir: string; homeDir: string; signal: AbortSignal }) => Promise<void>;

function windowsEnvironment(homeDir: string): NodeJS.ProcessEnv {
  return {
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: homeDir,
    APPDATA: homeDir,
    LOCALAPPDATA: homeDir,
    TMP: homeDir,
    TEMP: homeDir,
  };
}

/** 异步子进程跑 capcut-cli。环境只给它要的几项：HOME 指到临时处（它会写自己的版本缓存），密钥类变量不带过去。 */
export function capcutCompileRunner(options: { execPath: string; cliPath: string; ffprobePath: string }): CompileRunner {
  return ({ specPath, outDir, homeDir, signal }) =>
    new Promise((resolve, reject) => {
      const child = spawn(options.execPath, [options.cliPath, "compile", specPath, "--out", outDir], {
        cwd: homeDir,
        windowsHide: true,
        env: {
          ...(process.platform === "win32" ? windowsEnvironment(homeDir) : {}),
          ELECTRON_RUN_AS_NODE: "1",
          HOME: homeDir,
          CAPCUT_CLI_APP_VERSIONS: path.join(homeDir, "app-versions.json"),
          PATH: process.platform === "win32" ? path.dirname(options.ffprobePath) : [path.dirname(options.ffprobePath), "/usr/bin", "/bin"].join(path.delimiter),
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
  if (entries.some((entry) => !entry.isDirectory() && !entry.isFile())) throw new Error("unexpected draft entry");
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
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

type DraftTimeline = {
  materials?: Record<string, Array<{ path?: unknown }>>;
  tracks?: Array<{ segments?: unknown[] }>;
};

function assertTimeline(info: DraftTimeline, finalDraft: string, files: Set<string>, segments: number): void {
  const written = (info.tracks ?? []).reduce((total, track) => total + (track.segments?.length ?? 0), 0);
  if (written !== segments) throw new Error(`draft holds ${written} segments, the timeline needs ${segments}`);
  for (const material of [...(info.materials?.videos ?? []), ...(info.materials?.audios ?? [])]) {
    const target = typeof material.path === "string" ? material.path : "";
    if (!path.isAbsolute(target) || !files.has(path.relative(finalDraft, target))) {
      throw new Error("draft material is missing or outside the draft folder");
    }
  }
}

/** JSON 文本中的反斜杠是转义的；解码后逐值查，不能只查 draft_info 这一份镜像。 */
export async function assertPublishable(stagedDraft: string, stagingRoot: string, finalDraft: string, segments: number): Promise<void> {
  const files = new Set((await filesUnder(stagedDraft)).map((file) => path.relative(stagedDraft, file)));
  const stagingPath = (text: string) => process.platform === "win32" ? text.replaceAll("\\", "/").toLowerCase() : text;
  const staging = stagingPath(stagingRoot);
  const check = (value: unknown): unknown => {
    if (typeof value === "string" && stagingPath(value).includes(staging)) {
      throw new Error("draft still points at the staging folder");
    }
    return value;
  };
  let mirror: string | undefined;
  for (const name of files) {
    if (name.startsWith("assets" + path.sep)) continue;
    const raw = await fs.promises.readFile(path.join(stagedDraft, name), "utf8");
    if (!name.endsWith(".json")) {
      check(raw);
      continue;
    }
    const document = JSON.parse(raw, (_, value: unknown) => check(value)) as DraftTimeline;
    if (name !== "draft_info.json" && name !== "draft_content.json") continue;
    assertTimeline(document, finalDraft, files, segments);
    const content = JSON.stringify([document.tracks, document.materials]);
    if (mirror !== undefined && content !== mirror) throw new Error("draft timeline mirrors disagree");
    mirror = content;
  }
  if (!files.has("draft_info.json") || (process.platform === "win32" && !files.has("draft_content.json"))) {
    throw new Error("draft timeline is missing");
  }
}

/**
 * libuv 的 Windows rename 请求替换已有目标。用一次同卷改名，让系统在提交时
 * 拒绝晚到的文件、目录或链接。标志为 0，既不替换，也不允许跨卷复制。
 */
async function publishWindowsDirectory(from: string, to: string): Promise<void> {
  const { load } = await import("koffi");
  const move = load("kernel32.dll").func("int __stdcall MoveFileExW(str16 from, str16 to, uint32_t flags)");
  await new Promise<void>((resolve, reject) => {
    move.async(path.toNamespacedPath(from), path.toNamespacedPath(to), 0, (error: unknown, moved: number) => {
      if (error) reject(error);
      else if (!moved) reject(new Error("could not publish the new draft"));
      else resolve();
    });
  });
}

export async function publishDraft(input: {
  staging: string;
  draftsDir: string;
  name: string;
  spec: JianyingSpec;
  compile: CompileRunner;
  signal: AbortSignal;
}): Promise<string> {
  const { staging, name, signal, draftsDir } = input;
  const specPath = path.join(staging, "spec.json");
  const homeDir = path.join(staging, "home");
  await fs.promises.mkdir(homeDir, { recursive: true });
  await fs.promises.writeFile(specPath, JSON.stringify(input.spec));
  // compile 会在输出目录的上一层写草稿登记文件——给它一层我们自己的空目录。
  const workRoot = path.join(staging, "work");
  await fs.promises.mkdir(workRoot);
  const stagedDraft = path.join(workRoot, name);
  await input.compile({ specPath, outDir: stagedDraft, homeDir, signal });
  if (!(await fs.promises.lstat(stagedDraft)).isDirectory()) throw new Error("expected a draft directory");
  const finalDraft = path.join(draftsDir, name);
  await relocateDraft(stagedDraft, workRoot, finalDraft);
  await assertPublishable(stagedDraft, staging, finalDraft, input.spec.tracks.reduce((total, track) => total + track.items.length, 0));
  signal.throwIfAborted();
  // 从这里开始，以一次同卷移动的实际结果为准，不在提交中途取消或用复制兜底。
  if (process.platform === "win32") await publishWindowsDirectory(stagedDraft, finalDraft);
  else await renameWithRetry(stagedDraft, finalDraft);
  return finalDraft;
}
