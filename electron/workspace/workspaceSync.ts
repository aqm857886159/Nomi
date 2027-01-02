import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readJsonFileAsync, writeJsonBytesAtomicAsync } from "../jsonFile";
import { isValidMainManifest, normalizeWorkspaceProjectRecord, workspaceProjectRecordSchema } from "./workspaceTypes";
import fsp from "node:fs/promises";
import pLimit from "p-limit";
import path from "node:path";
import { readLegacyProjectSnapshot } from "./legacyProjectSnapshot";
import type { WorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import {
  createAssetProbe,
  nativeDirectoryInstanceAsync,
  resolveWorkspaceReadFile,
  workspaceFileStamp,
  workspaceProjectOriginalFile,
} from "./workspacePaths";
import type { WorkspaceSyncInspection } from "../shared/workspaceSyncContracts";
export type { WorkspaceSyncInspection } from "../shared/workspaceSyncContracts";

// 第 1 组 = URL 自带的项目 id（素材归谁由 URL 说了算，见 src/media/nomiLocalAssetUrl.ts），第 2 组 = 项目内相对路径。
const LOCAL_ASSET_RE = /nomi-local:\/\/asset\/([^/"'\s]+)\/([^"'\s]+)/g;

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 这个文件夹**自己的**素材引用（相对路径）。
 *
 * 只数 URL 里项目 id 等于本项目的那些：从「全部素材」拖进来的别的项目的素材，URL 仍编着源项目 id，
 * 文件住在源项目文件夹里，协议也按那个 id 去读（electron/protocol/localProtocol.ts parseLocalAssetUrl）。
 * 同步本文件夹既不搬它们、也不该为它们报「缺素材」——2026-09-24 用户反馈：把别的项目的素材拖进来后，
 * 这些引用被拿去本文件夹下找，全数判成缺失，项目库随即拦住「继续创作」，项目再也进不去。
 */
export function workspaceAssetReferences(manifestText: string, projectId: string): Map<string, string> {
  const paths = new Map<string, string>();
  for (const match of manifestText.matchAll(LOCAL_ASSET_RE)) {
    if (decodeSegment(match[1]) !== projectId) continue;
    paths.set(match[0], match[2].split("/").map(decodeSegment).join("/"));
  }
  return paths;
}

/** 素材存在性探测同时在飞的上限：整个进程共用一个，批量检查几十个项目时也不会把线程池塞满、饿死别的读盘。 */
const ASSET_PROBE_LIMIT = pLimit(8);

/**
 * 检查一个项目文件夹的同步状态（异步，走线程池）。清单只读一次：同一份字节既出版本号、内容哈希，
 * 也出素材引用——此前是读三遍；素材「在不在」每个引用只做一次 realpath（含「不许经符号链接逃出文件夹」的判定），
 * 此前每个引用要走一串 existsSync + lstat。
 */
export async function inspectWorkspaceSync(
  rootPath: string,
  projectId: string,
  registration?: Omit<WorkspaceSyncBaseline, "rootPath"> | (() => WorkspaceSyncBaseline | null),
): Promise<WorkspaceSyncInspection> {
  // 路径解析（含「真实路径仍在项目根内」）一律走 resolveWorkspaceReadFile；越界当「读不到」，不是「可读」。
  const [manifestPath, backupPath] = await Promise.all([
    resolveWorkspaceReadFile(rootPath, "manifest").catch(() => undefined),
    resolveWorkspaceReadFile(rootPath, "backup").catch(() => null),
  ]);
  const manifestExists = typeof manifestPath === "string";
  const backupExists = backupPath !== null;
  const withoutManifest = (problem: NonNullable<WorkspaceSyncInspection["manifestProblem"]> | null): WorkspaceSyncInspection => ({
    ...(problem ? { status: "corrupt-manifest", manifestProblem: problem } : { status: "ready" }),
    manifestExists: manifestExists && problem !== "main-missing",
    backupExists,
    referencedAssetCount: 0,
    missingAssetCount: 0,
    observedRevision: null,
    contentHash: null,
  });
  if (manifestPath === undefined) return withoutManifest("main-unreadable");
  if (manifestPath === null) {
    const legacy = !backupExists && !registration && await readLegacyProjectSnapshot(rootPath, projectId);
    return withoutManifest(legacy ? null : "main-missing");
  }

  let bytes: Buffer;
  let manifest: string;
  let raw: Record<string, unknown>;
  try {
    bytes = await fsp.readFile(manifestPath);
  } catch (error) {
    return withoutManifest((error as NodeJS.ErrnoException).code === "ENOENT" ? "main-missing" : "main-unreadable");
  }
  try {
    manifest = bytes.toString("utf8");
    raw = JSON.parse(manifest);
  } catch {
    return withoutManifest("main-damaged");
  }
  // 与「选文件夹」共用正本判据。能解析的残缺文件也不能成为新的同步基线。
  if (!isValidMainManifest(raw)) return withoutManifest("main-damaged");
  const observedRevision = raw.revision ?? 0;

  // 复读按刚拿到的字节核对。等素材时下一次保存可能已经确认，不能拿它判这份清单。
  // undefined 是初查无登记，null 是复读仍无依据，后者不能自动放行。
  const expected = typeof registration === "function" ? registration() : registration;
  const hash = workspaceFingerprint(bytes);
  const changed = expected === null || (expected && (raw.id !== projectId
    || expected.revision !== observedRevision || expected.contentHash !== hash));
  const own = changed && raw.id === projectId && expected?.pending?.contentHash === hash
    && expected.pending.revision === observedRevision;
  const references = [...new Set(workspaceAssetReferences(manifest, projectId).values())];
  const probe = await createAssetProbe(rootPath);
  const presence = await Promise.all(references.map((relativePath) => ASSET_PROBE_LIMIT(() => probe(relativePath))));
  const missingAssetCount = presence.filter(({ state }) => state !== "present").length;
  const copies = new Set<string>();
  if (raw.id === projectId) {
    for await (const { key } of workspaceConflictCopies(manifestPath, projectId, raw)) {
      if (key !== hash) copies.add(key);
    }
  }
  return {
    ...(copies.size ? { syncConflictIds: [...copies] } : {}),
    status: changed && !own ? "external-change" : missingAssetCount > 0 ? "missing-assets" : "ready",
    manifestExists,
    backupExists,
    referencedAssetCount: references.length,
    missingAssetCount,
    observedRevision,
    contentHash: hash,
  };
}

// Dropbox、OneDrive 和 Syncthing 的名字只用于缩小候选范围。备份、坏件和其他域的原件不在其中。
const sideCopy = /^project(?: \([^)]+\)|-[^.]+|\.sync-conflict-[^.]+)\.json$/i;
const retained = /^project\.original-sync-([a-f0-9]{64})\.json$/;
export function isWorkspaceConflictFile(name: string): boolean {
  return sideCopy.test(name) || retained.test(name);
}

export const workspaceFingerprint = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");

type Candidate = { key: string; bytes: Buffer; raw: unknown };

/** 同名目录也可能被换成另一个项目。只有同一项目的版本才可作为副本。 */
export function parseWorkspaceConflict(bytes: Buffer, projectId: string, current: Record<string, unknown>) {
  const raw: unknown = JSON.parse(bytes.toString("utf8"));
  const parsed = workspaceProjectRecordSchema.safeParse(raw);
  if (!parsed.success || parsed.data.id !== projectId) return null;
  if (parsed.data.immutableProjectUuid && current.immutableProjectUuid
    && (parsed.data.immutableProjectUuid !== current.immutableProjectUuid
      || parsed.data.projectGeneration !== current.projectGeneration)) return null;
  return raw;
}

/** 只读枚举。使用已核过边界的项目清单所在目录，不接受来自渲染层的文件名。 */
export async function* workspaceConflictCopies(
  manifest: string, projectId: string, current: Record<string, unknown>, options: { sidesOnly?: boolean; key?: string } = {},
): AsyncGenerator<Candidate> {
  const dir = path.dirname(manifest);
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const original = retained.exec(entry.name)?.[1];
    if (!isWorkspaceConflictFile(entry.name) || (original && (options.sidesOnly || (options.key && original !== options.key)))) continue;
    try {
      const file = await fsp.realpath(path.join(dir, entry.name));
      if (path.dirname(file) !== dir) continue;
      const bytes = await fsp.readFile(file);
      const key = workspaceFingerprint(bytes);
      if ((original && key !== original) || (options.key && options.key !== key)) continue;
      const raw = parseWorkspaceConflict(bytes, projectId, current);
      if (raw) yield { key, bytes, raw };
    } catch {
      // 同步尚未落完、损坏或在读取期间又被改名。只跳过这一份，不动原文件。
      continue;
    }
  }
}

export async function retainWorkspaceConflict(root: string, key: string, bytes: Buffer): Promise<boolean> {
  const target = workspaceProjectOriginalFile(root, "sync", key);
  const existing = await fsp.lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (existing) {
    if (!existing.isFile() || !(await fsp.readFile(target)).equals(bytes)) throw new Error("Workspace conflict copy changed");
    return false;
  }
  await writeJsonBytesAtomicAsync(target, bytes);
  return true;
}

export async function prepareWorkspaceConflict(root: string, projectId: string, key: string) {
  const manifest = await resolveWorkspaceReadFile(root, "manifest");
  if (manifest) {
    const current = workspaceProjectRecordSchema.parse(JSON.parse(await fsp.readFile(manifest, "utf8")));
    if (current.id === projectId) {
      for await (const copy of workspaceConflictCopies(manifest, projectId, current, { key })) {
        // 用户也能直接从项目卡片打开旁边那份。同步工具稍后移走它，卡片仍能回到同一副本。
        await retainWorkspaceConflict(root, copy.key, copy.bytes);
        // 卡片只核身份。打开副本须像打开正本一样从原件还原旧版没带回的各画幅取景，再换项目身份。
        return normalizeWorkspaceProjectRecord(copy.raw);
      }
    }
  }
  throw new Error("Workspace conflict unavailable");
}

const publicationDigest = (value: unknown) => workspaceFingerprint(Buffer.from(JSON.stringify(value)));
export const publicationProofFile = (target: string, id: string) =>
  path.join(path.dirname(target), "workspace-published-" + publicationDigest(id) + ".json");

// 单个设置根内，每项目最多一个摘要。只核对已知候选，不提供项目路径、提交指令或登记内容。
async function proofStamp(file: string) {
  const stat = await fsp.lstat(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || !stat.ino || !stat.dev) throw new Error("Unverified publication file");
  return workspaceFileStamp(stat);
}

async function proofSlot(file: string) {
  const stat = await fsp.lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > 128n) throw new Error("Invalid publication marker");
  const value = await readJsonFileAsync(file);
  if (typeof value !== "string" || !/^nomi-published-1:[0-9a-f]{64}$/.test(value)) throw new Error("Unknown publication marker");
  return { stamp: workspaceFileStamp(stat), value };
}

