// 自动另存（集中设置页「自动另存」开关，2026-08-01）：生成完成时把生成物静默复制一份到用户设定目录，
// 省得每张手动下载（YAOYU168 多次提）。**只加副本，不动 Nomi 内部 nomi-local 存储**（零数据风险）。
//
// best-effort 铁律：关着 / 没设目录 / 取字节失败 / 写盘失败——一律返回 {ok:false} 不抛（绝不打断生成）；
// 没存上的原因带回去，由渲染层告诉用户。文件夹不在了就不存、也不替用户重建：建在老地方的新空文件夹，
// 只会让「我改过名 / 硬盘没插」的人以为副本还在往他那个文件夹里去。
// 同名不覆盖：自动另存多张同名镜头（都叫「镜头 1」）时加 -1/-2 后缀，不互相顶掉。
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { USER_FILE_MODE, writeJsonBytesAtomicAsync } from "../jsonFile";
import { fetchAssetBytes, isDirectory, sanitizeDownloadName } from "./downloadAsset";
import { currentAutoSaveOffGeneration, currentAutoSaveRevision, getAutoSavePrefs } from "./downloadPrefs";
import { publishStagedFile } from "./publishStagedFile";
import { logCrash } from "../crashLog";
import type { AutoSaveOutcome, AutoSaveSettings } from "../shared/contracts/autoSave";

const MAX_DIR_SWITCH_RETRIES = 16;

class AutoSaveSettingsChangedError extends Error {
  constructor() {
    super("auto-save settings changed mid-publish");
  }
}

/**
 * 先写完整同目录暂存件再独占发布（wx 占名 + 原子改名），盘满不留半截文件，同名自动换 -1/-2…。
 * 途中关掉自动另存 → 停止并清理暂存；途中换了文件夹 → 清掉老目录暂存，用已在手里的字节按新设置重来一遍。
 */
async function writeNewFile(name: string, bytes: Buffer, offGeneration: number): Promise<AutoSaveOutcome> {
  const { name: base, ext } = path.parse(name);
  for (let attempt = 0; attempt < MAX_DIR_SWITCH_RETRIES; attempt += 1) {
    if (offGeneration !== currentAutoSaveOffGeneration()) return { ok: false, reason: "off" };
    const { enabled, dir, folderMissing } = readAutoSaveSettings();
    if (!enabled || !dir) return { ok: false, reason: "off" };
    if (folderMissing) return { ok: false, reason: "folder-missing" };

    const dirRevision = currentAutoSaveRevision();
    const staged = path.join(dir, `.nomi-autosave-${crypto.randomUUID()}.tmp`);
    let published = false;
    try {
      await writeJsonBytesAtomicAsync(staged, bytes, { mode: USER_FILE_MODE });
      for (let i = 0; ; i += 1) {
        if (offGeneration !== currentAutoSaveOffGeneration()) return { ok: false, reason: "off" };
        if (dirRevision !== currentAutoSaveRevision()) break;
        const target = path.join(dir, i ? `${base}-${i}${ext}` : name);
        try {
          await publishStagedFile(staged, target, {
            beforePublish: () => {
              if (offGeneration !== currentAutoSaveOffGeneration() || dirRevision !== currentAutoSaveRevision()) {
                throw new AutoSaveSettingsChangedError();
              }
            },
          });
          published = true;
          return { ok: true, path: target };
        } catch (error) {
          if (error instanceof AutoSaveSettingsChangedError) {
            if (offGeneration !== currentAutoSaveOffGeneration()) return { ok: false, reason: "off" };
            break;
          }
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
    } finally {
      if (!published) await fs.rm(staged, { force: true }).catch(() => undefined);
    }
  }
  return { ok: false, reason: "failed" };
}

/** 补扩展名：suggestedName 无扩展名时从 url 补（与 downloadAssetToDisk 同口径）。 */
export function autoSaveFileName(suggestedName: string, rawUrl: string): string {
  const ext = (() => {
    try {
      const e = path.extname(new URL(rawUrl).pathname);
      return e && e.length <= 6 ? e : "";
    } catch {
      return "";
    }
  })();
  let name = sanitizeDownloadName(String(suggestedName || ""));
  if (!name) name = `nomi-asset${ext || ".bin"}`;
  else if (!path.extname(name) && ext) name += ext;
  return name;
}

/** 设置页和每次另存读的是同一份：开没开、存到哪、那个文件夹这一刻还在不在。 */
export function readAutoSaveSettings(prefs = getAutoSavePrefs()): AutoSaveSettings {
  return { ...prefs, folderMissing: prefs.enabled && Boolean(prefs.dir) && !isDirectory(prefs.dir) };
}

export async function autoSaveAssetToDisk(
  url: string,
  suggestedName: string,
  offGeneration = currentAutoSaveOffGeneration(),
): Promise<AutoSaveOutcome> {
  try {
    const { enabled, dir, folderMissing } = readAutoSaveSettings();
    if (!enabled || !dir) return { ok: false, reason: "off" };
    if (offGeneration !== currentAutoSaveOffGeneration()) return { ok: false, reason: "off" };
    if (folderMissing) return { ok: false, reason: "folder-missing" };
    const rawUrl = String(url || "").trim();
    const bytes = await fetchAssetBytes(rawUrl);
    return await writeNewFile(autoSaveFileName(suggestedName, rawUrl), bytes, offGeneration);
  } catch (error) {
    logCrash("assets:auto-save", error);
    return { ok: false, reason: "failed" };
  }
}
