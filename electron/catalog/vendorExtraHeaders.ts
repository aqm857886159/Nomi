import type { JsonRecord } from "../jsonUtils";
import type { Vendor } from "./types";

/**
 * Read user-supplied custom request headers off a vendor. Stored under
 * `vendor.meta.extraHeaders` (a string→string map) by the manual-entry form so
 * relay/proxy gateways that need an extra auth header work without us hardcoding
 * per-provider knowledge. Returns undefined when none are set.
 */
export function extractVendorExtraHeaders(vendor: Vendor): Record<string, string> | undefined {
  const meta = vendor.meta as JsonRecord | undefined;
  const raw = meta?.extraHeaders;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const byCanonical = new Map<string, { name: string; value: string }>();
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const k = key.trim();
    const v = value.trim();
    if (!k || !v) continue;
    const canonical = k.toLowerCase();
    if (!byCanonical.has(canonical)) byCanonical.set(canonical, { name: k, value: v });
  }
  if (byCanonical.size === 0) return undefined;
  const out: Record<string, string> = {};
  for (const entry of byCanonical.values()) out[entry.name] = entry.value;
  return out;
}
