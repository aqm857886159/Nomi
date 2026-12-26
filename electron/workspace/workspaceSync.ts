import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import pLimit from "p-limit";
import path from "node:path";
import type { WorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import { createAssetProbe, resolveWorkspaceReadFile, workspaceNomiDir, workspaceProjectFile } from "./workspacePaths";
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
function referencedAssetPaths(manifestText: string, projectId: string): string[] {
  const paths = new Set<string>();
  for (const match of manifestText.matchAll(LOCAL_ASSET_RE)) {
    if (decodeSegment(match[1]) !== projectId) continue;
    paths.add(match[2].split("/").map(decodeSegment).join("/"));
  }
  return [...paths];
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
  const resolveOrNull = (file: "manifest" | "backup"): Promise<string | null> => resolveWorkspaceReadFile(rootPath, file).catch(() => null);
  const [manifestPath, backupPath] = await Promise.all([resolveOrNull("manifest"), resolveOrNull("backup")]);
  const manifestExists = manifestPath !== null;
  const backupExists = backupPath !== null;
  const corrupt = (): WorkspaceSyncInspection => ({
    status: "corrupt-manifest",
    manifestExists,
    backupExists,
    referencedAssetCount: 0,
    missingAssetCount: 0,
    observedRevision: null,
    contentHash: null,
  });
  if (manifestPath === null) return corrupt();

  let bytes: Buffer;
  let manifest: string;
  let observedRevision: number;
  let raw: Record<string, unknown>;
  try {
    bytes = await fsp.readFile(manifestPath);
    manifest = bytes.toString("utf8");
    raw = JSON.parse(manifest);
    observedRevision = typeof raw.revision === "number" ? raw.revision : 0;
  } catch {
    return corrupt();
  }

  // 复读按刚拿到的字节核对。等素材时下一次保存可能已经确认，不能拿它判这份清单。
  // undefined 是初查无登记，null 是复读仍无依据，后者不能自动放行。
  const expected = typeof registration === "function" ? registration() : registration;
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  const changed = expected === null || (expected && (raw.id !== projectId
    || expected.revision !== observedRevision || expected.contentHash !== hash));
  const own = changed && raw.id === projectId && expected?.pending?.contentHash === hash
    && expected.pending.revision === observedRevision;
  const references = referencedAssetPaths(manifest, projectId);
  const probe = await createAssetProbe(rootPath);
  const presence = await Promise.all(references.map((relativePath) => ASSET_PROBE_LIMIT(() => probe(relativePath))));
  const missingAssetCount = presence.filter(({ state }) => state !== "present").length;
  return {
    status: changed && !own ? "external-change" : missingAssetCount > 0 ? "missing-assets" : "ready",
    manifestExists,
    backupExists,
    referencedAssetCount: references.length,
    missingAssetCount,
    observedRevision,
    contentHash: hash,
  };
}

export function quarantineWorkspaceConflict(rootPath: string, source: "local" | "remote"): string {
  const dir = path.join(workspaceNomiDir(rootPath), "conflicts");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `project-${source}-${Date.now()}.json`);
  fs.copyFileSync(workspaceProjectFile(rootPath), filePath);
  return filePath;
}
