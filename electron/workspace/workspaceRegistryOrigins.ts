import crypto from "node:crypto";
import fsp from "node:fs/promises";
import pLimit from "p-limit";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { logWarn } from "../logging/logger";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { nativeDirectoryInstanceAsync, nativeOrigins, type WorkspaceRelocation } from "./workspaceSyncBaseline";
import type { RecentWorkspaceEntry, WorkspaceOrigin } from "./workspaceTypes";

export type WorkspaceLocationBinding = {
  id: string;
  name: string;
  rootPath: string;
  origin?: WorkspaceOrigin;
};

// missing is probed on read. Compare only the registration that authorized the action.
export function sameRegistration(current: RecentWorkspaceEntry | undefined, observed: RecentWorkspaceEntry | null) {
  return current && observed
    ? isDeepStrictEqual({ ...current, missing: false }, { ...observed, missing: false })
    : !current && !observed;
}

// 内容哈希包含身份字段。核对整份原始正本，并要求主备已有同一个确定的身份，不能补写或修复。
export async function verifiedWorkspaceSnapshot(id: string, prior: WorkspaceRelocation["prior"], rootPath: string) {
  const record = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true, expectedHash: prior.contentHash });
  return record?.id === id && record.revision === prior.revision ? record : null;
}

// 旧版会删掉登记里的目录实例。首次对账仅在原位置留一份本机旁证；
// 新位置的同号、同内容清单不能自己给自己提供「之前就是它」的证据。
function originProof(settingsRoot: string, id: string, root: string) {
  const key = crypto.createHash("sha256").update(JSON.stringify([id, root])).digest("hex");
  return path.join(settingsRoot, "workspace-folder-origins", key);
}

async function previousInstance(file: string) {
  const dir = await fsp.lstat(path.dirname(file));
  if (!dir.isDirectory()) return;
  const stat = await fsp.lstat(file);
  if (!stat.isFile() || stat.size !== 64) return;
  return fsp.readFile(file, "utf8");
}

export async function rememberLegacyOrigins(settingsRoot: string, observed: ReadonlyMap<string, RecentWorkspaceEntry>) {
  const origins = await nativeOrigins(settingsRoot);
  const limit = pLimit(3);
  await Promise.all([...observed.values()].map(row => limit(async () => {
    const { id, rootPath } = row;
    if (row.source !== "native" || row.nativeRootPath !== path.dirname(rootPath)) return;
    const prior = origins.confirmed(id);
    if (!prior || prior.nativeInstance || prior.rootPath !== rootPath) return;
    try {
      const instance = await nativeDirectoryInstanceAsync(rootPath);
      if (!instance) return;
      const file = originProof(settingsRoot, id, rootPath);
      const directory = path.dirname(file);
      await fsp.mkdir(directory, { recursive: true });
      if (!(await fsp.lstat(directory)).isDirectory()) return;
      const exists = await fsp.lstat(file).then(() => true, (error: NodeJS.ErrnoException) => error.code !== "ENOENT");
      if (exists || !await verifiedWorkspaceSnapshot(id, prior, rootPath)
        || instance !== await nativeDirectoryInstanceAsync(rootPath)) return;
      await fsp.writeFile(file, instance, { flag: "wx", mode: 0o600 });
    } catch (error) {
      // 无法补证不影响列出旧项目。此后改名只能由用户选回。
      if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") logWarn("workspace", "legacy-origin-unavailable", { projectId: id });
    }
  })));
}

// 扫描只增不改。原件接续与普通新增分开裁决，旧名称、来源、排序和最近打开时间均不从扫描结果回填。
export async function reconnectNativeFolders(
  settingsRoot: string,
  entries: RecentWorkspaceEntry[],
  bindings: WorkspaceLocationBinding[],
  observed: ReadonlyMap<string, RecentWorkspaceEntry>,
) {
  const origins = await nativeOrigins(settingsRoot);
  const current = new Map(entries.map(entry => [entry.id, entry]));
  const additions: WorkspaceLocationBinding[] = [];
  const moves = new Map<string, string | null>();
  const legacy = new Map<string, WorkspaceRelocation>();
  const counts = new Map<string, number>();
  for (const { id } of bindings) counts.set(id, (counts.get(id) ?? 0) + 1);
  const absent = (file: string) => fsp.lstat(file).then(() => false, (error: NodeJS.ErrnoException) => error.code === "ENOENT");
  for (const binding of bindings) {
    const { id, rootPath, origin } = binding;
    const old = observed.get(id);
    if (!old) {
      if (current.has(id) || await origins.accepts(id, rootPath, true)) additions.push(binding);
      continue;
    }
    // 用户已解绑、另开或保存：不准把过期候选当作新项目，也不覆盖新登记。
    if (!sameRegistration(current.get(id), old)) continue;
    additions.push(binding);
    const parent = old.nativeRootPath;
    if (old.source !== "native" || origin?.source !== "native" || parent !== origin.nativeRootPath
      || parent !== path.dirname(old.rootPath) || parent !== path.dirname(rootPath)
      || entries.some(row => path.relative(row.rootPath, rootPath) === "")) continue;
    const baseline = origins.confirmed(id);
    if (!baseline || path.dirname(baseline.rootPath) !== parent || !await absent(old.rootPath)
      || !await origins.accepts(id, rootPath)) continue;
    try {
      const meta = path.join(rootPath, ".nomi");
      const quiet = async () => await absent(path.join(meta, "manifest-transaction.lock"))
        && await absent(path.join(meta, "removed-from-library"));
      if (!await quiet() || !(await fsp.lstat(path.join(meta, "project.json"))).isFile()
        || !(await fsp.lstat(path.join(meta, "project.backup.json"))).isFile()) continue;
      if (!await verifiedWorkspaceSnapshot(id, baseline, rootPath) || !await quiet()) continue;
      if (!baseline.nativeInstance) {
        // 不能仅凭字节认领副本。原址留过凭据且同一实例才接回，不继承整目录删除权。
        const instance = await nativeDirectoryInstanceAsync(rootPath);
        if (!instance || baseline.rootPath !== old.rootPath || counts.get(id) !== 1
          || instance !== await previousInstance(originProof(settingsRoot, id, old.rootPath))) continue;
        legacy.set(id, { id, prior: baseline, rootPath, instance });
      }
      moves.set(id, moves.has(id) ? null : rootPath);
    } catch {
      logWarn("workspace", "native-reconnect-unreadable", { projectId: id });
    }
  }
  if (moves.size) {
    const latest = await nativeOrigins(settingsRoot);
    for (const [id, root] of moves) {
      const priorMove = legacy.get(id);
      if (!root || (priorMove && priorMove.instance !== await nativeDirectoryInstanceAsync(root))
        || !await absent(observed.get(id)!.rootPath) || !await latest.accepts(id, root)
        || !latest.confirmed(id) || !isDeepStrictEqual(latest.confirmed(id), origins.confirmed(id))) moves.delete(id);
    }
  }
  return {
    additions,
    upgrades: [...legacy.values()].filter(move => moves.get(move.id) === move.rootPath),
    entries: moves.size ? entries.map(entry => {
      const rootPath = moves.get(entry.id);
      if (rootPath && legacy.has(entry.id)) {
        return { ...entry, rootPath, source: "folder" as const, nativeRootPath: undefined, missing: false };
      }
      return rootPath ? { ...entry, rootPath, missing: false } : entry;
    }) : entries,
  };
}
