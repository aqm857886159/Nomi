// 把生成结果（本地 nomi-local 资源 或 远端 http(s) 链接）另存到用户选定位置，默认落「下载」目录。
// 统一一条下载路径：图片/视频/素材都走这里（按 url 协议取字节，不为不同类型分叉）。从 main.ts 抽出（规则 12 巨壳净减）。
import { dialog } from "electron";
import { downloadsDialogDirectory } from "../runtimePaths";
import path from "node:path";
import { createReadStream, existsSync, statSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { lstatIfPresent } from "../fileIdentity";
import { desktopT } from "../desktopStrings";
import { USER_FILE_MODE, writeJsonBytesAtomicAsync } from "../jsonFile";
import { resolveProjectRelativePath } from "../projects/repository";
import { logBreadcrumb, logCrash } from "../crashLog";
import { fetchProviderMedia } from "./providerMediaFetch";
import { getLastDownloadDir, pickDownloadDir, rememberDownloadDir } from "./downloadPrefs";

export function isDirectory(dir: string): boolean {
  try {
    return existsSync(dir) && statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export function sanitizeDownloadName(name: string): string {
  // 去控制字符（\p{Cc} 含 0x00-0x1F/0x7F-0x9F）+ 文件系统非法字符；折叠空白。保留中英文/数字/连字符。
  let s = name.replace(/\p{Cc}/gu, "").replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();
  // Windows：文件名不能以「.」或空格结尾——否则原生保存对话框拿 defaultPath 时可能异常（闪退面之一）。
  s = s.replace(/[. ]+$/g, "").trim();
  // Windows 保留设备名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）整段占用即非法 → 加前缀避开。
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = `_${s}`;
  return s.slice(0, 120);
}

function resolveLocalAssetPath(rawUrl: string): string {
  const url = new URL(rawUrl);
  const [projectId, ...relativeParts] = decodeURIComponent(url.pathname.replace(/^\/+/, "")).split("/");
  return resolveProjectRelativePath(projectId, relativeParts.join("/"));
}

type AssetSourceKind = "local" | "remote";

function classifyAssetUrl(rawUrl: string): AssetSourceKind {
  if (rawUrl.startsWith("nomi-local://")) return "local";
  if (/^https?:/i.test(rawUrl)) return "remote";
  throw new Error(desktopT("assets.unsupportedAddress"));
}

/** 取资产字节（本地 nomi-local 读盘 / 远端 http(s) 下载）。下载与自动另存共用单一真相，不各抄一份。 */
export async function fetchAssetBytes(rawUrl: string): Promise<Buffer> {
  if (classifyAssetUrl(rawUrl) === "local") {
    return readFile(resolveLocalAssetPath(rawUrl));
  }
  // Provider result URLs must use the same proxy-aware, bounded
  // route as generation localization. Electron's net.fetch follows the
  // Chromium session, while production generation uses the app-owned
  // undici route; splitting them made a result downloadable in one path but
  // unreachable in auto-save/manual download when a fake-IP proxy was active.
  // Keep the URL policy and byte limits identical for every remote asset:
  // one owner (`fetchProviderMedia`) instead of a copied pair of numbers.
  const fetched = await fetchProviderMedia(rawUrl, { allowContentTypes: "any" });
  return fetched.bytes;
}

async function resolveDownloadTarget(selected: string): Promise<string> {
  return lstatIfPresent(selected)?.isSymbolicLink() ? realpath(selected) : selected;
}

/** 远端资源流式写入同目录临时文件再原子替换，不把大视频整份攒进内存；失败时旧文件逐字节不动。 */
async function writeRemoteAssetAtomic(rawUrl: string, target: string): Promise<void> {
  const pass = new PassThrough();
  let receivedChunk = false;
  let writeErr: unknown = null;
  const writePromise = writeJsonBytesAtomicAsync(target, pass, { mode: USER_FILE_MODE }).catch((error) => {
    writeErr = error;
    pass.destroy();
    throw error;
  });
  const fetchPromise = (async () => {
    try {
      const fetched = await fetchProviderMedia(rawUrl, {
        allowContentTypes: "any",
        onChunk: async (chunk) => {
          if (writeErr || pass.destroyed) throw writeErr ?? new Error("Download write aborted");
          receivedChunk = true;
          if (!pass.write(chunk)) {
            await new Promise<void>((resolve, reject) => {
              const cleanup = () => {
                pass.off("drain", onDrain);
                pass.off("close", onClose);
              };
              const onDrain = () => { cleanup(); resolve(); };
              const onClose = () => { cleanup(); reject(writeErr ?? new Error("Download write closed")); };
              pass.once("drain", onDrain);
              pass.once("close", onClose);
            });
          }
        },
      });
      if (fetched.truncated) {
        throw new Error("Download truncated at size limit");
      }
      if (!receivedChunk && fetched.bytes.length > 0 && !pass.destroyed) {
        pass.write(fetched.bytes);
      }
      if (!pass.destroyed) pass.end();
    } catch (error) {
      if (!pass.destroyed) pass.destroy(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  })();
  const [writeOutcome, fetchOutcome] = await Promise.allSettled([writePromise, fetchPromise]);
  if (writeOutcome.status === "rejected") throw writeOutcome.reason;
  if (fetchOutcome.status === "rejected") throw fetchOutcome.reason;
}

async function writeAssetToDiskAtomic(rawUrl: string, selectedPath: string): Promise<void> {
  const target = await resolveDownloadTarget(selectedPath);
  if (rawUrl.startsWith("nomi-local://")) {
    const localPath = resolveLocalAssetPath(rawUrl);
    await writeJsonBytesAtomicAsync(target, createReadStream(localPath), { mode: USER_FILE_MODE });
    return;
  }
  await writeRemoteAssetAtomic(rawUrl, target);
}

// 两条独立并发闸：
//   1. saveDialogInFlight：同一时刻只允许开一个原生保存对话框（对话框不再 modal，见下方根因注释）；
//      对话框一关闭即释放，不拦用户继续另存别的地址。
//   2. downloadingUrls：同一个地址正在取回/写盘时再点不重来、也不再开第二个保存框；别的地址照常并发保存。
let saveDialogInFlight = false;
const downloadingUrls = new Set<string>();

export async function downloadAssetToDisk(
  payload: { url?: unknown; suggestedName?: unknown } | null,
): Promise<{ ok: boolean; canceled?: boolean; path?: string }> {
  const rawUrl = String(payload?.url || "").trim();
  if (!rawUrl) throw new Error("url is required");
  if (saveDialogInFlight || downloadingUrls.has(rawUrl)) return { ok: false, canceled: true };
  downloadingUrls.add(rawUrl);
  try {
    return await saveDownloadedAsset(rawUrl, payload?.suggestedName);
  } catch (error) {
    logCrash("assets:download", error);
    return { ok: false };
  } finally {
    downloadingUrls.delete(rawUrl);
  }
}

async function saveDownloadedAsset(
  rawUrl: string,
  requestedName: unknown,
): Promise<{ ok: boolean; canceled?: boolean; path?: string }> {
  const kind = classifyAssetUrl(rawUrl);
  let result: Electron.SaveDialogReturnValue;
  saveDialogInFlight = true;
  try {
    if (kind === "local") {
      const info = await stat(resolveLocalAssetPath(rawUrl));
      if (!info.isFile()) throw new Error(desktopT("assets.sourceMissing"));
    }
    const fallbackExt = (() => {
      try {
        const ext = path.extname(new URL(rawUrl).pathname);
        return ext && ext.length <= 6 ? ext : "";
      } catch {
        return "";
      }
    })();
    let suggested = sanitizeDownloadName(String(requestedName || ""));
    if (!suggested) suggested = `nomi-asset${fallbackExt || ".bin"}`;
    else if (!path.extname(suggested) && fallbackExt) suggested += fallbackExt;
    // 默认目录：上次另存到的目录（仍存在）优先，否则系统下载夹——省得每次手动导航（fb-20260724）。
    const baseDir = pickDownloadDir(getLastDownloadDir(), downloadsDialogDirectory(), isDirectory);
    // 永不给原生保存对话框传父窗口——这是本文件唯一一条铁律，别再"优化"回去。
    //
    // 根因（2026-08-12「Windows 上改保存名闪退，搜狗输入法必崩、微软拼音不崩」）：Electron 把原生
    // 文件对话框跑在**自己的专用 COM STA 线程**上（dialog_thread.cc: CreateCOMSTATaskRunner + DEDICATED），
    // 而我们传进去的父窗口 HWND 属于**主 UI 线程**——于是 IFileDialog::Show(parent) 造出一个「跨线程持有
    // 属主」的模态对话框，两个线程的输入队列被 Windows 绑到一起。第三方中文输入法（搜狗）的 DLL 被 TSF
    // 注入进本进程后，会在 TranslateMessage 里调 PeekMessage，从而在别人的线程上处理跨线程 sent message，
    // 撞上微软自己记录在案的 IME 重入崩溃（learn.microsoft.com/troubleshoot/windows/win32/
    // ime-crash-processing-cross-thread-sent-message）。微软拼音走的路径不同，所以不崩——但这不代表
    // 是"搜狗的问题"：跨线程模态属主是我们造的，输入法只是把它引爆的那一下。
    //
    // 上一轮（2026-07-30）只把父窗口从"辅助窗"换成"可靠主窗口"，没有去掉**跨线程持有属主**这件事本身，
    // 所以这一类崩溃活了下来。不传父窗口 → Show(nullptr) → 没有跨线程属主、没有输入队列绑定，
    // 也与本仓库其余所有对话框保持同一条路径（workspaceIpc / projectLocationIpc / assetsIpc 一直如此）。
    // 代价：对话框不再 modal，用上面的 saveDialogInFlight 单飞闸补住"连点开两个"。
    //
    // try/catch 只能兜 JS 异常：原生 access violation 不走 JS，进程会直接消失。所以前后各打一条同步
    // 面包屑——万一还崩，日志最后一行停在 open 就能锤死"崩在原生对话框里"，配 Crashpad minidump 看模块名。
    const dialogOptions = { defaultPath: path.join(baseDir, suggested) };
    logBreadcrumb("assets:download", `save-dialog:open name=${suggested}`);
    result = await dialog.showSaveDialog(dialogOptions);
    logBreadcrumb("assets:download", `save-dialog:closed canceled=${result.canceled}`);
  } finally {
    saveDialogInFlight = false;
  }
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  await writeAssetToDiskAtomic(rawUrl, result.filePath);
  rememberDownloadDir(path.dirname(result.filePath)); // 记住这次目录，下次默认弹到这里
  return { ok: true, path: result.filePath };
}
