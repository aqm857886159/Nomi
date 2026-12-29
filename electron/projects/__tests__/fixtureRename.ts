import { randomUUID } from "node:crypto";
import { getWorkspaceRepositoryDeps } from "../../runtimePaths";
import type { ProjectRenameCommand } from "../../shared/contracts/projectSave";
import { readWorkspaceProject } from "../../workspace/workspaceRepository";

// 在用户开始改名时截取同一次打开的依据，排队或换址后不再补读。
export function fixtureRename(projectId: string, nextName: string): ProjectRenameCommand {
  const opened = readWorkspaceProject(projectId, getWorkspaceRepositoryDeps());
  if (!opened?.lastKnownRootPath || !opened.immutableProjectUuid || !opened.projectGeneration) {
    throw new Error("Expected a registered fixture with a complete project identity");
  }
  return {
    kind: "rename",
    operationId: randomUUID(),
    expectedName: opened.name,
    expectedRootPath: opened.lastKnownRootPath,
    expectedBinding: {
      projectId: opened.id,
      immutableProjectUuid: opened.immutableProjectUuid,
      projectGeneration: opened.projectGeneration,
    },
    nextName,
  };
}
