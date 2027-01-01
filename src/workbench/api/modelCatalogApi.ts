import type { GenerationConnectionPreview, GenerationRecommendationSnapshot } from '../../../electron/shared/contracts/generationRecommendationContract'
import { getDesktopBridge, type DesktopBridge } from '../../desktop/bridge'
import { modelContextWindow } from '../../../electron/shared/modelContextWindow'
import type {
  BillingModelKind,
  ModelCatalogVendorAuthType,
  ModelCatalogVendorCredentialMode,
  ProfileKind,
  WorkbenchCatalogModelDto as ModelCatalogModelDto,
} from '../../api/desktopClient'

export type { BillingModelKind, ModelCatalogModelDto, ProfileKind }

type ModelCatalogHealthIssueCode =
  | 'catalog_empty'
  | 'vendor_disabled'
  | 'vendor_api_key_missing'
  | 'vendor_api_key_locked'
  | 'vendor_api_key_needs_resave'
  | 'model_mapping_missing'

type ModelCatalogHealthIssueDto = {
  code: ModelCatalogHealthIssueCode
  severity: 'error' | 'warning'
  message: string
  vendorKey?: string
  modelKey?: string
  kind?: BillingModelKind
}

/**
 * 目录为什么只能读不能改。`null` = 一切正常。
 * `newer_on_disk` 是本次事故里那条：盘上的配置由更新版本写入，当前版本读得出来但不许改——
 * 界面必须明说「你的配置没有丢」，而不是渲染成一个空列表。
 */
export type ModelCatalogReadOnlyDto =
  | { reason: 'newer_on_disk'; diskVersion: number; appVersion: number }
  | { reason: 'invalid_schema'; detail: string }
  | { reason: 'unreadable_file'; detail: string; quarantinedPath: string | null }

export type ModelCatalogHealthDto = {
  ok: boolean
  readOnly?: ModelCatalogReadOnlyDto | null
  counts: {
    vendors: number
    enabledVendors: number
    models: number
    enabledModels: number
    mappings: number
    enabledMappings: number
    enabledApiKeys: number
  }
  byKind: Array<{
    kind: BillingModelKind
    enabledModels: number
    executableModels: number
  }>
  issues: ModelCatalogHealthIssueDto[]
}

export type ModelCatalogVendorDto = {
  key: string
  name: string
  enabled: boolean
  hasApiKey?: boolean
  credentialMaterialSaved?: boolean
  baseUrlHint?: string | null
  authType?: ModelCatalogVendorAuthType
  authHeader?: string | null
  authQueryParam?: string | null
  credentialMode?: ModelCatalogVendorCredentialMode
  meta?: unknown
  createdAt: string
  updatedAt: string
}

function requireDesktopRuntime(feature: string): DesktopBridge {
  const desktop = getDesktopBridge()
  if (!desktop) throw new Error(`${feature} requires the Electron desktop runtime`)
  return desktop
}

export async function listWorkbenchModelCatalogVendors(): Promise<ModelCatalogVendorDto[]> {
  return await requireDesktopRuntime('model catalog').modelCatalog.listVendors() as ModelCatalogVendorDto[]
}

export async function getWorkbenchAgentModelSnapshot(revision?: number) {
  return requireDesktopRuntime('model catalog').modelCatalog.listAgentModels(revision)
}

export async function getWorkbenchModelCatalogHealth(): Promise<ModelCatalogHealthDto> {
  return await requireDesktopRuntime('model catalog').modelCatalog.health() as ModelCatalogHealthDto
}

export type ModelCatalogSnapshotDto = Readonly<{
  revision: number
  vendors: ModelCatalogVendorDto[]
  models: ModelCatalogModelDto[]
  mappings: readonly unknown[]
  health: ModelCatalogHealthDto
  generationRecommendations?: GenerationRecommendationSnapshot | null
  connectionPreview?: GenerationConnectionPreview | null
}>

export function annotateCatalogModelContextWindows(rows: readonly ModelCatalogModelDto[]): ModelCatalogModelDto[] {
  return rows.map((row) => {
    const contextWindow = modelContextWindow(row.meta, row.modelKey)
    return contextWindow === undefined ? row : { ...row, contextWindow }
  })
}

export async function getWorkbenchModelCatalogSnapshot(): Promise<ModelCatalogSnapshotDto | null> {
  const desktop = requireDesktopRuntime('model catalog')
  if (typeof desktop.modelCatalog.snapshot !== 'function') return null
  const raw = await desktop.modelCatalog.snapshot() as ModelCatalogSnapshotDto | null | undefined
  if (!raw || typeof raw !== 'object' || typeof raw.revision !== 'number') return null
  return {
    revision: raw.revision,
    vendors: Array.isArray(raw.vendors) ? raw.vendors : [],
    models: annotateCatalogModelContextWindows(Array.isArray(raw.models) ? raw.models : []),
    mappings: Array.isArray(raw.mappings) ? raw.mappings : [],
    health: raw.health,
    generationRecommendations: raw.generationRecommendations ?? null,
    connectionPreview: raw.connectionPreview ?? null,
  }
}

export async function listWorkbenchModelCatalogModels(params?: {
  vendorKey?: string
  kind?: BillingModelKind
  enabled?: boolean
}): Promise<ModelCatalogModelDto[]> {
  const rows = await requireDesktopRuntime('model catalog').modelCatalog.listModels(params) as ModelCatalogModelDto[]
  // 目录的 `meta` 过 IPC 时还是 `unknown`。在**进入渲染层的第一处**把窗口解出来，
  // 而不是让每个读它的组件各解一遍（那正是「同一语义几份定义」的起点）。
  return annotateCatalogModelContextWindows(rows)
}

/**
 * 渠道 mapping 全表（异步 IPC）。渲染层**只经** `config/modelCatalogCache` 读它：那里载一次、按目录变更失效，
 * 组件只读内存（挂载时不许碰 IPC，2026-10-16 卡顿波可疑点 j）。
 */
export async function listWorkbenchModelCatalogMappings(): Promise<readonly unknown[] | undefined> {
  const list = await getDesktopBridge()?.modelCatalog?.listMappings?.()
  return Array.isArray(list) ? list : undefined
}

/** 启用/更新一个已存在的目录模型（恢复卡「一键启用被禁用的文本大脑」用）。 */
export async function upsertWorkbenchModelCatalogModel(payload: {
  vendorKey: string
  modelKey: string
  labelZh?: string
  kind?: BillingModelKind
  enabled?: boolean
  /** Full model metadata. Omit to preserve the stored value. */
  meta?: unknown
}): Promise<ModelCatalogModelDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.upsertModel(payload) as ModelCatalogModelDto
}
