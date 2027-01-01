import { ANTIGRAVITY_VENDOR_KEY } from "../shared/antigravity";
import { catalogConnectionStatus, connectionRequired, bindModelConnection } from "./catalogConnection";
import { readCatalog } from "./catalogStore";
import { isExternalConnectionVendor } from "./connectionChecks";
import { dreaminaStatus } from "./dreaminaLoginIpc";
import { DREAMINA_VENDOR_SEED } from "./dreaminaVendor";
import { refreshExternalConnection, syncExternalConnections } from "./externalConnectionEvidence";
import type { Model, Vendor } from "./types";
import { normalizedConnectionScope } from "./vendorValidationInvalidation";

/** Only explicit startup, focus, settings or pre-dispatch checks can initiate external work. */
export async function refreshCatalogConnection(vendor: Vendor): Promise<void> {
  if (!vendor.enabled) return;
  if (isExternalConnectionVendor(vendor)) return refreshExternalConnection(vendor);
  if (vendor.key === DREAMINA_VENDOR_SEED.key) await dreaminaStatus();
  if (vendor.key === ANTIGRAVITY_VENDOR_KEY) await (await import("../ai/antigravityIpc")).refreshAntigravityConnection();
}

/** One fresh receipt for a new dispatch. Existing jobs use their accepted task IDs without this gate. */
export async function confirmNewModelConnection(vendor: Vendor, model: Pick<Model, "modelKey" | "modelAlias">, apiKey?: string): Promise<() => void> {
  if (isExternalConnectionVendor(vendor)) {
    const { vendors } = readCatalog("shared");
    const active = vendors.find(row => row.key === vendor.key);
    if (!active?.enabled || normalizedConnectionScope(active) !== normalizedConnectionScope(vendor)) connectionRequired(vendor);
    syncExternalConnections(vendors);
  }
  const verify = bindModelConnection(vendor, model, apiKey);
  // Antigravity performs an executable- and capability-specific discovery on the actual send path.
  if (vendor.key !== ANTIGRAVITY_VENDOR_KEY || catalogConnectionStatus(vendor, model) !== "ready") {
    await refreshCatalogConnection(vendor);
  }
  verify();
  return verify;
}
