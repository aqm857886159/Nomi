import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { workspaceProjectFile } from "../../electron/workspace/workspacePaths";

// A sync client does not acquire the editor's file lock. Transport an existing,
// app-written revision from the second test profile. No caller-supplied bytes.
export function replicateProject(from: string, to: string): void {
  const checkedProject = (root: string) => {
    const target = fs.realpathSync(workspaceProjectFile(root));
    const relative = path.relative(fs.realpathSync(os.tmpdir()), target);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Expected a temporary project");
    return target;
  };
  const origin = checkedProject(from);
  const destination = checkedProject(to);
  const incoming = fs.readFileSync(origin);
  const input = JSON.parse(incoming.toString("utf8"));
  const prior = JSON.parse(fs.readFileSync(destination, "utf8"));
  if (origin === destination || !input.id || prior.id !== input.id || prior.immutableProjectUuid !== input.immutableProjectUuid) {
    throw new Error("Expected two copies of the same workspace");
  }
  fs.writeFileSync(destination, incoming);
}
