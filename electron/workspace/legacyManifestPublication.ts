import crypto from "node:crypto";
import { lstatIfPresent } from "../fileIdentity";
import { readJsonFile, readJsonFileAsync } from "../jsonFile";
import { workspaceFileStamp } from "./workspacePaths";

export type LegacyDraftProof = {
  sourcePath: string;
  contentHash: string;
  verifySource: () => void;
  verifyRegistration?: () => Promise<void>;
};

export function legacyJsonFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 初次迁移的主备是新文件。核对源稿及目的地，且只认此次事务实际发布的备份。 */
export function createLegacyManifestPublication(proof: LegacyDraftProof, main: string, backup: string) {
  let publishedBackup: { stamp: string; contentHash: string } | undefined;
  const stale = (): never => { throw new Error("project_binding_stale"); };
  const stamp = (file: string) => {
    const entry = lstatIfPresent(file);
    return entry?.isFile() ? workspaceFileStamp(entry) : undefined;
  };
  const verifyContent = (raw: unknown, expected: string) => {
    if (legacyJsonFingerprint(raw) !== expected) stale();
  };
  const before = (target: string) => {
    proof.verifySource();
    if (lstatIfPresent(main)) stale();
    if (target === backup && !publishedBackup && !lstatIfPresent(backup)) return;
    if (target !== main || !publishedBackup || stamp(backup) !== publishedBackup.stamp) stale();
  };
  const rememberBackup = (raw: unknown, bytes: Buffer, observed: string | undefined) => {
    const contentHash = legacyJsonFingerprint(JSON.parse(bytes.toString("utf8")));
    verifyContent(raw, contentHash);
    if (!observed || stamp(backup) !== observed) throw new Error("project_binding_stale");
    publishedBackup = { stamp: observed, contentHash };
  };
  return {
    beforeSync(target: string) {
      proof.verifySource();
      verifyContent(readJsonFile(proof.sourcePath), proof.contentHash);
      if (target === main && publishedBackup) verifyContent(readJsonFile(backup), publishedBackup.contentHash);
      before(target);
    },
    async beforeAsync(target: string) {
      await proof.verifyRegistration?.();
      proof.verifySource();
      verifyContent(await readJsonFileAsync(proof.sourcePath), proof.contentHash);
      if (target === main && publishedBackup) verifyContent(await readJsonFileAsync(backup), publishedBackup.contentHash);
      before(target);
    },
    recordSync(target: string, bytes: Buffer) {
      if (target !== backup) return;
      const observed = stamp(backup);
      rememberBackup(readJsonFile(backup), bytes, observed);
    },
    async recordAsync(target: string, bytes: Buffer) {
      if (target !== backup) return;
      const observed = stamp(backup);
      rememberBackup(await readJsonFileAsync(backup), bytes, observed);
    },
  };
}
