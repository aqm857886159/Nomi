import { createHash, randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { contentTypeFromMagicBytes } from "../assets/mediaTypes";
import { fileVersionStamp, hasFileIdentity, mayShareVolume, sameFileIdentity } from "../fileIdentity";
import { renameOnce } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { initializeFreshWorkspaceAsync, readWorkspaceManifestSnapshotAsync } from "../workspace/workspaceManifest";
import { resolveWorkspaceRelativePath, workspaceProjectBackupFile, workspaceProjectFile } from "../workspace/workspacePaths";
import { availableProjectName } from "../shared/projectNaming";
import type { WorkspaceCreation } from "../workspace/workspaceRegistryOrigins";
import { nativeDirectoryInstanceAsync } from "../workspace/workspaceSyncBaseline";
import { caseProjectContent, type VerifiedAsset } from "./caseProjectContent";

type CaseSource = Readonly<{
  key: string;
  version: string;
  name: string;
  record: unknown;
  /** 表节点要写下的 meta：`{ shotTable, shotTableFilm? }`。 */
  shotTable?: unknown;
  assets: readonly VerifiedAsset[];
  readAsset: (relativePath: string) => Promise<Uint8Array>;
}>;

// 只有主进程的发行包读取方可提供来源，清单、素材、版本均来自同一份已核发行包。
// 暂存由宿主管理，不能是项目库、已登记目录或原包。此入口没有登记、发布、恢复旧项目的权限。
export type ResolveTrustedCase = (key: string) => Promise<CaseSource | undefined>;
type CaseHost = {
  resolveTrusted: ResolveTrustedCase;
  reserveInvisibleFolder: () => Promise<{
    rootPath: string;
    discard: (written: ReadonlyMap<string, BigIntStats>) => Promise<void>;
  }>;
};

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function folderIdentity(root: string) {
  const info = await lstat(root, { bigint: true });
  if (!path.isAbsolute(root) || !info.isDirectory() || !hasFileIdentity(info) || path.relative(root, await realpath(root))) {
    throw new Error("Invalid case preparation folder");
  }
  return info;
}

async function requireFolder(root: string, identity: BigIntStats) {
  if (!sameFileIdentity(identity, await folderIdentity(root))) throw new Error("Case preparation folder changed");
}

async function verifyFile(file: string, expected: string, identity?: BigIntStats) {
  const stat = await lstat(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || (identity && !sameFileIdentity(identity, stat)) ||
    path.relative(file, await realpath(file)) || digest(await readFile(file)) !== expected) {
    throw new Error("Case file changed");
  }
}

async function prepareAssets(root: string, identity: BigIntStats, source: CaseSource, written: Map<string, BigIntStats>) {
  for (const asset of source.assets) {
    const bytes = Buffer.from(await source.readAsset(asset.relativePath));
    if (bytes.length !== asset.size || digest(bytes) !== asset.sha256.toLowerCase() ||
      contentTypeFromMagicBytes(bytes) !== asset.contentType) throw new Error("Incomplete case media");
    await requireFolder(root, identity);
    const file = resolveWorkspaceRelativePath(root, asset.relativePath);
    const folder = path.dirname(file);
    const first = await mkdir(folder, { recursive: true });
    if (path.relative(folder, await realpath(folder))) throw new Error("Case media link");
    // 只认领本轮 mkdir 建出的各级目录。清理时仍须逐个核实身份且为空。
    if (first) {
      for (let dir = folder; dir !== root; dir = path.dirname(dir)) {
        written.set(dir, await folderIdentity(dir));
        if (dir === first) break;
      }
    }
    const handle = await open(file, "wx");
    try {
      await handle.writeFile(bytes);
    } finally {
      // 和 scratchCleanup 一样，所有权只看写入句柄，最终时间戳要等 Windows 关闭后再取。
      let held: BigIntStats;
      try { held = await handle.stat({ bigint: true }); }
      finally { await handle.close(); }
      const closed = await lstat(file, { bigint: true });
      if (sameFileIdentity(held, closed) && held.birthtimeNs === closed.birthtimeNs && held.size === closed.size) {
        written.set(file, closed);
      }
    }
    if (!written.has(file)) throw new Error("Case media changed while writing");
  }
}

/** 只交出已独立重读的完整副本。缺件、改版、损坏时，宿主放弃本次独占暂存，不退回空白项目。 */
export async function prepareCaseProject(
  key: string, host: CaseHost, destination?: { id: string; rootPath: string; names: readonly string[] },
) {
  const written = new Map<string, BigIntStats>();
  let area: Awaited<ReturnType<CaseHost["reserveInvisibleFolder"]>> | undefined;
  let owned: BigIntStats | undefined;
  let location = "source";
  try {
    const resolved = typeof key === "string" && /^[a-zA-Z0-9_-]+$/.test(key)
      ? await host.resolveTrusted(key) : undefined;
    if (!resolved || resolved.key !== key || !resolved.version?.trim() || !resolved.name?.trim()) {
      return { ok: false, reason: "source", location } as const;
    }
    const source = { ...resolved, assets: structuredClone(resolved.assets) };
    const copy = caseProjectContent(source.record, source.assets, {
      id: destination?.id ?? "workspace-" + randomUUID(),
      name: destination ? availableProjectName(source.name.trim(), destination.names) : source.name,
      newId: kind => kind + "-" + randomUUID(),
    }, source.shotTable);
    if (!copy.ok) return copy;

    location = "folder";
    area = await host.reserveInvisibleFolder();
    const { rootPath } = area;
    const identity = await folderIdentity(rootPath);
    if ((await readdir(rootPath)).length) throw new Error("Case folder already in use");
    owned = identity;
    location = "assets";
    await prepareAssets(rootPath, identity, source, written);
    await requireFolder(rootPath, identity);
    location = "manifest";
    const { record, contentHash } = await initializeFreshWorkspaceAsync(rootPath, identity, copy.input, destination?.rootPath);
    const loaded = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true, expectedHash: contentHash });
    if (!loaded || loaded.id !== copy.input.id || loaded.revision !== 0 || loaded.projectGeneration !== 1 ||
      loaded.immutableProjectUuid !== record.immutableProjectUuid || !loaded.immutableProjectUuid ||
      !isDeepStrictEqual(loaded.payload, copy.input.payload)) throw new Error("Case did not reopen intact");
    await verifyFile(workspaceProjectFile(rootPath), contentHash);
    await verifyFile(workspaceProjectBackupFile(rootPath), contentHash);
    location = "assets";
    for (const asset of source.assets) {
      const file = resolveWorkspaceRelativePath(rootPath, asset.relativePath);
      await verifyFile(file, asset.sha256.toLowerCase(), written.get(file));
    }
    await requireFolder(rootPath, identity);
    return { ok: true, version: source.version, rootPath, record: loaded, contentHash, identity } as const;
  } catch (error) {
    // 不清理身份不明或已经被换走的目录。清理结果不能盖掉原本的失败阶段。
    if (area && owned) {
      try {
        await requireFolder(area.rootPath, owned);
        await area.discard(written);
      } catch (cleanupError) {
        reportRetainedStage(cleanupError);
      }
    }
    // 验包工具只输出阶段和原因，不将底层文件路径或原始异常写入回执。
    return { ok: false, reason: "incomplete", location, ...(destination ? { cause: error } : {}) } as const;
  }
}

