// 素材域 IPC 注册器（2026-07-22 素材面收敛时从 main.ts 抽出,R9 巨壳门岗）：
// 文件夹读写 + 本地文件导入 + 素材下载 + 自动另存/设置（集中设置页「文件与保存」）。
import { projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { recordTaskSettlement } from '../telemetry/taskSettlement'
import { app, clipboard, dialog, ipcMain } from "electron";
import path from "node:path";
import { assertTrustedSender, assertTrustedUiSender } from "../ipcSenderGuard";
import { currentAutoSaveOffGeneration, setAutoSavePrefs } from "./downloadPrefs";
import type { AutoSavePrefs } from "../shared/contracts/autoSave";
import { readClipboardFilePaths } from "./clipboardFilePaths";
import { registerCharacterLibraryIpc } from './characterLibrary';
import { copyProjectAsset } from "./projectAssetStore";
import { importRemoteAsset } from "./projectAssetRemoteImport";
import { MediaImportRejectedError } from "./assetImportAdmission";
import { takeLowImportStorageNotice } from "./storageCapacity";
import { providerMediaSaveFailure } from "./providerMediaFetch";
import { AssetImportError, type AssetImportResult } from '../shared/contracts/assetImportResult';
import type { LocalFileImportPayload } from './localFileImport';
import type { AssetImportFailure } from '../shared/contracts/assetImportResult';
import type { ProjectInteractionCapture } from './projectInteractionCapture';
import { SurfacePortWireError, surfacePortFailure } from '../shared/surfacePortBinding';
import { registerOnboardingDemoAssetSourceDir } from '../onboarding/demoAssetSource';
import { createIpcRequestRegistry, type IpcRequestRegistry, type IpcRequestSender } from '../ipcRequestRegistry';
import { isJsonRecord } from '../jsonUtils';
import { ignoreExpectedError } from '../shared/expectedError';
import type { NativeImportProgress } from './assetImportProgress';
import { registerQuitDrain } from '../quitTeardown';

/**
 * 退出排空最多等多久（quitTeardown 的整个退出预算也是 3 秒，实际拿到的是剩下的那部分）。
 * 杀进程组是信号一发就生效的；要等的是 ffmpeg 真退出（不退就 250ms 后升级 SIGKILL）、半成品和临时目录删掉。
 */
const IMPORT_QUIT_DRAIN_TIMEOUT_MS = 3_000;

function importFailure(error: unknown, reason: AssetImportFailure['reason'], nativeSource?: string): AssetImportResult<never> {
  const code = surfacePortFailure(error).code;
  if (error instanceof AssetImportError) reason = error.reason;
  const rejection = error instanceof MediaImportRejectedError ? error.rejection : undefined;
  if (reason === 'no-disk-space' && rejection?.reason === reason) {
    if (rejection.waitingForImports) return { ok: false, failure: { code, reason, waitingForImports: true } };
    const { fileBytes, freeBytes, neededBytes } = rejection;
    if (fileBytes !== undefined && freeBytes !== undefined && neededBytes !== undefined) {
      return { ok: false, failure: { code, reason, diskSpace: { fileBytes, freeBytes, neededBytes } } };
    }
  }
  if ((reason === 'import-failed' || reason === 'media-write-failed') && code === 'capability_execution_failed') {
    const problem = error instanceof AssetImportError ? error.cause : error;
    if (providerMediaSaveFailure(problem) === 'no-disk-space') reason = 'no-disk-space';
    const fsError = problem as NodeJS.ErrnoException & { dest?: string } | null;
    // copyFile can report the source path for a failure on either side. Only a one-path error identifies the endpoint.
    const permission = fsError?.code === 'EACCES' || fsError?.code === 'EPERM';
    const singlePath = typeof fsError?.path === 'string' && !fsError.dest ? fsError.path : undefined;
    const failedAtSource = Boolean(nativeSource && singlePath && path.relative(nativeSource, singlePath) === '');
    if (fsError?.code === 'EROFS' || (permission && singlePath && !failedAtSource)) {
      reason = 'project-not-writable';
    } else if (permission && failedAtSource) {
      reason = 'source-unreadable';
    }
  }
  return { ok: false, failure: { code, reason } };
}

/**
 * 只有可撤回的本地选择传请求号；匿名导入、拷贝文件、懒自愈仍可同时进行。
 * 登记里回 null = 停下；懒自愈自己会合法地回 null
 * （本就可播 / 无法处理），所以结果先装进箱子，箱子是 null 才是停下。
 */
function runImport<T>(
  imports: IpcRequestRegistry,
  sender: IpcRequestSender,
  assertCurrent: (() => void) | undefined,
  work: (signal: AbortSignal) => Promise<T>,
  requestId = "",
): Promise<{ result: T } | null> {
  return imports.run(sender, requestId, assertCurrent, async (signal) => ({ result: await work(signal) }));
}

function importRequestId(payload: unknown): string {
  const id = (payload as { requestId?: unknown } | null)?.requestId;
  return typeof id === "string" && id.length <= 128 && id === id.trim() ? id : "";
}

async function observeAssetImport<T>(work: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await work();
    recordTaskSettlement('asset.import', Date.now() - startedAt, { result: 'success' });
    return result;
  } catch (error) {
    recordTaskSettlement('asset.import', Date.now() - startedAt, () => {
      const { code } = surfacePortFailure(error);
      if (code === 'capability_cancelled' || (error instanceof Error && error.name === 'AssetImportCancelledError')) return { result: 'cancelled' };
      return { result: 'failure', ...projectDomainProblem('mcp', code) };
    });
    throw error;
  }
}

