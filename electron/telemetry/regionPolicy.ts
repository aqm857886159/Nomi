import { app } from 'electron'

export function telemetryRegionPolicy(country: string) {
  switch (country.toUpperCase()) {
    case 'CN': return { regionMode: 'cn' as const, enabled: true, contentEnabled: false }
    case 'US': return { regionMode: 'us' as const, enabled: true, contentEnabled: true }
    default: return { regionMode: 'opt-in' as const, enabled: false, contentEnabled: false }
  }
}

/** Electron 直接读取系统地区。语言不等于地区，未知时不推测，也不查询网络。 */
export function localTelemetryPolicy(): ReturnType<typeof telemetryRegionPolicy> {
  try { return telemetryRegionPolicy(app.getLocaleCountryCode()) }
  catch { return telemetryRegionPolicy('') }
}
