/** 项目打不开时查出来的原因。主进程判定，渲染层按它选该说的话和能做的事。不引 node 内置、不引 electron。 */
export type WorkspaceProjectDiagnostic = {
  projectId: string;
  rootPath?: string;
  status: "ok" | "not-registered" | "missing-folder" | "missing-manifest" | "no-permission" | "corrupt-manifest" | "id-mismatch";
  recoverable: boolean;
  backupAvailable: boolean;
};