async function importAssetResult(
  payload: unknown,
  capture: () => (() => void) | undefined,
  allowSourcePath: boolean,
  imports: IpcRequestRegistry,
  sender: Electron.WebContents,
): Promise<AssetImportResult<unknown>> {
  let rejectReason: AssetImportFailure['reason'] = 'import-failed';
  try {
    const asset = await observeAssetImport(async () => {
      const assertCurrent = capture();
      const requestId = importRequestId(payload);
      // 先登记，再加载导入模块。点停可能紧跟在 invoke 后，不能漏掉这一段。
      const done = await runImport(imports, sender, assertCurrent, async (signal) => {
        const { importLocalFile } = await import('./localFileImport');
        signal.throwIfAborted();
        let active = true;
        // 回复原发起方。匿名调用、字节通道和非标地址继续沿用原回执。
        const unowned = allowSourcePath && isJsonRecord(payload) && !String(payload.ownerNodeId || '').trim();
        const requestProgress: NativeImportProgress | undefined = unowned && /^[A-Za-z0-9_-]{1,128}$/.test(requestId)
          ? {
              requestId,
              send(progress) {
                if (!active || signal.aborted || sender.isDestroyed()) return;
                try {
                  assertCurrent?.();
                  sender.send('nomi:assets:localization-started', progress);
                } catch (error) {
                  active = false;
                  ignoreExpectedError('asset-import-progress-recipient-gone', error);
                }
              },
            }
          : undefined;
        try {
          const result = await importLocalFile(payload as LocalFileImportPayload, { allowSourcePath, assertCurrent, signal, requestProgress });
          if (!requestProgress || !isJsonRecord(result) || !isJsonRecord(result.data)) return result;
          // 只裁剪 IPC 副本。保留项目相对路径和 nomi-local 地址，主进程仍用原记录认领预览。
          const data = { ...result.data };
          delete data.absolutePath;
          delete data.sourcePath;
          delete data.previewPath;
          return { ...result, data };
        } catch (error) {
          if (!signal.aborted && error instanceof MediaImportRejectedError) rejectReason = error.rejection.reason;
          throw error;
        } finally {
          active = false;
        }
      }, requestId);
      // 用户点停后仍可确认已入库的原片，切换项目后不能把旧回执交给新项目。
      assertCurrent?.();
      if (done) return done.result;
      if (requestId) throw new SurfacePortWireError('capability_cancelled');
      const { AssetImportCancelledError } = await import('./localFileImport');
      throw new AssetImportCancelledError();
    });
    const projectId = isJsonRecord(payload) && typeof payload.projectId === "string" ? payload.projectId.trim() : "";
    const lowStorageFreeBytes = takeLowImportStorageNotice(projectId);
    return { ok: true, asset, ...(lowStorageFreeBytes !== undefined ? { lowStorageFreeBytes } : {}) };
  } catch (error) {
    const source = allowSourcePath && isJsonRecord(payload) && typeof payload.sourcePath === 'string' ? payload.sourcePath.trim() : undefined;
    return importFailure(error, rejectReason, source);
  }
}

