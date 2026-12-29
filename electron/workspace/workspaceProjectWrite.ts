import crypto from "node:crypto";
import fs from "node:fs";
import { writeJsonBytesAtomicAsync } from "../jsonFile";
import { workspaceProjectFile, workspaceProjectOriginalFile } from "./workspacePaths";
import type { ProjectContentCommand, ProjectRenameCommand, ProjectRenameReceipt, ProjectSaveCommand } from "../shared/contracts/projectSave";
import { ProjectNameConflictError } from "../shared/contracts/projectSaveFailure";
import { sameProjectAgentBinding } from "../shared/projectBinding";
import { projectNameAfterSave } from "../shared/projectNaming";
import { withSavedViewports } from "../shared/canvas/canvasViewports";
import { keepUnreplayedDialogue, withShotDialogueInPrompt } from "../shared/canvas/shotDialogueInPrompt";
import { WorkspaceImageWrite } from "./workspaceEmbeddedImages";
import type { WorkspaceManifestMutationContext } from "./workspaceManifest";
import { normalizeWorkspaceProjectRecord, type WorkspaceProjectRecordV2 } from "./workspaceTypes";

/** @internal 测试按真实备份轮换边界推进。 */
export const WORKSPACE_BACKUP_ROTATE_INTERVAL_MS = 5 * 60_000;
/** @internal 测试按真实备份轮换边界推进。 */
export const WORKSPACE_BACKUP_ROTATE_REVISIONS = 20;

// 内部节点交回等仍用锁内回调。它从不经过 IPC，也不能作为外来保存命令解析。
export type WorkspaceWrite = ProjectSaveCommand | {
  kind: "update";
  intent: "content" | "viewports";
  change: (current: WorkspaceProjectRecordV2) => { payload: unknown } | null;
  beforeWrite?: (rootPath: string) => Promise<void>;
};

export type WorkspaceWriteResult = {
  existing: WorkspaceProjectRecordV2;
  written: WorkspaceProjectRecordV2 | null;
  keptDialogue?: boolean;
  receipt?: ProjectRenameReceipt;
};

// 仅供同一进程对照撤销命令。能否写入仍以锁内原始字节与已确认登记为准。
export type RenameTicket = Pick<ProjectRenameReceipt, "operationId" | "previousName" | "revision" | "fingerprint">;

function renameTarget(original: RenameTicket | undefined, command: ProjectRenameCommand, current: WorkspaceProjectRecordV2): string {
  const previous = current.name.trim();
  if (previous !== command.expectedName.trim()) throw new ProjectNameConflictError(current.name);
  const name = command.nextName.trim();
  const undo = command.undoOf;
  if (undo) {
    if (!original || original.operationId !== undo.operationId || undo.operationId === command.operationId
      || original.revision !== undo.revision || undo.revision !== current.revision
      || original.fingerprint !== undo.fingerprint
      || original.previousName.trim() !== name) throw new Error("project_binding_stale");
  }
  return name;
}

/**
 * 渲染层读出「盘上这份里有这一版认不出的内容」时随记录带来 keepOriginal（按域分列）：
 * 第一次覆盖之前把盘上的原字节为每个域各另存一份。名字由原因和那部分内容决定，已经留过就不再写。
 * 写不成就抛，这次不覆盖项目文件。
 */
