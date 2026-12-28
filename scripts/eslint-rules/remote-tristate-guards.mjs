// W0-A 架构波：Strict Async Tri-State & Single-Owner Store 结构防错 ESLint 规则组。
//
// 独立插件命名空间（防 flat-config 后续块覆盖）：
//   1. catalog-store-single-owner：渲染层禁止绕过 src/config/modelCatalogCache.ts 直接调用
//      modelCatalog.listModels/listVendors/listMappings/health/snapshot 或直接导入底层 API 读函数。
//   2. telemetry-store-single-owner：渲染层禁止绕过 src/workbench/settings/telemetryStore.ts
//      直接访问 bridge.settings.telemetry（防止重新引入 useState<TelemetrySettingsView | null>(null) 双轨读）。
//   3. no-silent-empty-catch：W0-A 管辖的异步目录、遥测与引导状态文件禁止空 catch 块（包括只写注释的
//      `catch { /* remain quiet */ }`），迫使失败进入显式 tri-state / 错误面或显式说明处理。
import { builtinRules } from 'eslint/use-at-your-own-risk'

const syntaxAndImportPlugin = () => ({
  rules: {
    'no-restricted-syntax': builtinRules.get('no-restricted-syntax'),
    'no-restricted-imports': builtinRules.get('no-restricted-imports'),
  },
})

const syntaxPlugin = () => ({
  rules: {
    'no-restricted-syntax': builtinRules.get('no-restricted-syntax'),
  },
})

const TEST_IGNORES = [
  '**/*.test.{ts,tsx,mts,cts}',
  '**/*.spec.{ts,tsx,mts,cts}',
  '**/*.e2e.{ts,tsx,mts,cts}',
  '**/__tests__/**',
  '**/__fixtures__/**',
  '**/testSupport/**',
  '**/*TestUtils.ts',
  '**/*.testkit.ts',
]

// ── 1. 渲染层模型目录单一读主人（src/config/modelCatalogCache.ts）──────────────────────────────
export const CATALOG_STORE_SINGLE_OWNER_MESSAGE =
  '渲染层读取模型目录必须经单一主人 src/config/modelCatalogCache.ts（useCatalogStoreState / useModelOptions / readCatalogModelByIdentity），禁止在组件或 hook 里直接调 modelCatalog.list*/health/snapshot 或直接导入 modelCatalogApi 读函数。'

const CATALOG_READ_METHOD = '/^(listAgentModels|listModels|listVendors|listMappings|health|snapshot)$/'

export const CATALOG_API_READ_IMPORTS = Object.freeze([
  'getWorkbenchAgentModelSnapshot',
  'listWorkbenchModelCatalogModels',
  'listWorkbenchModelCatalogVendors',
  'listWorkbenchModelCatalogMappings',
  'getWorkbenchModelCatalogHealth',
  'getWorkbenchModelCatalogSnapshot',
])

export const catalogStoreSingleOwnerSelectors = [
  {
    selector: `MemberExpression[object.property.name="modelCatalog"][computed=false][property.name=${CATALOG_READ_METHOD}]`,
    message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: `MemberExpression[object.property.name="modelCatalog"][computed=true][property.value=${CATALOG_READ_METHOD}]`,
    message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: `MemberExpression[object.name="modelCatalog"][computed=false][property.name=${CATALOG_READ_METHOD}]`,
    message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: `MemberExpression[object.name="modelCatalog"][computed=true][property.value=${CATALOG_READ_METHOD}]`,
    message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: `VariableDeclarator[init.property.name="modelCatalog"] > ObjectPattern > Property[key.name=${CATALOG_READ_METHOD}]`,
    message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
  },
]

export const CATALOG_STORE_OWNER_EXEMPTIONS = Object.freeze([
  'src/devlab/**',
  'src/config/modelCatalogCache.ts',
  'src/workbench/api/modelCatalogApi.ts',
  'src/workbench/generationCanvas/runner/catalogTaskResolve.ts',
  'src/workbench/ai/resolveUsableAssistantModelPref.ts',
])

// ── 2. 渲染层遥测设置单一读主人（src/workbench/settings/telemetryStore.ts）─────────────────────
export const TELEMETRY_STORE_SINGLE_OWNER_MESSAGE =
  '渲染层读写遥测隐私设置必须经单一主人 src/workbench/settings/telemetryStore.ts（useTelemetryStore / applyTelemetryChoice / deleteAllTelemetryData），禁止在组件里直接访问 settings.telemetry。'

