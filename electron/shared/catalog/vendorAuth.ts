// 供应商鉴权方式（`VendorAuthType`）跨进程单一出口（Arch Wave W0-B 收口）。
//
// 字面量列表 `VENDOR_AUTH_TYPES` 仍驻留在 `electron/shared/contracts/modelAccessCapabilities.ts`
// （R5.1 与 `tests/ux/model-access-journeys/inventory.mjs` 契约清点单的唯一字面量真源）；
// 本模块统一导出类型、集合、守卫、规整与按协议推导默认鉴权，供 `electron/` 与 `src/` 共同消费，
// 消除多处手抄 `'none' | 'bearer' | 'x-api-key' | 'query'` 联合类型及 `providerKind === 'anthropic' ? ...` 分叉。
import { VENDOR_AUTH_TYPES, type VendorAuthType } from "../contracts/modelAccessCapabilities";

export { VENDOR_AUTH_TYPES, type VendorAuthType };

export const VENDOR_AUTH_TYPE_SET: ReadonlySet<VendorAuthType> = new Set<VendorAuthType>(VENDOR_AUTH_TYPES);

export function isVendorAuthType(value: unknown): value is VendorAuthType {
  return typeof value === "string" && VENDOR_AUTH_TYPE_SET.has(value as VendorAuthType);
}

export function normalizeVendorAuthType(value: unknown, fallback: VendorAuthType = "bearer"): VendorAuthType {
  return isVendorAuthType(value) ? value : fallback;
}

/** 按协议类型推导默认鉴权方式：Anthropic 用 `x-api-key`，其余（openai-compatible / openai-responses 等）默认 `bearer`。 */
export function defaultVendorAuthTypeForProviderKind(providerKind?: string | null): VendorAuthType {
  return providerKind === "anthropic" ? "x-api-key" : "bearer";
}
