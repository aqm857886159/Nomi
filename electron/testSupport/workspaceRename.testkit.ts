import { randomUUID } from "node:crypto";
import type { ProjectRenameCommand } from "../shared/contracts/projectSave";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";

/** Only for freshly registered fixtures. Never refresh a stale command from disk. */
export function renameCommand(record: WorkspaceProjectRecordV2, nextName: string): ProjectRenameCommand {
  const { id, name, lastKnownRootPath, immutableProjectUuid, projectGeneration } = record;
  if (!lastKnownRootPath || !immutableProjectUuid || !projectGeneration) throw new Error("Missing fixture binding");
  return {
    kind: "rename", expectedName: name, nextName, operationId: randomUUID(), expectedRootPath: lastKnownRootPath,
    expectedBinding: { projectId: id, immutableProjectUuid, projectGeneration },
  };
}
