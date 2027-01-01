import { ipcMain } from "electron";
import fs from "node:fs";
import { assertTrustedSender } from "../ipcSenderGuard";
import { getSettingsRoot } from "../settings/settingsRoot";
import pLimit from "p-limit";
import type { WorkspaceOpenInspection, WorkspaceSyncInspection } from "../shared/workspaceSyncContracts";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { findRegisteredWorkspaceRootAsync, listRegisteredWorkspaceRootsAsync } from "./workspaceRegistry";
import type { RecoveryItem } from "./workspaceRegistryRecovery";
import { inspectWorkspaceSync } from "./workspaceSync";
import { openWorkspaceConflict } from "../projects/repository";
import {
  type WorkspaceSyncBaseline,
  batchWorkspaceSyncReader,
  matchesLocalPublication,
  nativeDirectoryInstanceAsync,
  readWorkspaceSyncBaseline,
  readWorkspaceSyncBaselineAsync,
  writeWorkspaceSyncBaselineAsync,
} from "./workspaceSyncBaseline";

type InspectionPurpose = "library" | "registration";

/** 批量检查同时在飞的项目数。每个项目内部还有素材探测（workspaceSync 里另有进程级上限）。 */
export const SYNC_INSPECT_BATCH_CONCURRENCY = 2;

async function requireProjectDirectory(rootPath: string) {
  const exists = await fs.promises.stat(rootPath).then((stat) => stat.isDirectory(), () => false);
  if (!exists) throw new Error("Project folder is unavailable");
}

function registrationChanged(initial: WorkspaceSyncBaseline | null, latest: WorkspaceSyncBaseline) {
  return !initial || latest.contentHash !== initial.contentHash || latest.pending?.contentHash !== initial.pending?.contentHash;
}

function confirmedInspection(inspection: WorkspaceSyncInspection): WorkspaceSyncInspection {
  return { ...inspection, status: inspection.missingAssetCount ? "missing-assets" : "ready" };
}

// 项目库的提示可以认本机上次发布。采纳、重新登记和另有冲突副本时不能借它消除外改。
function canCheckLocalPublication(purpose: InspectionPurpose, adopt: boolean, inspection: WorkspaceSyncInspection) {
  return purpose === "library" && !adopt && inspection.status === "external-change" && !inspection.syncConflictIds?.length;
}

/** 「仅加入」只认弹框指出的那份差异。检查期间换了登记、正文或另有冲突副本，都留给点卡时处理。 */
export async function adoptConfirmedFolder(item: RecoveryItem): Promise<void> {
  const { id, rootPath, changedVersion, previousRoot } = item;
  if (!changedVersion || previousRoot) return;
  const settingsRoot = getSettingsRoot();
  const inspected = { rootPath, ...changedVersion.previous };
  const check = await inspectWorkspaceSync(rootPath, id, inspected);
  if (check.status !== "external-change" || check.observedRevision === null || check.contentHash !== changedVersion.selectedHash
    || check.syncConflictIds?.length || await findRegisteredWorkspaceRootAsync(settingsRoot, id) !== rootPath) return;
  await writeWorkspaceSyncBaselineAsync(settingsRoot, id,
    { rootPath, revision: check.observedRevision, contentHash: check.contentHash }, { inspected });
}

/**
 * 查一个项目的同步状态；单个「重新检查」与批量共用这一份（含「首次检查记下基线 / 用户确认时采纳新版本」）。
 */
async function inspectProjectSync(
  settingsRoot: string,
  id: string,
  rootPath: string,
  intent: "inspect" | "open" | "adopt",
  purpose: InspectionPurpose = "registration",
  inspect: typeof inspectWorkspaceSync = inspectWorkspaceSync,
  initial?: ReturnType<typeof readWorkspaceSyncBaselineAsync>,
): Promise<WorkspaceOpenInspection> {
  const adopt = intent === "adopt";
  const read = () => readWorkspaceSyncBaseline(settingsRoot, id, rootPath, "registered");
  const baseline = initial ? await initial : intent === "open" ? await readWorkspaceSyncBaselineAsync(settingsRoot, id, rootPath) : read();
  const unavailable = () => new Error("Workspace sync registration unavailable");
  const recheck = (fallback: NonNullable<typeof baseline> | null) => inspect(rootPath, id, () => {
    const latest = read();
    if (latest === undefined && !fallback) throw unavailable();
    return latest ?? fallback;
  });
  // 只在首次登记时绑定检查前的目录。写入口会复核实例，不能给旧表用当前副本追补授权。
  const nativeInstance = baseline === null && intent !== "open" ? await nativeDirectoryInstanceAsync(rootPath) : undefined;
  const inspection = await inspect(rootPath, id, baseline ?? undefined);
  if (intent === "open" && inspection.status === "corrupt-manifest" && !inspection.manifestExists && !inspection.backupExists) {
    // 清单和备份都不在，目录仍可能在。只要目录还在，就交给打开流程诊断。
    await requireProjectDirectory(rootPath);
  }
  if (inspection.observedRevision === null || !inspection.contentHash) return inspection;
  if (intent === "open" && !baseline) {
    // 无凭据时素材检查不核对项目 id。只读快照，不走可能迁移或修复项目的完整加载。
    const snapshot = await readWorkspaceManifestSnapshotAsync(rootPath);
    if (snapshot?.id !== id || (await findRegisteredWorkspaceRootAsync(settingsRoot, id)) !== rootPath) throw unavailable();
    const latest = read();
    if (latest) return recheck(latest);
    const unknown = { status: "registration-unknown" as const, projectId: id, rootPath };
    return latest === undefined ? { ...unknown, registrationUnavailable: true } : unknown;
  }
  // 表不可用不等于首次打开。保留缺件/损坏结果，正常清单不授予同步就绪标记。
  if (baseline === undefined) {
    if (inspection.status === "missing-assets") return inspection;
    throw unavailable();
  }
  const current = { rootPath, revision: inspection.observedRevision, contentHash: inspection.contentHash };
  if (!baseline || inspection.status === "external-change") {
    const latest = read();
    if (latest === undefined) {
      if (baseline && !adopt) return inspection;
      throw unavailable();
    }
    if (latest) {
      if (latest.revision === current.revision && latest.contentHash === current.contentHash) return confirmedInspection(inspection);
      if (registrationChanged(baseline, latest)) return recheck(latest);
      if (canCheckLocalPublication(purpose, adopt, inspection)
        && await matchesLocalPublication(settingsRoot, id, { from: latest, to: current },
          async () => await findRegisteredWorkspaceRootAsync(settingsRoot, id) === rootPath)) {
        return confirmedInspection(inspection);
      }
    }
  }
  // 点卡只读。首登和补记由原有后台检查处理，这里只有明确的「重新检查」可以采纳。
  if (intent === "open") return inspection;
  const repair = baseline && current.contentHash !== baseline.contentHash
    && (inspection.status === "ready" || inspection.status === "missing-assets");
  if (baseline && !adopt && !repair) return inspection;
  const written = await writeWorkspaceSyncBaselineAsync(settingsRoot, id,
    nativeInstance ? { ...current, nativeInstance } : current, { inspected: baseline });
  if (adopt && !written) throw unavailable();
  // 首登或采纳成功后，复读即使暂时读不到表，也只能认刚写成的版本。
  return written && repair && !adopt ? inspection : recheck(written ? current : null);
}