export function parseCopyFilesPayload(payload: unknown): { projectId: string; paths: string[] } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const raw = payload as { projectId?: unknown; paths?: unknown };
  const projectId = typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  const paths = Array.isArray(raw.paths)
    ? [...new Set(raw.paths.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean))]
    : [];
  return projectId && paths.length > 0 ? { projectId, paths } : null;
}

export function parseCopyProjectAssetPayload(payload: unknown): {
  sourceProjectId: string
  targetProjectId: string
  relativePath: string
} | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const raw = payload as { sourceProjectId?: unknown; targetProjectId?: unknown; relativePath?: unknown };
  const sourceProjectId = typeof raw.sourceProjectId === "string" ? raw.sourceProjectId.trim() : "";
  const targetProjectId = typeof raw.targetProjectId === "string" ? raw.targetProjectId.trim() : "";
  const relativePath = typeof raw.relativePath === "string" ? raw.relativePath.trim().replace(/\\/g, "/") : "";
  if (!sourceProjectId || !targetProjectId || !relativePath || relativePath.startsWith("/") || relativePath.split("/").some((segment) => segment === "..")) return null;
  return { sourceProjectId, targetProjectId, relativePath };
}

export function registerAssetsIpc(captureInteraction: ProjectInteractionCapture): void {
  const imports = createIpcRequestRegistry();
  registerCharacterLibraryIpc(captureInteraction, imports);
  // 退出时停导入：界面发起的导入请求（连临时目录一起收尾），加上任何一扇门起的导入转码
  // （Agent 的 asset.import 不走这张请求表）。两次调用都幂等，同一个函数按 quitTeardown 的语义登记两次：
  // · 可选项在 will-quit（退出已不可撤销）那一刻就挨着内置收尾链跑：立刻中止。必选项排在 Agent 收尾之后，
  //   而 Agent 收尾可能正等着一个在转码的导入落定——只靠必选项就互相等到期限，ffmpeg 在退出时还活着；
  // · 必选项排进串行收尾链、拖住退出：等进程真没了、半成品和临时目录真删了，最多 3 秒（退出预算封顶）。
  const stopImports = async () => {
    const requests = imports.drain();
    const { stopVideoImportTranscodes } = await import('./videoImportNormalize');
    await Promise.all([requests, stopVideoImportTranscodes()]);
  };
  registerQuitDrain('asset-import-abort', stopImports, { required: false });
  registerQuitDrain('asset-import-transcode', stopImports, { required: true, timeoutMs: IMPORT_QUIT_DRAIN_TIMEOUT_MS });
  // 随包片子与旧示例图所在的 resources/：第一屏、片子写进项目、「旧项目里的构建产物地址 → 项目资产」迁移都从这里读。
  // 放 `resources/` 而不是 `src/`（Vite 加内容哈希，只有渲染进程算得出地址——事故起点）或 `public/`（进包两份）；
  // `resources/**` 在 package.json > build.files 里随包走，dev（仓库根）与打包版（app.asar 根）是同一条相对路径。
  // 登记的是解析函数：用到时才取 app 路径，注册本身不依赖 Electron app 已就绪。
  registerOnboardingDemoAssetSourceDir(() => path.join(app.getAppPath(), "resources", "onboarding-demo"));
  // Explicit project/background imports retain disk identity without acquiring
  // interactive authority. Agent artifacts always provide the full binding.
  ipcMain.handle("nomi:clipboard:paste", (event) => {
    assertTrustedSender(event);
    event.sender.paste();
  });
  ipcMain.handle("nomi:clipboard:read-file-paths", (event) => {
    // 外泄面：剪贴板里的文件路径会暴露用户磁盘布局，只准主窗口读。
    assertTrustedSender(event);
    return readClipboardFilePaths(clipboard);
  });
  // Finder 拖入 / 粘贴素材库：与「上传」按钮走同一条落盘路（importLocalFile），
  // 不再另有一份只收图片的窄实现（2026-09-14 删 localFileCopy.ts）。
  ipcMain.handle("nomi:assets:copy-files", async (event, payload) => {
    assertTrustedSender(event);
    return observeAssetImport(async () => {
      const parsed = parseCopyFilesPayload(payload);
      if (!parsed) throw new Error("projectId and paths are required");
      const { importLocalFilePaths } = await import("./localFileCopy");
      const { AssetImportCancelledError } = await import("./localFileImport");
      const done = await runImport(imports, event.sender, undefined, (signal) => importLocalFilePaths(parsed.projectId, parsed.paths, "asset-library", { signal }));
      // 停下 → invoke 被拒（渲染层的约定），不是一份空的成功结果。
      if (!done) throw new AssetImportCancelledError();
      const { result } = done;
      const lowStorageFreeBytes = result.created.length ? takeLowImportStorageNotice(parsed.projectId) : undefined;
      return { ...result, ...(lowStorageFreeBytes !== undefined ? { lowStorageFreeBytes } : {}) };
    });
  });
  // 本机视频解码能力：渲染层探一次送进来，决定导入要不要转码（原来是 hardcode 白名单在猜）。
  ipcMain.handle("nomi:assets:report-video-codecs", async (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as { codecs?: unknown };
    const codecs = Array.isArray(raw.codecs) ? raw.codecs.filter((c): c is string => typeof c === "string") : [];
    const { setProbedVideoCodecs } = await import("./videoPlaybackSupport");
    setProbedVideoCodecs(codecs);
  });
  // 渲染层做导入预检用的磁盘余量快照（上限从磁盘派生，不是常量）。
  ipcMain.handle("nomi:assets:storage-capacity", async (event, payload) => {
    assertTrustedUiSender(event);
    const { readStorageCapacity } = await import("./storageCapacity");
    return readStorageCapacity(String((payload as { projectId?: unknown } | null)?.projectId || ""), true);
  });
  // 导入前问：这批原件进项目实际要新写多少（路径由 preload 从 File 上取）。量不到的那一个回 null。
  ipcMain.handle("nomi:assets:import-write-bytes", async (event, payload) => {
    assertTrustedSender(event);
    const { measureImportWriteBytesBatch } = await import("./assetImportAdmission");
    return measureImportWriteBytesBatch(payload);
  });
  // 时间轴一次问一整条：哪几个素材的文件确实不在了。和导出前是同一个判断。
  ipcMain.handle("nomi:assets:missing-files", async (event, payload) => {
    assertTrustedSender(event);
    const urls = (payload as { urls?: unknown } | null)?.urls;
    if (payload?.verifyUploadContent !== undefined) {
      const projectId = payload.verifyUploadContent?.projectId;
      if (typeof projectId !== "string" || !Array.isArray(urls) || urls.length > 500 || !urls.every((url) => typeof url === "string")) {
        throw new Error("Invalid upload verification request");
      }
      const { unverifiedLocalUploads } = await import("./localAssetFile");
      return unverifiedLocalUploads(projectId, urls);
    }
    const { missingLocalAssets } = await import("./localAssetFile");
    return missingLocalAssets(Array.isArray(urls) ? urls.filter((url): url is string => typeof url === "string") : []);
  });
  ipcMain.handle("nomi:assets:copy-project-asset", async (event, payload) => {
    assertTrustedSender(event);
    const parsed = parseCopyProjectAssetPayload(payload);
    if (!parsed) throw new Error("sourceProjectId, targetProjectId and relativePath are required");
    return copyProjectAsset(parsed);
  });
  ipcMain.handle("nomi:assets:folders-get", async (event, payload) => {
    assertTrustedSender(event);
    const { getAssetFolders } = await import("./assetFolders");
    return getAssetFolders(payload);
  });
  ipcMain.handle("nomi:assets:folders-save", async (event, payload) => {
    assertTrustedSender(event);
    const { saveAssetFolders } = await import("./assetFolders");
    return saveAssetFolders(payload);
  });
  // UI 面而非主窗专属：素材盒浮层窗的拖入导入走这条（同 nomi:assets:list 的理由）。
  ipcMain.handle("nomi:assets:import-file", async (event, payload) => {
    assertTrustedUiSender(event);
    const raw = (payload || {}) as Record<string, unknown>;
    // 字节通道不接受 renderer 自报路径；原生路径只能经 webUtils 桥进入下面的专用通道。
    return importAssetResult({ ...raw, sourcePath: undefined }, () => captureInteraction(event, raw), false, imports, event.sender);
  });
  ipcMain.handle("nomi:assets:import-native-file", async (event, payload) => {
    assertTrustedSender(event);
    return importAssetResult(payload, () => captureInteraction(event, payload), true, imports, event.sender);
  });
  ipcMain.handle("nomi:assets:cancel-import", (event, payload) => {
    assertTrustedSender(event);
    return imports.cancel(event.sender.id, importRequestId(payload));
  });
  ipcMain.handle("nomi:assets:import-remote-url", async (event, payload): Promise<AssetImportResult<unknown>> => {
    assertTrustedSender(event);
    try {
      const asset = await observeAssetImport(async () => {
        const assertCurrent = captureInteraction(event, payload);
        // 渲染层载荷不可信：expectedKind 由 importRemoteAsset 自己再读一遍，生成产物说不清就拒；来源事实不读渲染层载荷。
        return importRemoteAsset(payload, { assertCurrent, untrustedRendererIpc: true });
      });
      return { ok: true, asset };
    } catch (error) {
      return importFailure(error, error instanceof MediaImportRejectedError ? error.rejection.reason : providerMediaSaveFailure(error));
    }
  });
  // 懒自愈也是导入转码那扇门：跟着发起窗口和应用退出走，同一个排空等它真停。
  ipcMain.handle("nomi:assets:ensure-playable", async (event, payload) => {
    assertTrustedSender(event);
    const { ensurePlayableAsset, AssetImportCancelledError } = await import("./localFileImport");
    const done = await runImport(imports, event.sender, undefined, (signal) => ensurePlayableAsset(payload, { signal }));
    // 停下 → invoke 被拒；「本就可播 / 无法处理」是 ensurePlayableAsset 合法回的 null，照原样交回（不是取消）。
    if (!done) throw new AssetImportCancelledError();
    return done.result;
  });
  // 补预览：带发起项目的绑定与请求号，项目关了 / 换了 / 窗口没了 / 渲染层撤了就杀掉在途 ffmpeg（中立的请求登记 ipcRequestRegistry）。
  const previewRequests = createIpcRequestRegistry();
  ipcMain.handle("nomi:assets:ensure-preview", async (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as Record<string, unknown>;
    let assertCurrent: (() => void) | undefined;
    try { assertCurrent = captureInteraction(event, raw); } catch { return null; }
    const requestId = typeof raw.requestId === "string" ? raw.requestId.trim() : "";
    const { ensureLocalAssetPreview } = await import("./localFileImport");
    return previewRequests.run(event.sender, requestId, assertCurrent, (signal) => ensureLocalAssetPreview(raw, { signal }));
  });
  ipcMain.handle("nomi:assets:cancel-preview", (event, payload) => {
    assertTrustedSender(event);
    const requestId = typeof (payload as { requestId?: unknown } | null)?.requestId === "string" ? String((payload as { requestId: string }).requestId).trim() : "";
    return previewRequests.cancel(event.sender.id, requestId);
  });
  // 助手剪片前问一条素材哪几段有声。按了停、窗口没了就不再量；文件由主进程按项目内地址自己找。
  const soundRequests = createIpcRequestRegistry();
  ipcMain.handle("nomi:assets:read-sound", async (event, payload) => {
    assertTrustedSender(event);
    const { projectId, url, range, requestId } = (payload || {}) as { projectId?: unknown; url?: unknown; range?: { startSeconds?: unknown; endSeconds?: unknown }; requestId?: unknown };
    const startSeconds = Number(range?.startSeconds), endSeconds = Number(range?.endSeconds);
    const { readAssetSound } = await import("./assetSound");
    return soundRequests.run(event.sender, String(requestId || ""), undefined, (signal) => readAssetSound({
      projectId: String(projectId || ""), url: String(url || ""),
      ...(range && startSeconds >= 0 && endSeconds > startSeconds ? { range: { startSeconds, endSeconds } } : {}),
    }, signal));
  });
  ipcMain.handle("nomi:assets:cancel-read-sound", (event, payload) => {
    assertTrustedSender(event);
    return soundRequests.cancel(event.sender.id, String((payload as { requestId?: unknown } | null)?.requestId || ""));
  });
  // 随包片子 → 他自己项目里的素材和对话（拿稳定 nomi-local URL；构建产物 URL 不配写进用户数据）。
  ipcMain.handle("nomi:assets:seed-first-film", async (event, payload) => {
    assertTrustedSender(event);
    const { seedFirstFilm } = await import("../onboarding/demoAssetSeed");
    return seedFirstFilm(payload);
  });
  ipcMain.handle("nomi:assets:download", async (event, payload) => {
    assertTrustedSender(event);
    const { downloadAssetToDisk } = await import("./downloadAsset");
    return downloadAssetToDisk(payload);
  });
  // 自动另存：生成完成时渲染层调这里，把生成物静默复制一份到用户目录（best-effort，关/失败不打断生成）。
  ipcMain.handle("nomi:assets:auto-save", async (event, payload) => {
    assertTrustedSender(event);
    const offGeneration = currentAutoSaveOffGeneration();
    const { autoSaveAssetToDisk } = await import("./autoSaveAsset");
    const p = (payload || {}) as { url?: unknown; suggestedName?: unknown };
    return autoSaveAssetToDisk(String(p.url || ""), String(p.suggestedName || ""), offGeneration);
  });
  // 集中设置页「文件与保存」：读/写自动另存开关+目录、选目录。
  ipcMain.handle("nomi:settings:auto-save-get", async (event) => {
    assertTrustedSender(event);
    return (await import("./autoSaveAsset")).readAutoSaveSettings();
  });
  ipcMain.handle("nomi:settings:auto-save-set", async (event, payload) => {
    assertTrustedSender(event);
    const p = (payload || {}) as Partial<AutoSavePrefs>;
    const { readAutoSaveSettings } = await import("./autoSaveAsset");
    // 写成后用这次规范化的值给回执，临时读锁不能把一次成功提交报成失败。
    return readAutoSaveSettings(setAutoSavePrefs({ enabled: Boolean(p.enabled), dir: String(p.dir || "") }));
  });
  ipcMain.handle("nomi:settings:pick-dir", async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return { dir: result.canceled || !result.filePaths[0] ? "" : result.filePaths[0] };
  });
}
