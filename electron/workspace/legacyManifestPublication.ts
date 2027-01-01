import crypto from "node:crypto";
import type fs from "node:fs";
import { lstatIfPresent, lstatIfPresentAsync } from "../fileIdentity";
import { readJsonFile, readJsonFileAsync } from "../jsonFile";
import { workspaceFileStamp } from "./workspacePaths";

export type LegacyDraftProof = {
  sourcePath: string;
  contentHash: string;
  verifySource: () => void;
  verifySourceAsync?: () => Promise<void>;
  verifyRegistration?: () => Promise<void>;
};

export function legacyJsonFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 初次迁移的主备是新文件。核对源稿及目的地，且只认此次事务实际发布的备份。 */
export function createLegacyManifestPublication(proof: LegacyDraftProof, main: string, backup: string) {
  let publishedBackup: { stamp: string; contentHash: string } | undefined;
  const stale = (): never => { throw new Error("project_binding_stale"); };
  const stamp = (entry: fs.BigIntStats | undefined) => entry?.isFile() ? workspaceFileStamp(entry) : undefined;
  const verifyContent = (raw: unknown, expected: string) => {
    if (legacyJsonFingerprint(raw) !== expected) stale();
  };
  const before = (target: string, mainEntry: fs.BigIntStats | undefined, backupEntry: fs.BigIntStats | undefined) => {
    if (mainEntry) stale();
    if (target === backup && !publishedBackup && !backupEntry) return;
    if (target !== main || !publishedBackup || stamp(backupEntry) !== publishedBackup.stamp) stale();
  };
  const rememberBackup = (raw: unknown, bytes: Buffer, observed: string | undefined, confirmed: string | undefined) => {
    const contentHash = legacyJsonFingerprint(JSON.parse(bytes.toString("utf8")));
    verifyContent(raw, contentHash);
    if (!observed || confirmed !== observed) throw new Error("project_binding_stale");
    publishedBackup = { stamp: observed, contentHash };
  };
  return {
    beforeSync(target: string) {
      proof.verifySource();
      verifyContent(readJsonFile(proof.sourcePath), proof.contentHash);
      if (target === main && publishedBackup) verifyContent(readJsonFile(backup), publishedBackup.contentHash);
      proof.verifySource();
      before(target, lstatIfPresent(main), lstatIfPresent(backup));
    },
    async beforeAsync(target: string) {
      const verifySource = proof.verifySourceAsync;
      if (!verifySource) throw new Error("project_binding_stale");
      await proof.verifyRegistration?.();
      await verifySource();
      verifyContent(await readJsonFileAsync(proof.sourcePath), proof.contentHash);
      if (target === main && publishedBackup) verifyContent(await readJsonFileAsync(backup), publishedBackup.contentHash);
      await verifySource();
      const [mainEntry, backupEntry] = await Promise.all([lstatIfPresentAsync(main), lstatIfPresentAsync(backup)]);
      before(target, mainEntry, backupEntry);
    },
    recordSync(target: string, bytes: Buffer) {
      if (target !== backup) return;
      const observed = stamp(lstatIfPresent(backup));
      const raw = readJsonFile(backup);
      rememberBackup(raw, bytes, observed, stamp(lstatIfPresent(backup)));
    },
    async recordAsync(target: string, bytes: Buffer) {
      if (target !== backup) return;
      const observed = stamp(await lstatIfPresentAsync(backup));
      const raw = await readJsonFileAsync(backup);
      rememberBackup(raw, bytes, observed, stamp(await lstatIfPresentAsync(backup)));
    },
  };
}
