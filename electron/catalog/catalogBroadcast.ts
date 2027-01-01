import { app, BrowserWindow } from "electron";
import { logWarn } from "../logging/logger";
import { onPausedChange } from "../update/pausedFeatures";
import { readCatalog, registerCatalogBroadcaster, republishCatalog } from "./catalogStore";
import { dreaminaStatus, isDreaminaConnected, onDreaminaConnectionChange } from "./dreaminaLoginIpc";
import { DREAMINA_VENDOR_SEED } from "./dreaminaVendor";

const isEnabled = (v: { key: string; enabled: boolean }) => v.key === DREAMINA_VENDOR_SEED.key && v.enabled;

export function installCatalogBroadcaster(): void {
  if (!BrowserWindow) return;
  let checkOnFocus: boolean | undefined;
  registerCatalogBroadcaster((channel, snapshot) => {
    checkOnFocus = snapshot?.vendors.some(isEnabled);
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      try {
        win.webContents.send(channel, snapshot);
      } catch (error) {
        logWarn("catalog", "window-invalidation-failed", undefined, error);
      }
    }
  });
  // 名单停住或放开一个模型，目录行的可用性就跟着变，开着的窗口当场收到。
  onPausedChange(republishCatalog);
  onDreaminaConnectionChange(republishCatalog);
  // 首次打开和从外部登录页回到 Nomi 时才查。只查启用的本地渠道，目录读取和首窗都不等 CLI。
  app.on("browser-window-focus", async () => {
    try {
      checkOnFocus ??= readCatalog("shared").vendors.some(isEnabled);
      if (checkOnFocus && isDreaminaConnected() !== true) await dreaminaStatus();
    } catch (error) {
      logWarn("catalog", "connection-refresh-failed", undefined, error);
    }
  });
}