export async function keepOriginalProjectFile(rootPath: string, keepOriginal: ProjectContentCommand["keepOriginal"]): Promise<void> {
  if (!keepOriginal?.length) return;
  let originalBytes: Buffer | null = null;
  for (const item of keepOriginal) {
    const contentHash = crypto.createHash("sha256").update(item.content).digest("hex").slice(0, 12);
    const target = workspaceProjectOriginalFile(rootPath, item.reason, contentHash);
    try {
      if ((await fs.promises.stat(target)).size > 0) continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
    originalBytes ??= await fs.promises.readFile(workspaceProjectFile(rootPath));
    await writeJsonBytesAtomicAsync(target, originalBytes);
  }
}

function rotateBackup(context: WorkspaceManifestMutationContext, existing: WorkspaceProjectRecordV2, now: number): void {
  const backup = context.currentBackup;
  const needsIdentityBackfill = Boolean(
    !existing.immutableProjectUuid &&
    backup?.immutableProjectUuid &&
    backup.projectGeneration,
  );
  const backupMissingIdentity = Boolean(
    existing.immutableProjectUuid &&
    (!backup?.immutableProjectUuid || !backup.projectGeneration),
  );
  const shouldRotateBackup =
    !backup ||
    needsIdentityBackfill ||
    backupMissingIdentity ||
    existing.revision === 0 ||
    now - (backup.savedAt ?? 0) >= WORKSPACE_BACKUP_ROTATE_INTERVAL_MS ||
    existing.revision - backup.revision >= WORKSPACE_BACKUP_ROTATE_REVISIONS;
  if (shouldRotateBackup) {
    const backupCandidate = needsIdentityBackfill
      ? {
          ...(context.currentRaw ?? existing),
          immutableProjectUuid: backup!.immutableProjectUuid,
          projectGeneration: backup!.projectGeneration,
        }
      : (context.currentRaw ?? existing);
    context.replaceBackup(backupCandidate);
  }
}

export function stageWorkspaceWrite(
  context: WorkspaceManifestMutationContext, projectId: string, rootPath: string, command: WorkspaceWrite, ticket?: RenameTicket,
): WorkspaceWriteResult | WorkspaceImageWrite<WorkspaceWriteResult> | null {
  const existing = context.current;
  if (!existing || existing.id !== projectId) return null;
  if ("expectedBinding" in command && command.expectedBinding && !sameProjectAgentBinding(command.expectedBinding, {
    projectId, immutableProjectUuid: existing.immutableProjectUuid ?? "", projectGeneration: existing.projectGeneration ?? 0,
  })) throw new Error("project_binding_stale");

  if (command.kind === "rename") {
    if (command.expectedInstance !== undefined && (existing.immutableProjectUuid || context.currentBackup?.immutableProjectUuid)) {
      throw new Error("project_binding_stale");
    }
    const name = renameTarget(ticket, command, existing);
    const now = Date.now();
    rotateBackup(context, existing, now);
    // replace 从原件合并。这里不传正文、目录、事件游标和兼容字段，不触发媒体处理。
    const written = context.replace({
      name, draft: undefined, autoName: undefined, revision: existing.revision + 1, updatedAt: now, savedAt: now,
    });
    const fingerprint = context.manifestContentHash();
    if (!fingerprint) throw new Error("project_binding_stale");
    return {
      existing, written,
      receipt: {
        kind: "rename", id: projectId, operationId: command.operationId, parentRevision: existing.revision,
        revision: written.revision, previousName: existing.name, name: written.name,
        updatedAt: written.updatedAt, savedAt: written.savedAt, fingerprint, lastKnownRootPath: rootPath,
        ...(command.expectedBinding !== undefined
          ? { expectedBinding: command.expectedBinding, ...(command.expectedRootInstance ? { expectedRootInstance: command.expectedRootInstance } : {}) }
          : { expectedInstance: command.expectedInstance }),
      },
    };
  }

  if (command.kind === "content" && command.baseRevision !== existing.revision) throw new Error("project_binding_stale");
  // 要改内容的人看到的和读出来的一样；只存视角时盘上内容原样不动。
  const current = withShotDialogueInPrompt(existing);
  const change = command.kind === "update" ? command.change(current) : command;
  if (change === null) return { written: null, existing };
  if ((command.kind === "update" ? command.intent : command.kind) === "viewports") {
    const merged = withSavedViewports({ payload: context.currentRaw?.payload }, change.payload);
    return { written: context.replace({ payload: merged.payload }), existing };
  }
  const now = Date.now();
  // 正文保存和后台交图都可能带回未重放的读件。保留旧台词，回执仍给调用者可见的内容。
  const payload = current === existing ? change.payload : keepUnreplayedDialogue(existing.payload, change.payload);
  const naming = projectNameAfterSave(existing, payload);
  const next = normalizeWorkspaceProjectRecord({
    ...existing,
    draft: undefined,
    name: naming.name,
    autoName: naming.autoName,
    updatedAt: now,
    savedAt: now,
    revision: existing.revision + 1,
    payload,
    lastKnownRootPath: rootPath,
  });
  rotateBackup(context, existing, now);
  return new WorkspaceImageWrite(projectId, payload, (images) => ({
    written: context.replace(next, images), existing, keptDialogue: payload !== change.payload,
  }));
}
