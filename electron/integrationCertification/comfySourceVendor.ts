import crypto from "node:crypto";
import { mutateCatalog, readCatalog } from "../catalog/catalogStore";
import { isCandidateVendor } from "../catalog/stagedVendorIdentity";
import { COMFYUI_VENDOR_KEY, isComfyuiVendor } from "../catalog/types";

/**
 * Resolve (or initialize disabled) the non-candidate ComfyUI source vendor for
 * a frozen endpoint baseUrl so workflow staging anchors to the root instance.
 */
export function ensureComfySourceVendorKey(input: { baseUrl?: string; name?: string }): string {
  const baseUrl =
    String(input.baseUrl || "")
      .trim()
      .replace(/\/+$/, "") || "http://127.0.0.1:8188";
  const catalog = readCatalog();
  const existing = catalog.vendors.find(
    (vendor) => isComfyuiVendor(vendor) && !isCandidateVendor(vendor) && String(vendor.baseUrlHint || "").replace(/\/+$/, "") === baseUrl,
  );
  let sourceVendorKey = existing?.key || COMFYUI_VENDOR_KEY;
  if (
    !existing &&
    catalog.vendors.some(
      (vendor) => vendor.key === sourceVendorKey && String(vendor.baseUrlHint || "").replace(/\/+$/, "") !== baseUrl,
    )
  ) {
    sourceVendorKey = `comfyui-local-${crypto.createHash("sha256").update(baseUrl).digest("hex").slice(0, 10)}`;
  }
  if (!existing) {
    mutateCatalog((tx) => {
      tx.upsertVendor({
        key: sourceVendorKey,
        name: input.name || "本地 ComfyUI",
        enabled: false,
        baseUrlHint: baseUrl,
        authType: "none",
      });
    });
  }
  return sourceVendorKey;
}
