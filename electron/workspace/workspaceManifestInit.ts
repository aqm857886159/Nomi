import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { workspaceNomiDir, workspaceAssetsGeneratedDir, workspaceAssetsImportedDir, workspaceExportsDir } from "./workspacePaths";

import type { WorkspaceManifestMutationContext } from "./workspaceManifest";
import type { WorkspaceProjectRecordV2 } from "./workspaceTypes";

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

type ManifestIdentityView =
  | { state: "none" }
  | { state: "partial" }
  | { state: "complete"; immutableProjectUuid: string; projectGeneration: number };

function workspaceId(): string {
  return `workspace-${crypto.randomUUID()}`;
}

export function applyInitializeWorkspace(
  context: WorkspaceManifestMutationContext,
  rootPath: string,
  input: InitializeWorkspaceInput,
  readIdentity: (record: Record<string, unknown> | null) => ManifestIdentityView,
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
