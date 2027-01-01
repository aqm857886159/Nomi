import { BrowserWindow } from "electron";
import { onAntigravityConnectionChange } from "../ai/antigravityIpc";
import { logWarn } from "../logging/logger";
import { onPausedChange } from "../update/pausedFeatures";
import { refreshCatalogConnection } from "./catalogConnectionRefresh";
import { readCatalog, registerCatalogBroadcaster, republishCatalog } from "./catalogStore";
import { onDreaminaConnectionChange } from "./dreaminaLoginIpc";
import { onExternalConnectionChange, syncExternalConnections } from "./externalConnectionEvidence";
import type { Vendor } from "./types";
import { normalizedConnectionScope } from "./vendorValidationInvalidation";

function refreshFailed(error: unknown): void {
  logWarn("catalog", "connection-refresh-failed", undefined, error);
}

export function installCatalogBroadcaster(): () => Promise<void> {
  let active: ReadonlyMap<string, string> | undefined;
  let queued = false;
  const publishEvidence = () => {
    // A configuration change can invalidate several observations while its snapshot is being sent.
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      republishCatalog();
    });
  };
  async function refresh(vendors: readonly Vendor[], focus: boolean) {
    const previous = active;
    const enabled = vendors.filter(vendor => vendor.enabled);
    const next = new Map(enabled.map(vendor => [vendor.key, normalizedConnectionScope(vendor)]));
    active = next;
    syncExternalConnections(vendors);
    const changed = enabled.filter(vendor => focus || previous?.get(vendor.key) !== next.get(vendor.key));
    await Promise.all(changed.map(vendor => refreshCatalogConnection(vendor).catch(refreshFailed)));
  }

  registerCatalogBroadcaster((channel, snapshot) => {
    if (snapshot && active) void refresh(snapshot.vendors, false).catch(refreshFailed);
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
  onPausedChange(republishCatalog);
  onDreaminaConnectionChange(publishEvidence);
  onAntigravityConnectionChange(publishEvidence);
  onExternalConnectionChange(publishEvidence);
  // Called after migration and on window focus. Merely reading a catalog never launches a probe.
  return async function refreshEnabledConnection() {
    try {
      await refresh(readCatalog("shared").vendors, true);
    } catch (error) {
      refreshFailed(error);
    }
  };
}
