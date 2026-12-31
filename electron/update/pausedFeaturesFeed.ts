// 去官网取「暂时停用」名单。只在后台取，没人等它：取不到、取慢了，软件照常开、照常用。
// 请求是一次不带参数的 GET，只报 Nomi 和版本号，认不出是谁、哪台电脑。不报名字，机房里的电脑会被官网前面的防机器人挡下（403）。
import path from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import { hardenedFetchText } from "../hardenedFetch";
import { assertTrustedSender } from "../ipcSenderGuard";
import { isJsonRecord } from "../jsonUtils";
import { logWarn } from "../logging/logger";
import { outsidePaidDispatch } from "../outboundDispatchEvidence";
import { getSettingsRoot } from "../settings/settingsRoot";
import { readPausedList, type PausableFeature } from "../shared/contracts/pausedFeatures";
import { isAutomatedLaunch } from "../telemetry/telemetryEvents";
import { createAutoCheckScheduler } from "./autoCheck";
import { adoptPausedList, announcePausedChange, onPausedChange, pausedNow } from "./pausedFeatures";

const LIST_URL = "https://nomiaqm.com/paused-features.json";
const FILE_NAME = "paused-features.json";
export const PAUSED_LIST_FIRST_DELAY_MS = 2_000;
export const PAUSED_LIST_INTERVAL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;
/** 名单没变也隔这么久重记一次时间：一直开着的软件，断网那一刻存着的那份不至于已经旧了一天。 */
const RESAVE_AFTER_MS = 60 * 60 * 1000;

type Stored = { version: 1; fetchedAt: number; text: string };
const NEVER_FETCHED: Stored = { version: 1, fetchedAt: 0, text: "" };

const isStored = (value: unknown): boolean =>
  isJsonRecord(value) && value.version === 1 && typeof value.fetchedAt === "number" && typeof value.text === "string";

/** 走查用本机的假名单；正常打开的正式版不看这个变量。 */
const walkListUrl = (): string | undefined =>
  !app.isPackaged || isAutomatedLaunch() ? process.env.NOMI_PAUSED_LIST_URL?.trim() || undefined : undefined;

export function startPausedFeatures(filePath: string = path.join(getSettingsRoot(), FILE_NAME)): { stop: () => void } {
  let stored = readConfigFileOrDefault<Stored>(filePath, () => NEVER_FETCHED, isStored);
  if (stored.fetchedAt) adoptPausedList(readPausedList(stored.text).list, stored.fetchedAt);

  const refresh = async (): Promise<void> => {
    try {
      const { text, truncated } = await outsidePaidDispatch(() => hardenedFetchText(walkListUrl() ?? LIST_URL, {
        timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_BYTES, allowRedirect: false,
        headers: { "User-Agent": `Nomi/${app.getVersion()}` },
      }));
      if (truncated) throw new Error("paused-features list is too large");
      const { list, problems } = readPausedList(text);
      if (problems.length) logWarn("update", "paused-list-problems", { problems: problems.length });
      const fetchedAt = Date.now();
      adoptPausedList(list, fetchedAt);
      if (text !== stored.text || fetchedAt - stored.fetchedAt > RESAVE_AFTER_MS) {
        stored = { version: 1, fetchedAt, text };
        writeConfigFileAtomic(filePath, stored);
      }
    } finally {
      announcePausedChange();
    }
  };

  const scheduler = createAutoCheckScheduler({
    // 走查默认不出网；给了假地址才取。
    enabled: () => Boolean(walkListUrl()) || (app.isPackaged && !isAutomatedLaunch()),
    busy: () => false,
    run: refresh,
    firstDelayMs: PAUSED_LIST_FIRST_DELAY_MS,
    intervalMs: PAUSED_LIST_INTERVAL_MS,
  });
  scheduler.start();
  return scheduler;
}

export function registerPausedFeaturesIpc(): void {
  // 只给界面看停了哪几样；停住哪次更新由主进程自己照办，不需要告诉界面。
  ipcMain.handle("nomi:paused-features:snapshot", (event): readonly PausableFeature[] => {
    assertTrustedSender(event);
    return pausedNow().pausedFeatures;
  });
  onPausedChange(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("nomi:paused-features:changed", pausedNow().pausedFeatures);
    }
  });
}
