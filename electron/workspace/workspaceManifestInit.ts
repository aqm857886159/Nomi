import crypto from "node:crypto";
import type { BigIntStats } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { sameFileIdentity } from "../fileIdentity";
import {
  workspaceNomiDir, workspaceAssetsGeneratedDir, workspaceAssetsImportedDir, workspaceExportsDir,
  workspaceProjectFile, workspaceProjectBackupFile,
} from "./workspacePaths";

import type { WorkspaceManifestMutationContext, withWorkspaceManifestStagedMutation } from "./workspaceManifest";
import { WorkspaceProjectIdentityUnavailableError, type ManifestIdentity, type WorkspaceProjectRecordV2 } from "./workspaceTypes";

export function workspaceSubdirs(canonicalRootPath: string): string[] {
  return [
    workspaceNomiDir(canonicalRootPath),
    workspaceAssetsGeneratedDir(canonicalRootPath),
    workspaceAssetsImportedDir(canonicalRootPath),
    workspaceExportsDir(canonicalRootPath),
  ];
}

export async function ensureWorkspaceFoldersAsync(rootPath: string): Promise<void> {
  const resolvedRootPath = path.resolve(rootPath);
  await fsp.mkdir(resolvedRootPath, { recursive: true });
  const canonicalRootPath = await fsp.realpath(resolvedRootPath);
  await Promise.all(workspaceSubdirs(canonicalRootPath).map((dir) => fsp.mkdir(dir, { recursive: true })));
}

export type InitializeWorkspaceInput = {
  /** 内部调用方仅可在锁内确认为全新时取目录身份，不序列化。 */
  onFresh?: () => void;
  id?: string;
  name?: string;
  seedKey?: string;
  autoName?: boolean;
  draft?: boolean;
  payload?: unknown;
};

type RecordInput = {
  id?: unknown;
  name?: unknown;
  seedKey?: unknown;
  autoName?: unknown;
  draft?: unknown;
  payload?: unknown;
};

function asRecordInput(input: unknown): RecordInput {
  return input && typeof input === "object" ? (input as RecordInput) : { payload: input };
}

