// 拆解时每一镜的读图结果：读回来一镜存一镜，放在 `.nomi/cache/shot-readings/`（可重建，不是用户的作品，不进素材库）。
//
// 为什么要有它：一次拆解几十镜，结果从前只在整次跑完时落一次表。拆到一半关掉软件，已经付过钱、读回来的那些全没了，
// 再点一次「拆解」就是从头再付一遍（nomi 2026-12-27）。对白早就有同样的一份（`transcriptCache.ts`），画面这半没有。
//
// 认不认得是同一次读：同一份文件（`computeSourceFingerprint`）、同一个模型、同一段提示词。提示词里已经写着镜号、起止秒、
// 帧数、自定义列和语言，所以其中任何一样变了都算另一次读，不会拿旧答案冒充。
import crypto from "node:crypto";
import path from "node:path";
import { readJsonFile, writeJsonFileAtomicAsync } from "../jsonFile";
import { isJsonRecord } from "../jsonUtils";
import { logError } from "../logging/logger";
import { projectDirById } from "../projects/repository";
import { computeSourceFingerprint, matchAssetIdentityForUrl } from "./transcriptCache";

export type ShotReadingCache = {
  /** 这一镜之前读过就给那份结果；没有、读不出、坏了都是 null（照常去读）。 */
  read(prompt: string): Record<string, unknown> | null;
  /** 存失败只记日志：这一镜已经读到了，不能因为存不下就算它没读出来。 */
  keep(prompt: string, reading: Record<string, unknown>): Promise<void>;
};

export function shotReadingCache(projectId: string, videoUrl: string, reader: { vendorKey: string; modelKey: string }): ShotReadingCache {
  const projectDir = projectDirById(projectId);
  if (!projectDir) return { read: () => null, keep: async () => undefined };
  const source = computeSourceFingerprint(projectId, videoUrl, matchAssetIdentityForUrl(projectId, videoUrl)?.data);
  const fileOf = (prompt: string) => path.join(projectDir, ".nomi", "cache", "shot-readings",
    `${crypto.createHash("sha256").update(JSON.stringify([source, reader.vendorKey, reader.modelKey, prompt])).digest("hex").slice(0, 24)}.json`);
  return {
    read: (prompt) => {
      try {
        const reading = readJsonFile(fileOf(prompt));
        return isJsonRecord(reading) ? reading : null;
      } catch {
        return null;
      }
    },
    keep: async (prompt, reading) => {
      await writeJsonFileAtomicAsync(fileOf(prompt), reading)
        .catch((error: unknown) => logError("tasks", "deconstruct.keep-reading-failed", error, { projectId }));
    },
  };
}