/**
 * 项目库卡片的批量状态检查：限并发地逐个查，查不了的（没登记 / 文件夹没了 / 读失败）返回 null——
 * 卡片据此「不显示徽标」，而不是显示一个错的状态。结果以 id 为键一次性回给渲染层。
 */
export async function inspectProjectsSyncBatch(
  settingsRoot: string,
  projectIds: readonly string[],
  deps: {
    rootPathOf: (projectId: string) => string | null;
    inspect?: typeof inspectWorkspaceSync;
    concurrency?: number;
    /** 重选同一目录的另一种拼写只核对原登记，不借机首登或补记。 */
    readOnly?: boolean;
    /** 仅项目库显示和普通打开。重选目录、采纳和其他登记检查不读取临时发布线索。 */
    libraryView?: true;
  },
): Promise<Record<string, WorkspaceSyncInspection | null>> {
  const limit = pLimit(deps.concurrency ?? SYNC_INSPECT_BATCH_CONCURRENCY);
  const initial = batchWorkspaceSyncReader(settingsRoot);
  const ids = [...new Set(projectIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const entries = await Promise.all(
    ids.map((id) =>
      limit(async (): Promise<readonly [string, WorkspaceSyncInspection | null]> => {
        const rootPath = deps.rootPathOf(id);
        if (!rootPath) return [id, null];
        try {
          const result = await inspectProjectSync(settingsRoot, id, rootPath, deps.readOnly ? "open" : "inspect",
            deps.libraryView ? "library" : "registration", deps.inspect, initial(id, rootPath));
          return [id, result.status === "registration-unknown" ? null : result];
        } catch {
          return [id, null];
        }
      }),
    ),
  );
  return Object.fromEntries(entries);
}

export function registerWorkspaceSyncIpc(): void {
  ipcMain.handle("nomi:workspace:sync-inspect", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const id = typeof payload === "object" && payload !== null
      ? String((payload as { projectId?: unknown }).projectId || "").trim()
      : String(payload || "").trim();
    const adopt = typeof payload === "object" && payload !== null ? (payload as { adopt?: unknown }).adopt : undefined;
    if (!id) throw new Error("projectId is required");
    const settingsRoot = getSettingsRoot();
    const rootPath = await findRegisteredWorkspaceRootAsync(settingsRoot, id);
    if (!rootPath) throw new Error("Project folder is unavailable");
    if (adopt === false) {
      return inspectProjectSync(settingsRoot, id, rootPath, "open", "library");
    }
    await requireProjectDirectory(rootPath);
    return inspectProjectSync(settingsRoot, id, rootPath, adopt === true ? "adopt" : "inspect");
  });

  ipcMain.handle("nomi:workspace:sync-inspect-many", async (event, projectIds: unknown) => {
    assertTrustedSender(event);
    const ids = Array.isArray(projectIds) ? projectIds.map((id) => String(id || "")) : [];
    const settingsRoot = getSettingsRoot();
    const roots = await listRegisteredWorkspaceRootsAsync(settingsRoot);
    return inspectProjectsSyncBatch(settingsRoot, ids, { libraryView: true, rootPathOf: (id) => roots.get(id) ?? null });
  });

  ipcMain.handle("nomi:workspace:sync-open-conflict", async (event, payload: unknown) => {
    assertTrustedSender(event);
    const { projectId, conflictId } = (payload ?? {}) as { projectId?: unknown; conflictId?: unknown };
    if (typeof projectId !== "string" || typeof conflictId !== "string") throw new Error("Invalid workspace conflict");
    return openWorkspaceConflict(projectId, conflictId);
  });
}
