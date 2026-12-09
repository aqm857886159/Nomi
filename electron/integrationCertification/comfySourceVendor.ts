import crypto from "node:crypto";
import { readCatalog } from "../catalog/catalogStore";
import { isCandidateVendor } from "../catalog/stagedVendorIdentity";
import { COMFYUI_VENDOR_KEY, isComfyuiVendor } from "../catalog/types";

/**
 * Resolve the non-candidate ComfyUI source vendor key for a frozen endpoint
 * baseUrl so workflow staging anchors to the root instance rather than a
 * transient `--candidate-` row. Read-only: any new disabled shell is written
 * by the registered credential-destination owner (`integrationSession.ts`).
 */
export function planComfySourceVendorKey(rawBaseUrl?: string): {
  sourceVendorKey: string;
  baseUrl: string;
  needsCreate: boolean;
} {
  const baseUrl =
    String(rawBaseUrl || "")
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
  return { sourceVendorKey, baseUrl, needsCreate: !existing };
}
