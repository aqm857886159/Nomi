import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { assertProjectAgentBinding, sameProjectAgentBinding, type ProjectBinding } from "../shared/projectBinding";
import type { WorkspaceReadRecord } from "./workspaceProjectSummary";
import { findRegisteredWorkspaceRootAsync } from "./workspaceRegistry";
import { hasWorkspaceReadTarget, openedWorkspaceDirectoryInstance } from "./workspaceSyncBaseline";
import { getSettingsRoot } from "../settings/settingsRoot";
import { readSettledWorkspaceIdentity, withWorkspaceManifestStagedMutation } from "./workspaceManifest";
import { logWarn } from "../logging/logger";
import type { WorkspaceManifestLockOptions } from "./workspaceManifestLock";
import { WorkspaceProjectIdentityUnavailableError, type WorkspaceProjectRecordV2 } from "./workspaceTypes";

export { WorkspaceProjectIdentityUnavailableError } from "./workspaceTypes";

type IdentityCompleteWorkspaceRecord = WorkspaceProjectRecordV2 & {
  immutableProjectUuid: string;
  projectGeneration: number;
};

export type WorkspaceProjectIdentity = {
  projectId: string;
  immutableProjectUuid: string;
  projectGeneration: number;
  canonicalRootPath: string;
  canonicalRootDigest: string;
};

export type EnsureWorkspaceProjectIdentityOptions = {
  randomUuid?: () => string;
  lockOptions?: WorkspaceManifestLockOptions;
  /** 同步基线所在的设置根；默认 getSettingsRoot()（测试传临时目录）。 */
  settingsRoot?: string;
};

function identityUnavailable(message: string, cause?: unknown): WorkspaceProjectIdentityUnavailableError {
  return new WorkspaceProjectIdentityUnavailableError(message, cause === undefined ? undefined : { cause });
}

function digestCanonicalRoot(canonicalRootPath: string): string {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalRootPath)).digest("hex");
}

function requireCompleteOrLegacy(record: WorkspaceProjectRecordV2): IdentityCompleteWorkspaceRecord | null {
  const hasUuid = typeof record.immutableProjectUuid === "string" && record.immutableProjectUuid.length > 0;
  const hasGeneration = Number.isSafeInteger(record.projectGeneration) && (record.projectGeneration ?? 0) > 0;
  if (hasUuid !== hasGeneration) {
    throw identityUnavailable("Workspace project identity is only partially present");
  }
  return hasUuid && hasGeneration ? (record as IdentityCompleteWorkspaceRecord) : null;
}

function projectIdentity(record: IdentityCompleteWorkspaceRecord, canonicalRootPath: string): WorkspaceProjectIdentity {
  return {
    projectId: record.id,
    immutableProjectUuid: record.immutableProjectUuid,
    projectGeneration: record.projectGeneration,
    canonicalRootPath,
    canonicalRootDigest: digestCanonicalRoot(canonicalRootPath),
  };
}

/**
 * 身份已经落定时的无锁读（判据在 workspaceManifest.readSettledWorkspaceIdentity，与加锁路径同一个 sameCompleteIdentity）。
 * 打开项目每次都要问两遍身份（提交画布读面、打开右侧 Agent）；以前每问一遍都走一次加锁写事务
 * （锁主人文件 + 候选目录 + 锁改名 + 释放，各一次 fsync），读路径在写盘。落定了就不拿锁、不写盘；没落定回加锁路径。
 */
function readSettledWorkspaceProjectIdentity(actualRootPath: string): WorkspaceProjectIdentity | null {
  let canonicalRootPath: string;
  try {
    canonicalRootPath = fs.realpathSync(actualRootPath);
  } catch {
    return null;
  }
  const settled = readSettledWorkspaceIdentity(canonicalRootPath);
  if (!settled) return null;
  return {
    projectId: settled.id,
    immutableProjectUuid: settled.immutableProjectUuid,
    projectGeneration: settled.projectGeneration,
    canonicalRootPath,
    canonicalRootDigest: digestCanonicalRoot(canonicalRootPath),
  };
}

type OpenedWorkspace = Readonly<{ projectId: string; rootPath: string } & (
  | { binding: ProjectBinding; instance?: string }
  | { instance: string }
)>;

function openedWorkspace(projectId: string, opened: unknown): OpenedWorkspace | null {
  if (!opened || typeof opened !== "object" || Array.isArray(opened)) return null;
  const { id, lastKnownRootPath: rootPath, immutableProjectUuid, projectGeneration, nativeDirectoryInstance: instance } = opened as Partial<WorkspaceReadRecord>;
  if (id !== projectId || typeof rootPath !== "string" || path.resolve(rootPath) !== rootPath) return null;
  if (immutableProjectUuid === undefined && projectGeneration === undefined) {
    return typeof instance === "string" && instance ? { projectId, rootPath, instance } : null;
  }
  if (typeof immutableProjectUuid !== "string" || typeof projectGeneration !== "number") return null;
  const binding = { projectId, immutableProjectUuid, projectGeneration };
  try {
    assertProjectAgentBinding(binding);
    return { projectId, rootPath, binding, ...(instance ? { instance } : {}) };
  } catch {
    return null;
  }
}

