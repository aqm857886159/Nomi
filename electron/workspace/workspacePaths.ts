import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const DATE_SLICE_LENGTH = 10;

export { fileVersionStamp as workspaceFileStamp } from "../fileIdentity";

function workspaceBoundaryError(): Error {
  return new Error("Path must stay inside the selected workspace");
}

function assertWorkspaceRoot(workspaceRoot: string): string {
  const root = String(workspaceRoot || "").trim();
  if (!root) {
    throw workspaceBoundaryError();
  }
  return path.resolve(root);
}

function normalizeDateFolder(date: Date = new Date()): string {
  return date.toISOString().slice(0, DATE_SLICE_LENGTH);
}

function assertRelativeInsideRoot(rootPath: string, targetPath: string): string {
  const relative = path.relative(rootPath, targetPath);
  if (relative === "") {
    return targetPath;
  }
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw workspaceBoundaryError();
  }
  return targetPath;
}

// 同步旧入口、目录边界和登记锁使用相同的不跟随链接的文件身份。异步打开和保存走 fs.promises。
export function workspaceEntryStatSync(entry: string): fs.BigIntStats {
  return fs.lstatSync(entry, { bigint: true });
}

function assertExistingAncestorsStayInsideWorkspace(workspaceRoot: string, targetPath: string): void {
  if (!fs.existsSync(workspaceRoot)) {
    return;
  }

  const realRoot = fs.realpathSync(workspaceRoot);
  const relative = path.relative(workspaceRoot, targetPath);
  const segments = relative ? relative.split(path.sep).filter(Boolean) : [];
  let cursor = workspaceRoot;

  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    if (!fs.existsSync(cursor)) {
      break;
    }
    const stat = workspaceEntryStatSync(cursor);
    if (stat.isSymbolicLink()) {
      assertRelativeInsideRoot(realRoot, fs.realpathSync(cursor));
    }
  }
}

function rejectUnsafeRelativePath(relativePath: string): string[] {
  const normalized = String(relativePath || "").replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    /^[a-zA-Z]:\//.test(normalized) ||
    path.isAbsolute(normalized)
  ) {
    throw workspaceBoundaryError();
  }

  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw workspaceBoundaryError();
  }
  return segments;
}

export function assertInsideWorkspace(workspaceRoot: string, targetPath: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  const target = path.resolve(targetPath);
  assertRelativeInsideRoot(root, target);
  assertExistingAncestorsStayInsideWorkspace(root, target);
  return target;
}

export function resolveWorkspaceRelativePath(workspaceRoot: string, relativePath: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  const segments = rejectUnsafeRelativePath(relativePath);
  const candidate = assertInsideWorkspace(root, path.join(root, ...segments));

  if (fs.existsSync(candidate)) {
    const realRoot = fs.realpathSync(root);
    const realCandidate = fs.realpathSync(candidate);
    assertRelativeInsideRoot(realRoot, realCandidate);
  }

  return candidate;
}

/** 一个素材文件此刻：在；确实没有了；说不准（没权限、磁盘出错、路径不合法），不能当成丢了。 */
export type WorkspaceFile = { state: "present"; absolutePath: string } | { state: "missing" | "unknown" };

const fileFailure = (error: unknown): WorkspaceFile => ({
  state: ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException | null)?.code ?? "") ? "missing" : "unknown",
});

/**
 * 「这个相对路径的素材在不在文件夹里」的异步探测（同步检查用的是 resolveWorkspaceRelativePath + existsSync，
 * 每个引用要走一串 existsSync / lstat，Windows 上几十个项目 × 上百个引用就是几秒的主进程占用）。
 * 不安全的相对路径、经符号链接逃出文件夹的，一律不算「在」；整个文件夹没了（移动硬盘拔了），里面的文件就是没了；
 * 一次 realpath 同时回答「在不在」和「是不是真的在文件夹里面」。
 */
export async function createAssetProbe(workspaceRoot: string): Promise<(relativePath: string) => Promise<WorkspaceFile>> {
  const root = assertWorkspaceRoot(workspaceRoot);
  const realRoot = await fsp.realpath(root).catch(fileFailure);
  return async (relativePath: string): Promise<WorkspaceFile> => {
    if (typeof realRoot !== "string") return realRoot;
    try {
      const absolutePath = path.join(root, ...rejectUnsafeRelativePath(relativePath));
      assertRelativeInsideRoot(root, absolutePath);
      assertRelativeInsideRoot(realRoot, await fsp.realpath(absolutePath));
      return { state: "present", absolutePath };
    } catch (error) {
      return fileFailure(error);
    }
  };
}

const NOMI_DIR_NAME = ".nomi";
const PROJECT_MANIFEST_NAME = "project.json";
const PROJECT_BACKUP_NAME = "project.backup.json";

export type WorkspaceReadFile = "manifest" | "backup";
const READ_FILE_NAMES: Record<WorkspaceReadFile, string> = {
  manifest: PROJECT_MANIFEST_NAME,
  backup: PROJECT_BACKUP_NAME,
};

