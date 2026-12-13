import type { LegacyTelemetryConsent, TelemetryChoice, TelemetrySettingsView } from '../../electron/shared/contracts/telemetry'

export type DesktopProjectLocation = {
  path: string
  source: 'environment' | 'custom' | 'default'
}

export type DesktopProjectLocationError =
  | 'not-directory'
  | 'not-writable'
  | 'open-failed'
  | 'managed-by-environment'
  | 'inside-app'
  | 'missing'

export type DesktopProjectLocationResult =
  | { ok: true; location: DesktopProjectLocation; canceled?: boolean }
  | { ok: false; error: DesktopProjectLocationError }

export type DesktopSettingsBridge = {
  attentionSound: import("../../electron/shared/contracts/attentionSound").AttentionSoundBridge
  projectLocation: {
    get: () => Promise<DesktopProjectLocationResult>
    check: () => Promise<DesktopProjectLocationResult>
    pick: () => Promise<DesktopProjectLocationResult>
    reset: () => Promise<DesktopProjectLocationResult>
    reveal: () => Promise<DesktopProjectLocationResult>
  }
  automationPolicy: {
    get: () => Promise<import('../../electron/shared/contracts/automationPolicyContract').AutomationPolicySettings>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/automationPolicyContract').AutomationPolicySettings>
  }
  assetRelay: {
    get: () => Promise<{ enabled: boolean; endpoint: string; hasToken: boolean }>
    set: (payload: { enabled: boolean; endpoint: string; token?: string; clearToken?: boolean }) =>
      Promise<{ enabled: boolean; endpoint: string; hasToken: boolean }>
  }
  systemPrompts: {
    get: () => Promise<import('../../electron/shared/contracts/systemPromptsContract').SystemPromptOverrides>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/systemPromptsContract').SystemPromptOverrides>
  }
  generationModelDefaults: {
    get: () => Promise<import('../../electron/shared/contracts/generationModelDefaultsContract').GenerationModelDefaults>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/generationModelDefaultsContract').GenerationModelDefaults>
  },
  vendorPreference: {
    get: () => Promise<import('../../electron/shared/contracts/vendorPreference').VendorPreferenceSettings>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/vendorPreference').VendorPreferenceSettings>
  }
  modelBoxPreference: {
    get: () => Promise<import('../../electron/shared/contracts/modelBoxPreference').ModelBoxPreferenceSettings>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/modelBoxPreference').ModelBoxPreferenceSettings>
  }
  canvasMenuPreference: {
    get: () => Promise<import('../../electron/shared/contracts/canvasMenuPreference').CanvasMenuPreferenceSettings>
    set: (payload: unknown) => Promise<import('../../electron/shared/contracts/canvasMenuPreference').CanvasMenuPreferenceSettings>
  }
  telemetry?: {
    get: () => Promise<TelemetrySettingsView>
    set: (payload: TelemetryChoice) => Promise<TelemetrySettingsView>
    migrate: (legacy: LegacyTelemetryConsent) => Promise<TelemetrySettingsView>
    markDisclosed: () => Promise<TelemetrySettingsView>
    summary: () => Promise<import('../../electron/shared/contracts/telemetry').TelemetrySummary>
    deleteAll: () => Promise<{ deletedCount: number }>
    onChanged?: (cb: (view: TelemetrySettingsView) => void) => () => void
  }
  diagnostics?: {
    exportBundle: () => Promise<import('../../electron/shared/contracts/diagnostics').DiagnosticsExportResult>
    openTraceDirectory?: (laneName?: string) => Promise<import('../../electron/shared/contracts/agentTrace').AgentTraceOpenResult>
  }
}