function inputName(input: unknown): string | undefined {
  const value = asRecordInput(input).name;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function inputPayload(input: unknown): unknown {
  const objectInput = asRecordInput(input);
  return Object.prototype.hasOwnProperty.call(objectInput, "payload") ? objectInput.payload : input;
}

export function workspaceCreateInitInput(recordInput: unknown): InitializeWorkspaceInput {
  const raw = asRecordInput(recordInput);
  const name = inputName(raw);
  return {
    ...(typeof raw.id === "string" && raw.id.trim() ? { id: raw.id.trim() } : {}),
    name,
    ...(raw.autoName === true && name ? { autoName: true } : {}),
    ...(typeof raw.seedKey === "string" && raw.seedKey.trim() ? { seedKey: raw.seedKey.trim() } : {}),
    ...(raw.draft === true ? { draft: true } : {}),
    payload: inputPayload(recordInput),
  };
}

type ReadIdentity = (record: Record<string, unknown> | null) => ManifestIdentity;

function workspaceId(): string {
  return `workspace-${crypto.randomUUID()}`;
}

export function applyInitializeWorkspace(
  context: WorkspaceManifestMutationContext,
  rootPath: string,
  input: InitializeWorkspaceInput,
  readIdentity: ReadIdentity,
): WorkspaceProjectRecordV2 {
  if (context.current && context.currentRaw) {
    const mainIdentity = readIdentity(context.currentRaw as Record<string, unknown>);
    const backupIdentity = readIdentity(context.currentBackupRaw as Record<string, unknown> | null);
    if (mainIdentity.state === "none" && backupIdentity.state === "complete") {
      return context.replace(context.currentRaw as Record<string, unknown>);
    }
    if (!context.currentBackupRaw) {
      context.replaceBackup(context.currentRaw as Record<string, unknown>);
    } else if (mainIdentity.state === "complete" && backupIdentity.state === "none") {
      context.replaceBackup({
        ...context.currentBackupRaw,
        immutableProjectUuid: mainIdentity.immutableProjectUuid,
        projectGeneration: mainIdentity.projectGeneration,
      });
    }
    return context.current;
  }

  if (context.currentBackup && context.currentBackupRaw) {
    const requestedId = input.id?.trim();
    if (requestedId && requestedId !== context.currentBackup.id) {
      throw new Error("Staged workspace backup belongs to a different project");
    }
    const backupIdentity = readIdentity(context.currentBackupRaw as Record<string, unknown>);
    const staged: Record<string, unknown> =
      backupIdentity.state === "complete"
        ? { ...context.currentBackupRaw }
        : {
            ...context.currentBackupRaw,
            immutableProjectUuid: crypto.randomUUID(),
            projectGeneration: 1,
          };
    if (backupIdentity.state !== "complete") context.replaceBackup(staged);
    return context.replace(staged);
  }

  input.onFresh?.();
  const now = Date.now();
  const candidate = {
    id: input.id?.trim() || workspaceId(),
    name: input.name?.trim() || path.basename(context.canonicalRootPath) || "Untitled Workspace",
    version: 2,
    createdAt: now,
    updatedAt: now,
    savedAt: now,
    revision: 0,
    immutableProjectUuid: crypto.randomUUID(),
    projectGeneration: 1,
    // This remains a user-facing locator only. Locking and identity always use
    // context.canonicalRootPath and never trust this persisted hint.
    lastKnownRootPath: path.resolve(rootPath),
    ...(input.seedKey?.trim() ? { seedKey: input.seedKey.trim() } : {}),
    ...(input.autoName ? { autoName: true } : {}),
    ...(input.draft === true ? { draft: true } : {}),
    payload: input.payload,
  } satisfies WorkspaceProjectRecordV2;
  context.replaceBackup(candidate);
  return context.replace(candidate);
}

/** 只用清单模块的事务和身份判据，不从这里反向加载清单模块。 */
export function createAsyncWorkspaceInitializers(
  mutate: typeof withWorkspaceManifestStagedMutation,
  readIdentity: ReadIdentity,
) {
  async function initializeWorkspaceAsync(
    rootPath: string,
    input: InitializeWorkspaceInput = {},
  ): Promise<WorkspaceProjectRecordV2> {
    await ensureWorkspaceFoldersAsync(rootPath);
    return mutate(rootPath, (context) => applyInitializeWorkspace(context, rootPath, input, readIdentity));
  }

  /** 仅供已经独占的空白工作区。锁内预读之前再次排除旧文件（包括 JSON null），不采纳或修复已有项目。 */
  async function initializeFreshWorkspaceAsync(
    rootPath: string,
    expectedRoot: BigIntStats,
    input: InitializeWorkspaceInput,
    destination = rootPath,
  ) {
    async function requireUnused(root: string) {
      const existing = [workspaceProjectFile(root), workspaceProjectBackupFile(root), path.join(root, "project.json")];
      const [found, nomi, ...files] = await Promise.all([root, workspaceNomiDir(root), ...existing].map(file =>
        fsp.lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return undefined;
        })));
      if (path.relative(rootPath, root) || !found?.isDirectory() || !sameFileIdentity(expectedRoot, found) ||
        (nomi && !nomi.isDirectory()) || files.some(Boolean)) {
        throw new WorkspaceProjectIdentityUnavailableError("Workspace is no longer a new folder");
      }
    }
    await requireUnused(await fsp.realpath(rootPath));
    await ensureWorkspaceFoldersAsync(rootPath);
    return mutate<{ record: WorkspaceProjectRecordV2; contentHash: string }>(rootPath, (context) => {
      if (context.current || context.currentBackup) throw new WorkspaceProjectIdentityUnavailableError("Workspace already exists");
      // 只有定位提示记录最终位置；读写、身份核验和锁都使用实际暂存目录。
      const record = applyInitializeWorkspace(context, destination, input, readIdentity);
      const contentHash = context.manifestContentHash();
      if (!contentHash) throw new WorkspaceProjectIdentityUnavailableError("Missing initial manifest content hash");
      return { record, contentHash };
    }, {}, { localizeEmbeddedMedia: false }, requireUnused);
  }

  return { initializeWorkspaceAsync, initializeFreshWorkspaceAsync };
}
