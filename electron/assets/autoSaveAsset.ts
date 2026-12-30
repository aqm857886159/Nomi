// 自动另存（集中设置页「自动另存」开关，2026-08-01）：生成完成时把生成物静默复制一份到用户设定目录，
// 省得每张手动下载（YAOYU168 多次提）。**只加副本，不动 Nomi 内部 nomi-local 存储**（零数据风险）。
//
// best-effort 铁律：关着 / 没设目录 / 取字节失败 / 写盘失败——一律返回 {ok:false} 不抛（绝不打断生成）；
// 没存上的原因带回去，由渲染层告诉用户。文件夹不在了就不存、也不替用户重建：建在老地方的新空文件夹，
// 只会让「我改过名 / 硬盘没插」的人以为副本还在往他那个文件夹里去。
// 同名不覆盖：自动另存多张同名镜头（都叫「镜头 1」）时加 -1/-2 后缀，不互相顶掉。
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { fetchAssetBytes, isDirectory, sanitizeDownloadName } from "./downloadAsset";
import { currentAutoSaveRevision, getAutoSavePrefs } from "./downloadPrefs";
import { logCrash } from "../crashLog";
import type { AutoSaveOutcome, AutoSaveSettings } from "../shared/contracts/autoSave";

/** 写成一个新文件：名字有人用了就换 -1/-2…。占名和写是同一下（`wx`），一次交回几张同名的也不会写进同一个文件。 */
async function writeNewFile(dir: string, name: string, bytes: Buffer, revision: number): Promise<AutoSaveOutcome> {
  const { name: base, ext } = path.parse(name);
  for (let i = 0; ; i += 1) {
    // 每次 wx 都重新核对，包括同名文件占用后换后缀的重试。
    if (revision !== currentAutoSaveRevision()) {
      return { ok: false, reason: getAutoSavePrefs().enabled ? "failed" : "off" };
    }
    const target = path.join(dir, i ? `${base}-${i}${ext}` : name);
    try {
      await writeFile(target, bytes, { flag: "wx" });
      return { ok: true, path: target };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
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
  url: string, suggestedName: string, revision = currentAutoSaveRevision(),
): Promise<AutoSaveOutcome> {
  try {
    const { enabled, dir, folderMissing } = readAutoSaveSettings();
    if (!enabled || !dir) return { ok: false, reason: "off" };
    if (revision !== currentAutoSaveRevision()) return { ok: false, reason: "failed" };
    if (folderMissing) return { ok: false, reason: "folder-missing" };
    const rawUrl = String(url || "").trim();
    const bytes = await fetchAssetBytes(rawUrl);
    return await writeNewFile(dir, autoSaveFileName(suggestedName, rawUrl), bytes, revision);
  } catch (error) {
    logCrash("assets:auto-save", error);
    return { ok: false, reason: "failed" };
  }
}