function reportRetainedStage(error: unknown) {
  logWarn("workspace", "case-staging-retained", { code: (error as NodeJS.ErrnoException)?.code ?? "changed" });
}

/** staging 是默认根的孙目录，启动扫描在完成核验前看不到清单。只回收已核实归自己的文件。 */
async function reserveCaseFolder(parent: string) {
  const rootPath = path.join(parent, "copy");
  await mkdir(rootPath);
  const owner = await folderIdentity(rootPath);
  return {
    rootPath,
    async discard(written: ReadonlyMap<string, BigIntStats>) {
      // 清单写入后不再拆散副本。非本次创建的条目、换件和不明内容原样留存。
      if ((await readdir(rootPath)).some(name => name !== "assets")) return;
      for (const [entry, owned] of [...written].sort(([a], [b]) => b.length - a.length)) {
        await requireFolder(rootPath, owner);
        if (path.relative(entry, await realpath(entry))) continue;
        const current = await lstat(entry, { bigint: true });
        if (!sameFileIdentity(owned, current) || owned.birthtimeNs !== current.birthtimeNs) continue;
        if (owned.isDirectory() && current.isDirectory()) await rmdir(entry);
        else if (current.isFile() && current.nlink === 1n && fileVersionStamp(current) === fileVersionStamp(owned)) {
          await unlink(entry);
        }
      }
      await requireFolder(rootPath, owner);
      await rmdir(rootPath);
    },
  };
}

