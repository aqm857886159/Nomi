import { configuredComfyuiProbeAddress, probeComfyuiConnection } from "../comfyuiProbe";
import { probeLocalTextModelList } from "../localRuntime/localTextEndpoints";
import { LOCAL_TEXT_VENDOR_SEED } from "../localRuntime/localTextVendorSeed";
import type { ReadOnlyConnectionStatus } from "../networkErrorDetails";
import { probeCodexLoginStatus } from "./codexCliProbe";
import { CODEX_LOCAL_VENDOR_SEED } from "./codexImages";
import { isComfyuiVendor, type Vendor } from "./types";

export type ExternalConnectionProbeResult =
  | { status: "ready"; models?: readonly string[]; complete?: boolean }
  | { status: Exclude<ReadOnlyConnectionStatus, "ready"> };

export function isExternalConnectionVendor(vendor: Pick<Vendor, "key">): boolean {
  return vendor.key === LOCAL_TEXT_VENDOR_SEED.key || vendor.key === CODEX_LOCAL_VENDOR_SEED.key || isComfyuiVendor(vendor);
}

/** Addresses eligible for HTTP evidence, whether the check was scheduled or opened from settings. */
export function configuredExternalProbeAddress(vendor: Vendor): string | undefined {
  const baseUrl = vendor.baseUrlHint?.trim();
  if (!vendor.enabled || !baseUrl || (vendor.authType && vendor.authType !== "none")) return;
  if (vendor.key === LOCAL_TEXT_VENDOR_SEED.key && baseUrl !== LOCAL_TEXT_VENDOR_SEED.baseUrl) return baseUrl.replace(/\/+$/, "");
  if (isComfyuiVendor(vendor)) return configuredComfyuiProbeAddress(baseUrl);
}

/** Dispatch only the read-only check for this enabled, configured catalog connection. */
export async function probeExternalConnection(vendor: Vendor): Promise<ExternalConnectionProbeResult> {
  if (!vendor.enabled) return { status: "unknown" };
  if (vendor.key === CODEX_LOCAL_VENDOR_SEED.key) {
    const { status } = await probeCodexLoginStatus();
    if (status === "chatgpt") return { status: "ready" };
    if (status === "unknown" || status === "timeout") return { status: "unknown" };
    return { status: "unreachable" };
  }

  const address = configuredExternalProbeAddress(vendor);
  if (!address) return { status: "unknown" };
  return vendor.key === LOCAL_TEXT_VENDOR_SEED.key
    ? probeLocalTextModelList(address)
    : probeComfyuiConnection(address);
}
