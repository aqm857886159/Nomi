// 规则 auth-type-coerced-to-bearer 的测试夹具

type VendorAuthType = 'bearer' | 'header' | 'query' | 'none'

export function badCoerce(raw: Record<string, unknown>) {
  // ruleid: auth-type-coerced-to-bearer
  const a = raw.authType === 'none' ? 'none' : 'bearer'
  // ruleid: auth-type-coerced-to-bearer
  const b = raw.authType !== 'none' ? 'bearer' : 'none'
  return [a, b]
}

const VALID_AUTH_TYPES = new Set<VendorAuthType>(['bearer', 'header', 'query', 'none'])

export function goodPreserveAuth(raw: Record<string, unknown>): VendorAuthType {
  const value = String(raw.authType || '') as VendorAuthType
  // ok: auth-type-coerced-to-bearer
  return VALID_AUTH_TYPES.has(value) ? value : 'bearer'
}