export const telemetryStoreSingleOwnerSelectors = [
  {
    selector: 'MemberExpression[object.property.name="settings"][computed=false][property.name="telemetry"]',
    message: TELEMETRY_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: 'MemberExpression[object.property.name="settings"][computed=true][property.value="telemetry"]',
    message: TELEMETRY_STORE_SINGLE_OWNER_MESSAGE,
  },
  {
    selector: 'MemberExpression[object.name="settings"][computed=false][property.name="telemetry"]',
    message: TELEMETRY_STORE_SINGLE_OWNER_MESSAGE,
  },
]

export const TELEMETRY_STORE_OWNER_EXEMPTIONS = Object.freeze([
  'src/devlab/**',
  'src/workbench/settings/telemetryStore.ts',
  'src/workbench/onboarding/onboardingState.ts',
])

// ── 3. W0-A 异步边界禁止空 catch 静默吞错（含仅注释的 catch { /* ... */ }）─────────────────────
export const NO_SILENT_EMPTY_CATCH_MESSAGE =
  '禁止静默空 catch 块（含仅写注释的 catch { /* ... */ }）：异步读/写失败必须显式迁移至 failed / unavailable 状态或经过受控处理函数，防止异常静默折叠为空态或关闭态。'

export const noSilentEmptyCatchSelectors = [
  {
    selector: 'CatchClause[body.body.length=0]',
    message: NO_SILENT_EMPTY_CATCH_MESSAGE,
  },
]

export const NO_SILENT_EMPTY_CATCH_FILES = Object.freeze([
  'src/config/**/*.{ts,tsx}',
  'src/workbench/settings/**/*.{ts,tsx}',
  'src/workbench/onboarding/onboardingState.ts',
  'src/workbench/ai/v4/AgentPanelV4Consent.tsx',
  'src/workbench/ai/v4/useAgentPanelV4Data.ts',
  'src/workbench/ai/NoTextModelRecoveryCard.tsx',
  'src/workbench/library/useHasTextModel.ts',
  'src/ui/onboarding/useOnboardingDrawerCatalog.ts',
  'src/ui/onboarding/onboardingModelAvailability.ts',
  'src/ui/onboarding/workflowPage/useWorkflowCatalog.ts',
  'src/ui/onboarding/ModelCapabilityEditor.tsx',
  'src/ui/onboarding/useCustomCallTestRun.ts',
  'electron/catalog/catalogStore.ts',
  'electron/catalog/catalogBroadcast.ts',
  'electron/catalog/catalogSnapshotProjection.ts',
  'electron/telemetry/telemetrySettings.ts',
  'electron/settings/telemetryIpc.ts',
])

export const remoteTristateGuardBlocks = [
  {
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    ignores: [...TEST_IGNORES, ...CATALOG_STORE_OWNER_EXEMPTIONS],
    plugins: { 'catalog-store-single-owner': syntaxAndImportPlugin() },
    rules: {
      'catalog-store-single-owner/no-restricted-syntax': ['error', ...catalogStoreSingleOwnerSelectors],
      'catalog-store-single-owner/no-restricted-imports': ['error', {
        patterns: [{
          group: ['**/modelCatalogApi', '**/modelCatalogApi.ts', '**/modelCatalogApi.js'],
          importNames: [...CATALOG_API_READ_IMPORTS],
          message: CATALOG_STORE_SINGLE_OWNER_MESSAGE,
        }],
      }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    ignores: [...TEST_IGNORES, ...TELEMETRY_STORE_OWNER_EXEMPTIONS],
    plugins: { 'telemetry-store-single-owner': syntaxPlugin() },
    rules: {
      'telemetry-store-single-owner/no-restricted-syntax': ['error', ...telemetryStoreSingleOwnerSelectors],
    },
  },
  {
    files: [...NO_SILENT_EMPTY_CATCH_FILES],
    ignores: TEST_IGNORES,
    plugins: { 'no-silent-empty-catch': syntaxPlugin() },
    rules: {
      'no-silent-empty-catch/no-restricted-syntax': ['error', ...noSilentEmptyCatchSelectors],
    },
  },
]
