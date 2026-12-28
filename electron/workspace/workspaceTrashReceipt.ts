import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import { z } from "zod";
import { readJsonFileAsync, writeJsonFileAtomicAsync } from "../jsonFile";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { recordedWorkspaceSyncRoots } from "./workspaceSyncBaseline";
import type { RecentWorkspaceEntry } from "./workspaceTypes";

// 仅本机旧位置原生项目成功进回收站后的短期线索。它不能提供打开路径或改绑已有项目。
// 只在位置表锁内写，不改变旧版本认识的 recent-workspaces 数组或项目内容。
const MAX_RECEIPTS = 32;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const digestField = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.object({
  id: z.string().min(1).refine(id => id === id.trim()),
  pathHash: digestField,
  instance: digestField,
  proof: digestField,
  at: z.number().int().positive(),
}).strict();
const store = z.object({ version: z.literal(1), receipts: z.array(receipt).max(MAX_RECEIPTS) }).strict();
export type TrashReceipt = z.infer<typeof receipt> & { rootPath: string };
const file = (settingsRoot: string) => path.join(settingsRoot, "workspace-trash-receipts.json");

function isLocalPath(root: string) {
  return path.isAbsolute(root) && path.resolve(root) === root && path.dirname(root) !== root && !root.includes("\0")
    && !/^(?:\\\\|\/\/)/.test(root) && (process.platform !== "win32" || !root.slice(2).includes(":"));
}

async function readStore(settingsRoot: string): Promise<Array<z.infer<typeof receipt>>> {
  const target = file(settingsRoot);
  const info = await statIfPresent(target);
  if (!info) return [];
  if (!info.isFile()) throw new Error("Invalid trash receipt file");
  const { receipts } = store.parse(await readJsonFileAsync(target));
  if (new Set(receipts.map(row => row.id)).size !== receipts.length ||
    new Set(receipts.map(row => row.pathHash)).size !== receipts.length) throw new Error("Duplicate trash receipt");
  const now = Date.now();
  return receipts.filter(item => item.at <= now && now - item.at <= KEEP_MS);
}

export async function reservedTrashTargets(settingsRoot: string) {
  try {
    const receipts = await readStore(settingsRoot);
    if (!receipts.length) return;
    const ids = new Set(receipts.map(item => item.id));
    const paths = new Set(receipts.map(item => item.pathHash));
    return (id: string, root?: string) => ids.has(id) || (root !== undefined && paths.has(digest([root])));
  } catch { return; } // 无法判读的可选线索不能阻塞正常用户操作，也不可据此认领旧项目。
}

export async function hasTrashReceipt(settingsRoot: string, projectId: string) {
  return (await reservedTrashTargets(settingsRoot))?.(projectId) === true;
}

export async function pendingTrashReceipts(settingsRoot: string): Promise<TrashReceipt[]> {
  try {
    const receipts = await readStore(settingsRoot);
    if (!receipts.length) return [];
    const roots = await recordedWorkspaceSyncRoots(settingsRoot, receipts.map(item => item.id));
    return receipts.flatMap(item => {
      const rootPath = roots.get(item.id);
      return rootPath && isLocalPath(rootPath) && digest([rootPath]) === item.pathHash ? [{ ...item, rootPath }] : [];
    });
  } catch { return []; } // 不使用缺损或未知版本的线索，也不从位置表猜。
}

export async function updateTrashReceipts(settingsRoot: string, forget: Set<string>, add?: TrashReceipt) {
  const receipts = await readStore(settingsRoot);
  const next = receipts.filter(item => !forget.has(item.id) && item.pathHash !== add?.pathHash);
  if (!add && next.length === receipts.length) return;
  if (add) {
    const { id, pathHash, instance, proof, at } = add;
    next.unshift({ id, pathHash, instance, proof, at }); // 原地址只在原有的本机基线里，不重复落盘。
  }
  await writeJsonFileAtomicAsync(file(settingsRoot), { version: 1, receipts: next.slice(0, MAX_RECEIPTS) });
}

function digest(fields: unknown[]) {
  return crypto.createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

async function statIfPresent(target: string) {
  try { return await fsp.lstat(target, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function instanceOfFolder(root: string) {
  const meta = path.join(root, ".nomi");
  const files = [path.dirname(root), root, meta, path.join(meta, "project.json"), path.join(meta, "project.backup.json")];
  const stamps = await Promise.all(files.map(async (item, i) => {
    const info = await fsp.lstat(item, { bigint: true });
    if ((i < 3 ? !info.isDirectory() : !info.isFile()) || !info.ino || !info.birthtimeNs) throw new Error("Unverified native project");
    // 移入和还原会改目录时间。文件身份、写入时间和目录身份必须保持。
    return [info.dev, info.ino, info.birthtimeNs, ...(i < 3 ? [] : [info.size, info.mtimeNs, info.ctimeNs])].map(String);
  }));
  for (const name of ["removed-from-library", "manifest-transaction.lock"]) {
    if (await statIfPresent(path.join(meta, name))) return null;
  }
  return digest([root, await fsp.realpath(root), stamps]);
}

export async function nativeTrashReceipt(settingsRoot: string, entry: RecentWorkspaceEntry, current: string): Promise<TrashReceipt | undefined> {
  const { id, rootPath, nativeRootPath } = entry;
  if (entry.source !== "native" || !isLocalPath(rootPath) || nativeRootPath !== path.dirname(rootPath)
    || path.relative(current, nativeRootPath) === "") return;
  try {
    if ((await recordedWorkspaceSyncRoots(settingsRoot, [id])).get(id) !== rootPath) return;
    const instance = await instanceOfFolder(rootPath);
    if (!instance) return;
    const identity = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true });
    if (identity?.id !== id || !identity.immutableProjectUuid || identity.projectGeneration === undefined) return;
    const proof = digest([instance, id, identity.immutableProjectUuid, identity.projectGeneration]);
    if (await instanceOfFolder(rootPath) === instance) return { id, rootPath, pathHash: digest([rootPath]), instance, proof, at: Date.now() };
  } catch {
    // 不能证明原件时仍允许系统回收，恢复后须由用户选取目录。
    return undefined;
  }
}

async function inspectReturned(item: TrashReceipt, admit: (root: string) => void) {
  const { id, rootPath, instance, proof, at } = item;
  try {
    // 只碰本机已知的精确路径。先异步探测，断开的盘不占主进程。
    if (!(await fsp.lstat(rootPath)).isDirectory()) return;
    admit(rootPath);
    if (await instanceOfFolder(rootPath) !== instance) return;
    const record = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true });
    if (record?.id !== id || !record.immutableProjectUuid || record.projectGeneration === undefined) return;
    if (digest([instance, id, record.immutableProjectUuid, record.projectGeneration]) !== proof) return;
    return {
      binding: { id, name: record.name, rootPath, origin: { source: "native", nativeRootPath: path.dirname(rootPath) } as const },
      async verify(pending: readonly TrashReceipt[]) {
        try {
          const issued = pending.some(saved => saved.id === id && saved.rootPath === rootPath
            && saved.proof === proof && saved.at === at && saved.instance === instance);
          return issued && await instanceOfFolder(rootPath) === instance;
        } catch { return false; }
      },
    };
  } catch { return; }
}

export async function returnedNativeProjects(pending: TrashReceipt[], admit: (root: string) => void) {
  const limit = pLimit(2);
  const found = await Promise.all(pending.map(item => limit(() => inspectReturned(item, admit))));
  return found.filter(item => item !== undefined);
}