export type MixedOrigin = {
  stamp: string;
  instance: string;
  key: string;
  file: string;
};

// 混合 v1 中只能使用本行完整且目录身份可信的项目。核对整表，不能把解析后丢字段的本行当作起点。
export async function resolveMixedPublicationOrigin(
  target: string,
  id: string,
  from: WorkspaceSyncBaseline,
  inspectMixedEntry: (raw: unknown) => WorkspaceSyncBaseline | undefined,
): Promise<MixedOrigin | undefined> {
  if (await fsp.realpath(path.dirname(target)) !== path.dirname(target)) return;
  const stamp = await proofStamp(target);
  const raw = await readJsonFileAsync(target);
  const entry = inspectMixedEntry(raw);
  if (!entry?.nativeInstance || entry.nativeInstance !== await nativeDirectoryInstanceAsync(from.rootPath)) return;
  return {
    stamp,
    instance: entry.nativeInstance,
    key: publicationDigest([target, id, from.rootPath, stamp, raw]),
    file: publicationProofFile(target, id),
  };
}

export async function matchLocalPublicationProof(
  target: string,
  id: string,
  origin: MixedOrigin,
  to: WorkspaceSyncBaseline,
  issue?: () => Promise<void>,
): Promise<boolean> {
  const slot = await proofSlot(origin.file);
  if (!issue && !slot) return false;
  const manifest = await resolveWorkspaceReadFile(to.rootPath, "manifest");
  if (!manifest) return false;
  const stamp = await proofStamp(manifest);
  const value = "nomi-published-1:" + publicationDigest([origin.key, manifest, to.revision, to.contentHash, stamp]);
  if (!issue && slot?.value !== value) return false;
  // 仅异常分支在发布后/冷启命中时核原件。仅有待写字节或成功回调均不足以签发。
  const bytes = await fsp.readFile(manifest);
  if (workspaceFingerprint(bytes) !== to.contentHash) return false;
  const doc = JSON.parse(bytes.toString("utf8"));
  if (doc.id !== id || doc.revision !== to.revision) return false;
  const sameSlot = async () => isDeepStrictEqual(slot, await proofSlot(origin.file));
  const sameManifest = async () => origin.stamp === await proofStamp(target)
    && origin.instance === await nativeDirectoryInstanceAsync(to.rootPath)
    && manifest === await resolveWorkspaceReadFile(to.rootPath, "manifest")
    && stamp === await proofStamp(manifest);
  // 读取以正本为准；写入时则在验锁后、临替换前再核目标。
  if (!issue) return await sameSlot() && await sameManifest();
  await writeJsonBytesAtomicAsync(origin.file, Buffer.from(JSON.stringify(value)), {
    beforeReplace: async () => {
      await issue();
      if (!await sameManifest() || !await sameSlot()) throw new Error("Publication changed");
    },
  });
  return true;
}
