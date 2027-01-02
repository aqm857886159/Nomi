// 素材文件夹（素材面收敛 2026-07-22 转正）：per-project 落盘 `.nomi/folders.json`。
// 前身是素材盒的 localStorage 私账（清缓存即丢、别的面看不见、按 projectId||'global' 分桶分裂）；
// 转正后随项目走、素材库为唯一消费者。范式照 memory/projectMemory.ts（resolver 可注入供单测）。
// 归属键 = 素材 renderUrl（素材池双源的去重身份，画布节点/落盘文件两视图通用）。
// 读写统一经 configFileStore：原子替换 + .bak 留底；读坏不当空、原件不动、拒绝下一次保存覆盖。
import fs from "node:fs";
import path from "node:path";
import { configReadFailure, readConfigFile, writeConfigFileAtomic } from "../configFileStore";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { resolveWorkspaceProjectDir } from "../workspace/workspaceRepository";

type AssetFolder = {
  id: string;
  label: string;
  order: number;
};

export type AssetFoldersState = {
  version: 1;
  folders: AssetFolder[];
  /** 素材 renderUrl → folderId（不认识的 folderId 读取时清洗掉）。 */
  assignments: Record<string, string>;
};

const EMPTY_ASSET_FOLDERS_STATE: AssetFoldersState = { version: 1, folders: [], assignments: {} };

let projectDirResolver: (projectId: string) => string | null = (projectId) =>
  resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps());

/** @internal 只给测试用 */
export function setAssetFoldersDirResolverForTests(resolver: (projectId: string) => string | null): void {
  projectDirResolver = resolver;
}

function foldersFilePath(projectId: string): string | null {
  const root = projectDirResolver(projectId);
  if (!root) return null;
  return path.join(root, ".nomi", "folders.json");
}

function isValidAssetFoldersPayload(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.folders)) return false;
  if (raw.assignments !== undefined && (!raw.assignments || typeof raw.assignments !== "object" || Array.isArray(raw.assignments))) {
    return false;
  }
  return true;
}

export function normalizeAssetFoldersState(input: unknown): AssetFoldersState {
  if (!input || typeof input !== "object") return { ...EMPTY_ASSET_FOLDERS_STATE };
  const raw = input as { folders?: unknown; assignments?: unknown };
  const folders: AssetFolder[] = Array.isArray(raw.folders)
    ? raw.folders
        .filter((folder): folder is { id: unknown; label: unknown; order?: unknown } => Boolean(folder) && typeof folder === "object")
        .map((folder, index) => ({
          id: String(folder.id ?? "").trim(),
          label: String(folder.label ?? "").trim(),
          order: Number.isFinite(Number(folder.order)) ? Number(folder.order) : index,
        }))
        .filter((folder) => folder.id && folder.label)
    : [];
  const folderIds = new Set(folders.map((folder) => folder.id));
  const assignments: Record<string, string> = {};
  if (raw.assignments && typeof raw.assignments === "object") {
    for (const [key, value] of Object.entries(raw.assignments as Record<string, unknown>)) {
      if (key && typeof value === "string" && folderIds.has(value)) assignments[key] = value;
    }
  }
  folders.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  return { version: 1, folders, assignments };
}

export type AssetFoldersGetResult = {
  ok: boolean;
  state: AssetFoldersState;
  error?: string;
  reason?: "corrupt" | "unreadable";
  filePath?: string;
};

export function getAssetFolders(payload: { projectId?: unknown }): AssetFoldersGetResult {
  const projectId = typeof payload?.projectId === "string" ? payload.projectId.trim() : "";
  if (!projectId) return { ok: false, state: { ...EMPTY_ASSET_FOLDERS_STATE }, error: "projectId required" };
  const file = foldersFilePath(projectId);
  // 项目定位不到（已删/global 桶）≠「还没建过文件夹」：前者 ok:false（迁移器据此判无家可归），
  // 后者 ok:true 空态（正常首用）。
  if (!file) return { ok: false, state: { ...EMPTY_ASSET_FOLDERS_STATE }, error: "project dir not found" };
  const outcome = readConfigFile<unknown>(file, isValidAssetFoldersPayload);
  if (outcome.status === "missing") {
    const prior = configReadFailure(file);
    if (prior) {
      return {
        ok: false,
        state: { ...EMPTY_ASSET_FOLDERS_STATE },
        error: `asset_folders_${prior.reason}: ${prior.message}`,
        reason: prior.reason === "corrupt" ? "corrupt" : "unreadable",
        filePath: file,
      };
    }
    return { ok: true, state: { ...EMPTY_ASSET_FOLDERS_STATE } };
  }
  if (outcome.status === "failed") {
    // 坏文件绝不当成空态：原文件留在原地不动，写禁令已登记在 configFileStore，防止下次保存盖掉它。
    return {
      ok: false,
      state: { ...EMPTY_ASSET_FOLDERS_STATE },
      error: `asset_folders_${outcome.reason}: ${outcome.message}`,
      reason: outcome.reason === "corrupt" ? "corrupt" : "unreadable",
      filePath: file,
    };
  }
  return { ok: true, state: normalizeAssetFoldersState(outcome.value) };
}

export function saveAssetFolders(payload: { projectId?: unknown; state?: unknown }): { ok: boolean; state: AssetFoldersState; error?: string } {
  const projectId = typeof payload?.projectId === "string" ? payload.projectId.trim() : "";
  if (!projectId) return { ok: false, state: { ...EMPTY_ASSET_FOLDERS_STATE }, error: "projectId required" };
  const file = foldersFilePath(projectId);
  if (!file) return { ok: false, state: { ...EMPTY_ASSET_FOLDERS_STATE }, error: "project dir not found" };
  const state = normalizeAssetFoldersState(payload?.state);
  try {
    // 即使之前没读过就直接保存，只要盘上已有损坏/不可读文件，也先验一次登记写禁令，绝不静默覆盖。
    if (!configReadFailure(file) && fs.existsSync(file)) {
      readConfigFile<unknown>(file, isValidAssetFoldersPayload);
    }
    writeConfigFileAtomic(file, state);
    return { ok: true, state };
  } catch (error) {
    return { ok: false, state, error: error instanceof Error ? error.message : String(error) };
  }
}