/** 只提供新建输入和受信任的准备器。登记、同步确认和项目写队列仍由现有新建入口负责。 */
export async function prepareCaseCreation(
  id: string, key: string, resolveTrusted: ResolveTrustedCase, defaultProjectsRoot: string,
): Promise<WorkspaceCreation> {
  if (!path.isAbsolute(defaultProjectsRoot)) throw new Error("Invalid projects root");
  await mkdir(defaultProjectsRoot, { recursive: true });
  const library = await realpath(defaultProjectsRoot);
  const libraryOwner = await folderIdentity(library);
  const rootPath = path.join(library, id);
  if (path.dirname(rootPath) !== library || path.basename(rootPath) !== id) throw new Error("Invalid case project id");
  return {
    rootPath, record: { id }, origin: { source: "native", nativeRootPath: library },
    async prepareFresh(names) {
      await requireFolder(library, libraryOwner);
      const parent = await mkdtemp(path.join(library, ".nomi-case-"));
      const owner = await folderIdentity(parent);
      try {
        const copy = await prepareCaseProject(key, {
          resolveTrusted,
          async reserveInvisibleFolder() {
            await requireFolder(parent, owner);
            return reserveCaseFolder(parent);
          },
        }, { id, rootPath, names });
        if (!copy.ok) throw Object.assign(new Error("Case copy unavailable", {
          cause: "cause" in copy ? copy.cause : undefined,
        }), { reason: copy.reason, location: copy.location });
        await requireFolder(library, libraryOwner);
        await requireFolder(parent, owner);
        await requireFolder(copy.rootPath, copy.identity);
        // 一旦移到库的第一层，启动扫描就能认出它。先在暂存处核卷和目录身份，
        // 并核移动后会替代暂存父级的库根。实例包含父级，移动后仍须重取。
        if (!await nativeDirectoryInstanceAsync(copy.rootPath) ||
          !mayShareVolume(libraryOwner, copy.identity) || libraryOwner.birthtimeNs <= 0n) throw new Error("project_binding_stale");
        const existing = await lstat(rootPath).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
        if (existing) throw new Error("Workspace already exists");
        // 目标及源身份只核过这一次。失败不能直接重试，更不能跨盘退回拷贝。
        await renameOnce(copy.rootPath, rootPath);
        await requireFolder(rootPath, copy.identity);
        const nativeInstance = await nativeDirectoryInstanceAsync(rootPath);
        if (!nativeInstance) throw new Error("project_binding_stale");
        return { record: copy.record, contentHash: copy.contentHash, nativeInstance };
      } finally {
        // 只去掉原来的空外层。失败或换过的非空目录不递归清理。
        await requireFolder(parent, owner).then(() => rmdir(parent)).catch(reportRetainedStage);
      }
    },
  };
}
