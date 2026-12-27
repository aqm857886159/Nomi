import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { workspaceProjectFile, workspaceProjectBackupFile } from "../../electron/workspace/workspacePaths";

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

// Restore only the two manifests emitted by the real repository into a new,
// empty test folder. No test can supply project bytes or replace an existing file.
export function restoreProjectBackup(from: string, to: string): void {
  const tmp = fs.realpathSync(os.tmpdir());
  const checked = (file: string) => {
    const real = fs.realpathSync(file);
    const relative = path.relative(tmp, real);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Expected a temporary folder");
    return real;
  };
  const target = path.join(checked(path.dirname(to)), path.basename(to));
  const root = checked(from);
  if (!fs.lstatSync(root).isDirectory()) throw new Error("Expected a project folder");
  fs.mkdirSync(target);
  for (const location of [workspaceProjectFile, workspaceProjectBackupFile]) {
    const source = checked(location(root));
    if (!fs.lstatSync(source).isFile() || source !== location(root)) throw new Error("Expected an original manifest");
    const dest = location(target);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
  }
}