/**
 * 只读列举 / 检查用：解析 .nomi 目录本身或其中固定文件的真实路径，不存在返回 null。
 * 异步（realpath 走线程池），一次系统调用同时回答「在不在」和「真实路径还在不在项目根里」：
 * `.nomi` 被换成指向根外的目录 junction、文件被换成指向根外的 symlink，realpath 解出来都在根外 →
 * 抛边界错（与同步路径 workspaceProjectFile 的 assertInsideWorkspace 同一口径，只是不再逐段 existsSync + lstat，
 * 那一串在 Windows 上合计约 300ms 的主进程占用，2026-10-21 剖析）。写、删、迁移仍走带校验的同步函数。
 * 注册根本身若是链接，以它的真实路径为界（用户把项目文件夹放在链接下是合法的）。
 */
async function resolveWorkspaceReadPath(workspaceRoot: string, file: WorkspaceReadFile | null): Promise<string | null> {
  const root = assertWorkspaceRoot(workspaceRoot);
  const realRoot = await fsp.realpath(root).catch(() => null);
  if (!realRoot) return null;
  const target = path.join(root, NOMI_DIR_NAME, file === null ? "" : READ_FILE_NAMES[file]);
  let real: string;
  try {
    real = await fsp.realpath(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
  assertRelativeInsideRoot(realRoot, real);
  return real;
}

export function resolveWorkspaceReadFile(workspaceRoot: string, file: WorkspaceReadFile): Promise<string | null> {
  return resolveWorkspaceReadPath(workspaceRoot, file);
}

export function workspaceNomiDirAsync(workspaceRoot: string): Promise<string | null> {
  return resolveWorkspaceReadPath(workspaceRoot, null);
}

export function workspaceNomiDir(workspaceRoot: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(root, NOMI_DIR_NAME));
}

export function workspaceProjectFile(workspaceRoot: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(workspaceNomiDir(root), PROJECT_MANIFEST_NAME));
}

export function workspaceProjectBackupFile(workspaceRoot: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(workspaceNomiDir(root), PROJECT_BACKUP_NAME));
}

export function workspaceProjectQuarantineFile(workspaceRoot: string, timestamp: number): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  const safeTimestamp = Number.isFinite(timestamp) ? Math.max(0, Math.trunc(timestamp)) : Date.now();
  return assertInsideWorkspace(root, path.join(workspaceNomiDir(root), `project.corrupt-${safeTimestamp}.json`));
}

/** 项目文件里有这一版认不出的内容时另留的那份原文件：为什么留 + 认不出的内容的哈希。内容没变，名字就不变。 */
export function workspaceProjectOriginalFile(workspaceRoot: string, reason: string, contentHash: string): string {
  if (!/^[a-z][a-z-]*$/.test(reason) || !/^[0-9a-f]+$/.test(contentHash)) throw new Error("Invalid project original file name");
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(workspaceNomiDir(root), `project.original-${reason}-${contentHash}.json`));
}

export function workspaceAssetsGeneratedDir(workspaceRoot: string, date: Date = new Date()): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(root, "assets", "generated", normalizeDateFolder(date)));
}

export function workspaceAssetsImportedDir(workspaceRoot: string, date: Date = new Date()): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(root, "assets", "imported", normalizeDateFolder(date)));
}

export function workspaceExportsDir(workspaceRoot: string): string {
  const root = assertWorkspaceRoot(workspaceRoot);
  return assertInsideWorkspace(root, path.join(root, "exports"));
}

function directories(root: string) {
  return [path.dirname(root), root, path.join(root, ".nomi")];
}

function instanceKey(root: string, stats: fs.BigIntStats[]): string | undefined {
  const parent = path.dirname(root);
  if (!path.isAbsolute(root) || root !== path.resolve(root) || parent === root || /^(?:\\\\|\/\/)/.test(root)
    || stats.some(s => !s.isDirectory() || !s.ino || !s.dev || s.birthtimeNs <= 0n || s.dev !== stats[0].dev)) return;
  // 父目录、项目目录和 .nomi 均不能是链接。保留 bigint 精度，不包含会因改名变化的目录名和 ctime。
  const stamps = stats.map(s => [s.dev, s.ino, s.birthtimeNs].map(String));
  return crypto.createHash("sha256").update(JSON.stringify([parent, stamps])).digest("hex");
}

export function nativeDirectoryInstance(root: string) {
  try { return instanceKey(root, directories(root).map(workspaceEntryStatSync)); }
  catch { return undefined; }
}

export async function nativeDirectoryInstanceAsync(root: string) {
  try { return instanceKey(root, await Promise.all(directories(root).map(dir => fsp.lstat(dir, { bigint: true })))); }
  catch { return undefined; }
}

export function legacyJsonFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 显式打开的整目录链接可以绑定目标实体。同步基线仍只授予原生目录身份。 */
export async function openedWorkspaceDirectoryInstance(rootPath: string) {
  const instance = await nativeDirectoryInstanceAsync(rootPath);
  if (instance) return instance;
  try {
    const canonical = await fsp.realpath(rootPath);
    return canonical !== rootPath ? nativeDirectoryInstanceAsync(canonical) : undefined;
  } catch {
    return undefined;
  }
}
