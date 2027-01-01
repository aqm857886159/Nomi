import { BrowserWindow } from "electron";
import { logWarn } from "../logging/logger";
import { onPausedChange } from "../update/pausedFeatures";
import { readCatalog, registerCatalogBroadcaster, republishCatalog } from "./catalogStore";
import { dreaminaStatus, isDreaminaConnected, onDreaminaConnectionChange } from "./dreaminaLoginIpc";
import { DREAMINA_VENDOR_SEED } from "./dreaminaVendor";

const isEnabled = (v: { key: string; enabled: boolean }) => v.key === DREAMINA_VENDOR_SEED.key && v.enabled;

export function installCatalogBroadcaster(): () => Promise<void> {
  let dreaminaEnabled: boolean | undefined;
  registerCatalogBroadcaster((channel, snapshot) => {
    dreaminaEnabled = snapshot?.vendors.some(isEnabled);
    if (!BrowserWindow) return;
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
  // 由主进程在配置迁移完成后调用，避免第一次读发生在正式目录准备之前。
  return async function refreshEnabledConnection() {
    try {
      dreaminaEnabled ??= readCatalog("shared").vendors.some(isEnabled);
      if (dreaminaEnabled && isDreaminaConnected() !== true) await dreaminaStatus();
    } catch (error) {
      logWarn("catalog", "connection-refresh-failed", undefined, error);
    }
  };
}