async function checkOpenedRoot(settingsRoot: string, expected: OpenedWorkspace): Promise<void> {
  const { projectId, rootPath } = expected;
  let observed: string | undefined;
  if (await findRegisteredWorkspaceRootAsync(settingsRoot, projectId) !== rootPath
    || !await hasWorkspaceReadTarget(settingsRoot, projectId, rootPath, value => { observed = value; })
    || ("instance" in expected && (observed ?? await openedWorkspaceDirectoryInstance(rootPath)) !== expected.instance)) {
    throw identityUnavailable("Workspace project directory changed while opening");
  }
}

/** 只留这次主进程读到的标量。没有原件证据时仍可读，不能借提交按同号重找一份来补身份。 */
export function prepareOpenedWorkspaceIdentity(projectId: string, opened: unknown): () => Promise<WorkspaceProjectIdentity> {
  const expected = openedWorkspace(projectId, opened);
  return async () => {
    if (!expected) throw identityUnavailable("Workspace project opening has no verified identity");
    try {
      const settingsRoot = getSettingsRoot();
      await checkOpenedRoot(settingsRoot, expected);
      return await ensureWorkspaceProjectIdentity(expected.rootPath, { settingsRoot, expected });
    } catch (error) {
      if (error instanceof WorkspaceProjectIdentityUnavailableError) throw error;
      throw identityUnavailable("Workspace project opening could not be verified", error);
    }
  };
}

export async function ensureWorkspaceProjectIdentity(
  actualRootPath: string,
  options: EnsureWorkspaceProjectIdentityOptions & { expected?: OpenedWorkspace } = {},
): Promise<WorkspaceProjectIdentity> {
  const { expected } = options;
  const settled = readSettledWorkspaceProjectIdentity(actualRootPath);
  if (settled) {
    if (expected && (!("binding" in expected) || !sameProjectAgentBinding(expected.binding, settled))) {
      throw identityUnavailable("Workspace project identity changed while opening");
    }
    return settled;
  }
  let settingsRoot: string | undefined;
  try {
    settingsRoot = options.settingsRoot ?? getSettingsRoot();
  } catch (error) {
    logWarn("workspace", "sync-baseline-settings-unavailable", {}, error);
  }
  try {
    const openedRoot = expected && await fs.promises.realpath(expected.rootPath);
    const verify = settingsRoot && expected ? checkOpenedRoot.bind(null, settingsRoot, expected) : undefined;
    const identity = await withWorkspaceManifestStagedMutation<WorkspaceProjectIdentity>(
      actualRootPath,
      (context) => {
        if (!context.current || !context.currentRaw) {
          throw identityUnavailable("Workspace project manifest is unavailable");
        }

        const mainIdentity = requireCompleteOrLegacy(context.current);
        // 老档等锁期间不应已有另一身份。这里只暂存，目录实例在 beforeCommit 核准后才写盘。
        if (expected && (context.current.id !== expected.projectId || context.canonicalRootPath !== openedRoot
          || ("binding" in expected
            ? !mainIdentity || !sameProjectAgentBinding(expected.binding, projectIdentity(mainIdentity, context.canonicalRootPath))
            : mainIdentity !== null))) {
          throw identityUnavailable("Workspace project identity changed while opening");
        }
        const backupIdentity = context.currentBackup ? requireCompleteOrLegacy(context.currentBackup) : null;

        if (mainIdentity) {
          if (!backupIdentity && !context.backupDamaged) {
            context.replaceBackup({
              ...(context.currentBackupRaw ?? context.currentRaw),
              immutableProjectUuid: mainIdentity.immutableProjectUuid,
              projectGeneration: mainIdentity.projectGeneration,
            });
          }
          return projectIdentity(mainIdentity, context.canonicalRootPath);
        }

        const selectedIdentity = backupIdentity ?? {
          ...context.current,
          immutableProjectUuid: (options.randomUuid ?? (() => crypto.randomUUID()))(),
          projectGeneration: 1,
        };
        if (!backupIdentity && !context.backupDamaged) {
          context.replaceBackup({
            ...(context.currentBackupRaw ?? context.currentRaw),
            immutableProjectUuid: selectedIdentity.immutableProjectUuid,
            projectGeneration: selectedIdentity.projectGeneration,
          });
        }
        const persisted = context.replace({
          ...context.currentRaw,
          immutableProjectUuid: selectedIdentity.immutableProjectUuid,
          projectGeneration: selectedIdentity.projectGeneration,
        });
        const persistedComplete = requireCompleteOrLegacy(persisted);
        if (
          !persistedComplete ||
          persistedComplete.immutableProjectUuid !== selectedIdentity.immutableProjectUuid ||
          persistedComplete.projectGeneration !== selectedIdentity.projectGeneration
        ) {
          throw identityUnavailable("Workspace project identity did not persist atomically");
        }
        return projectIdentity(persistedComplete, context.canonicalRootPath);
      },
      options.lockOptions,
      { localizeEmbeddedMedia: false, allowDamagedBackup: true,
        sync: settingsRoot ? { settingsRoot, rootPath: actualRootPath, kind: "identity", beforeCommit: verify } : undefined },
      expected ? async canonicalRoot => {
        if (canonicalRoot !== openedRoot) throw identityUnavailable("Workspace project root changed while opening");
        await verify?.();
      } : undefined,
    );
    if (verify) await verify();
    if (expected && await fs.promises.realpath(expected.rootPath) !== identity.canonicalRootPath) {
      throw identityUnavailable("Workspace project root changed while opening");
    }
    return identity;
  } catch (error) {
    if (error instanceof WorkspaceProjectIdentityUnavailableError) throw error;
    throw identityUnavailable("Workspace project identity could not be completed", error);
  }
}
