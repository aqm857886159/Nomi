import { builtinVendorKeyOfKey } from "../builtinVendorIdentity";

/** A verified alternate name for the same vendor channel, price and request contract. */
export const APIMART_GEMINI_PRO = {
  modelKey: "gemini-3-pro-image-preview",
  alias: "nano-banana-pro-ext",
} as const;

export function catalogKeyForVendorAlias(vendorKey: string, key: string): string | undefined {
  if (key === APIMART_GEMINI_PRO.alias && builtinVendorKeyOfKey(vendorKey) === "apimart") return APIMART_GEMINI_PRO.modelKey;
  return undefined;
}
