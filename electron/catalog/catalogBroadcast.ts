import { BrowserWindow } from "electron";
import { logWarn } from "../logging/logger";
import { onPausedChange } from "../update/pausedFeatures";
import { registerCatalogBroadcaster, republishCatalog } from "./catalogStore";

export function installCatalogBroadcaster(): void {
  if (!BrowserWindow) return;
  registerCatalogBroadcaster((channel, snapshot) => {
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
}
