export type WorkspaceSyncStatus =
  | "ready"
  | "external-change"
  | "conflict"
  | "missing-assets"
  | "corrupt-manifest";

export type WorkspaceConflictNotice = { syncConflictIds?: string[] };

export type MainManifestProblem = "main-missing" | "main-damaged";

export type WorkspaceSyncInspection = WorkspaceConflictNotice & {
  status: WorkspaceSyncStatus;
  /** 只诊断正本。备份是否可用于恢复由打开流程核实。 */
  manifestProblem?: MainManifestProblem | "main-unreadable";
  manifestExists: boolean;
  backupExists: boolean;
  referencedAssetCount: number;
  missingAssetCount: number;
  observedRevision: number | null;
  contentHash: string | null;
};

/** 点卡的未知结果不是徽标，也不构成该版本已获确认的凭据。 */
export type WorkspaceOpenInspection = WorkspaceSyncInspection
  | {
      status: "registration-unknown";
      projectId: string;
      rootPath: string;
      /** 本次无法核对登记。首次打开或合法空表不提示。 */
      registrationUnavailable?: true;
    };
