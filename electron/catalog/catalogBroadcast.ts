import { BrowserWindow } from "electron";
import { logWarn } from "../logging/logger";
import { registerCatalogBroadcaster } from "./catalogStore";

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
}
