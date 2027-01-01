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

/** 首次迁移以完整正本为提交点。先保留根稿的决定权，提交后才补备份；已有项目的保存顺序不变。 */
export function createLegacyManifestPublication(proof: LegacyDraftProof, main: string, backup: string) {
  let publishedMain: { stamp: string; contentHash: string } | undefined;
  const stale = (): never => { throw new Error("project_binding_stale"); };
  const stamp = (entry: fs.BigIntStats | undefined) => entry?.isFile() ? workspaceFileStamp(entry) : undefined;
  const verifyContent = (raw: unknown, expected: string) => {
    if (legacyJsonFingerprint(raw) !== expected) stale();
  };
  const before = (target: string, mainEntry: fs.BigIntStats | undefined, backupEntry: fs.BigIntStats | undefined, claimed = false) => {
    if (target === main && !publishedMain && !backupEntry && (claimed || !mainEntry)) return;
    if (target !== backup || !publishedMain || (!claimed && backupEntry) || stamp(mainEntry) !== publishedMain.stamp) stale();
  };
  const verifyMain = (raw: unknown, observed: string | undefined) => {
    if (!publishedMain || observed !== publishedMain.stamp) throw new Error("project_binding_stale");
    verifyContent(raw, publishedMain.contentHash);
  };
  const record = (target: string, raw: unknown, bytes: Buffer, observed: string | undefined, confirmed: string | undefined) => {
    const contentHash = legacyJsonFingerprint(JSON.parse(bytes.toString("utf8")));
    verifyContent(raw, contentHash);
    if (!observed || confirmed !== observed) throw new Error("project_binding_stale");
    if (target === main) publishedMain = { stamp: observed, contentHash };
  };
  return {
    beforeSync(target: string) {
      proof.verifySource();
      verifyContent(readJsonFile(proof.sourcePath), proof.contentHash);
      if (target === backup && publishedMain) verifyContent(readJsonFile(main), publishedMain.contentHash);
      proof.verifySource();
      before(target, lstatIfPresent(main), lstatIfPresent(backup));
    },
    async beforeAsync(target: string, claimed = false) {
      const verifySource = proof.verifySourceAsync;
      if (!verifySource) throw new Error("project_binding_stale");
      await proof.verifyRegistration?.();
      await verifySource();
      verifyContent(await readJsonFileAsync(proof.sourcePath), proof.contentHash);
      if (target === backup && publishedMain) verifyContent(await readJsonFileAsync(main), publishedMain.contentHash);
      await verifySource();
      const [mainEntry, backupEntry] = await Promise.all([lstatIfPresentAsync(main), lstatIfPresentAsync(backup)]);
      // 已占位的本次目标由 publishStagedFile 单独核对句柄身份。
      before(target, mainEntry, backupEntry, claimed);
    },
    recordSync(target: string, bytes: Buffer) {
      const observed = stamp(lstatIfPresent(target));
      const raw = readJsonFile(target);
      record(target, raw, bytes, observed, stamp(lstatIfPresent(target)));
      if (target === backup) verifyMain(readJsonFile(main), stamp(lstatIfPresent(main)));
    },
    async recordAsync(target: string, bytes: Buffer) {
      const observed = stamp(await lstatIfPresentAsync(target));
      const raw = await readJsonFileAsync(target);
      record(target, raw, bytes, observed, stamp(await lstatIfPresentAsync(target)));
      if (target === backup) verifyMain(await readJsonFileAsync(main), stamp(await lstatIfPresentAsync(main)));
    },
  };
}
