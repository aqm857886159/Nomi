import type { ProviderKind } from '../desktop/providerKind'
import { getDesktopBridge } from '../desktop/bridge'
import type {
  AgentChatAttachment,
  AgentChatResponse,
  AgentChatUsage,
} from '../../electron/shared/contracts/agentChatContracts'
import type { VendorAuthType } from '../../electron/shared/catalog/vendorAuth'
import type { ModelAvailability } from '../../electron/shared/modelAvailability'
import type { ModelNameSource } from '../../electron/shared/modelArchetypes/modelNameSource'

export type AgentAttachmentPayload = AgentChatAttachment
export type AgentsChatResponseDto = AgentChatResponse
export type AgentUsage = AgentChatUsage

function requireDesktopRuntime(feature: string) {
  const desktop = getDesktopBridge()
  if (!desktop) throw new Error(`Desktop runtime is required for ${feature}`)
  return desktop
}

export type BillingModelKind = 'text' | 'image' | 'video' | 'audio' | 'model3d'

export type ProfileKind =
  | 'chat'
  | 'prompt_refine'
  | 'text_to_image'
  | 'image_to_prompt'
  | 'image_to_video'
  | 'text_to_video'
  | 'image_edit'
  | 'text_to_audio'
  | 'image_to_audio'
  | 'transcribe'
  | 'text_to_3d'
  | 'image_to_3d'

export type ModelCatalogVendorAuthType = VendorAuthType
/** Renderer projection of the code-owned credential flow. Custom vendors omit it. */
export type ModelCatalogVendorCredentialMode = 'direct-key' | 'certification'
type ModelCatalogVendorProviderKind = ProviderKind

export type WorkbenchCatalogVendorDto = {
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

export type ModelCatalogVendorDto = WorkbenchCatalogVendorDto & {
  providerKind?: ModelCatalogVendorProviderKind
}

export type ModelCatalogModelDto = {
  modelKey: string
  vendorKey: string
  modelAlias?: string | null
  labelZh: string
  kind: BillingModelKind
  enabled: boolean
  published: boolean
  publishedModes: ProfileKind[]
  meta?: unknown
  pricing?: {
    cost: number
    enabled: boolean
    createdAt?: string
    updatedAt?: string
    specCosts: Array<{
      specKey: string
      cost: number
      enabled: boolean
      createdAt?: string
      updatedAt?: string
    }>
  }
  createdAt: string
  updatedAt: string
}

export type WorkbenchCatalogModelDto = ModelCatalogModelDto & {
  /**
   * 「最近一次对账时，供应商的清单里没有列出它」——一条**旁注**，不是停用。
   *
   * 2026-09-21 起后台对账不再因为清单里查不到就替用户把模型关掉（主进程侧
   * `modelListReconciliation` 的返回类型已经构造不出 `enabled`）：清单抖动是常态，
   * 鉴权降级、网关抖动、上游改分页形状都会回一份不完整的清单，拿它去标「用户不要它了」
   * 就是把一次抖动写成状态。所以这里带出来的只是**这一句话**，界面如实说，不拦使用。
   */
  unlisted?: boolean
  /**
   * 「这个模型现在能不能用」——主进程算好随行下发的**唯一**答案
   * （`electron/shared/modelAvailability.ts`）。设置页计数、首页横幅、助手下拉、画布/分镜选择器
   * 全部读它；谁都不许在渲染层再拼一份 `vendor.enabled && hasApiKey && published`，
   * 那正是 2026-09-12 真实验收里「三个地方给两个答案」的来源（P0-10）。
   */
  availability: ModelAvailability
  /** 这个模型的格式任务正在跑（主进程从任务生命周期算出；渲染层拿不到任务状态原料）。 */
  formatInProgress?: boolean
  /**
   * 这一行发出的型号名由档案提供（'archetype'）还是就是这一行自己的 key（'row'）——主进程按这家的映射算好随行下发
   * （electron/catalog/modelNameSource.ts，唯一计算处）。渲染层的档案解析据它收窄档案，自己不再判断。
   */
  modelNameSource?: ModelNameSource
  /**
   * 这个模型的上下文窗口（token）。目录里它住在 `meta.contextWindow`，`meta` 是
   * `unknown`——渲染层要么各自解析各自校验，要么拿不到。Agent 面板的上下文环需要它当
   * 分母，所以在 `listWorkbenchModelCatalogModels` 这一层用 `modelContextWindow`
   * 解一次（和主进程组装 `NomiModelConfig` 用的是同一个 owner）。
   * 目录没写就是 `undefined`：环画灰、不给百分比，**不编一个默认窗口**。
   */
  contextWindow?: number
  customCall?: {
    modes?: Readonly<Record<string, { readonly script?: string } | undefined>>
  }
}

type HttpOperationDto = {
  method: string
  path: string
  headers?: Record<string, string>
  query?: Record<string, unknown>
  body?: unknown
  response_mapping?: Record<string, unknown>
  provider_meta_mapping?: Record<string, unknown>
}

type ModelCatalogMappingDto = {
  id: string
  vendorKey: string
  taskKind: ProfileKind
  name: string
  enabled: boolean
  create: HttpOperationDto
  query?: HttpOperationDto
  statusMapping?: Record<string, string[]>
  createdAt: string
  updatedAt: string
}

type ModelCatalogVendorApiKeyStatusDto = {
  vendorKey: string
  hasApiKey: boolean
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export type ModelCatalogImportPackageDto = {
  version: string
  exportedAt?: string
  vendors: Array<{
    vendor: {
      key: string
      name: string
      enabled?: boolean
      baseUrlHint?: string | null
      authType?: ModelCatalogVendorAuthType
      authHeader?: string | null
      authQueryParam?: string | null
      meta?: unknown
    }
    apiKey?: {
      apiKey?: string
      enabled?: boolean
    }
    models?: Array<{
      modelKey: string
      vendorKey?: string
      modelAlias?: string | null
      labelZh: string
      kind: BillingModelKind
      enabled?: boolean
      meta?: unknown
      pricing?: ModelCatalogModelDto['pricing']
    }>
    mappings?: Array<{
      id?: string
      vendorKey?: string
      taskKind: ProfileKind
      name: string
      enabled?: boolean
      requestProfile?: unknown
      requestMapping?: unknown
      responseMapping?: unknown
    }>
  }>
}

export type ModelCatalogImportConflictDto = {
  kind: 'vendor' | 'model' | 'mapping'
  vendorKey: string
  modelKey?: string
  mappingId?: string
}

export type ModelCatalogImportResultDto = {
  imported: {
    vendors: number
    models: number
    mappings: number
  }
  /** 本机已经有同一条、因此**没有被动过**的数量。导入是合并不是覆盖。 */
  kept: {
    vendors: number
    models: number
    mappings: number
  }
  /** 冲突清单：界面据此告诉用户「这几条我保留了你现在的，没有替换」。 */
  conflicts: ModelCatalogImportConflictDto[]
  errors: string[]
}

type ModelCatalogDocsFetchResultDto = {
  url: string
  finalUrl: string
  status: number
  contentType: string
  title: string | null
  text: string
  truncated: boolean
  diagnostics: string[]
}

type ModelCatalogMappingTestRequestDto = {
  modelKey?: string
  prompt?: string
  stage?: 'create' | 'query' | 'result' | string
  execute?: boolean
}

type ModelCatalogMappingTestResultDto = {
  mappingId: string
  vendorKey: string
  taskKind: ProfileKind
  stage: string
  executed: boolean
  ok: boolean
  diagnostics: string[]
  request: unknown
  response?: unknown
}

export async function upsertModelCatalogVendor(
  payload: Partial<ModelCatalogVendorDto> & Pick<ModelCatalogVendorDto, 'key' | 'name'>,
): Promise<ModelCatalogVendorDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.upsertVendor(payload) as ModelCatalogVendorDto
}

export async function deleteModelCatalogVendor(key: string): Promise<void> {
  requireDesktopRuntime('model catalog').modelCatalog.deleteVendor(key)
}

export async function upsertModelCatalogVendorApiKey(
  vendorKey: string,
  payload: { apiKey: string; enabled?: boolean },
): Promise<ModelCatalogVendorApiKeyStatusDto> {
  return await requireDesktopRuntime('model catalog').modelCatalog.upsertVendorApiKey(vendorKey, payload) as ModelCatalogVendorApiKeyStatusDto
}

export async function clearModelCatalogVendorApiKey(vendorKey: string): Promise<ModelCatalogVendorApiKeyStatusDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.clearVendorApiKey(vendorKey) as ModelCatalogVendorApiKeyStatusDto
}

export async function upsertModelCatalogModel(
  payload: Partial<ModelCatalogModelDto> & Pick<ModelCatalogModelDto, 'modelKey' | 'vendorKey' | 'labelZh' | 'kind'>,
): Promise<ModelCatalogModelDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.upsertModel(payload) as ModelCatalogModelDto
}

export async function deleteModelCatalogModel(vendorKey: string, modelKey: string): Promise<void> {
  requireDesktopRuntime('model catalog').modelCatalog.deleteModel(vendorKey, modelKey)
}

export async function upsertModelCatalogMapping(
  payload: Partial<ModelCatalogMappingDto> & Pick<ModelCatalogMappingDto, 'vendorKey' | 'taskKind' | 'name'>,
): Promise<ModelCatalogMappingDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.upsertMapping(payload) as ModelCatalogMappingDto
}

export async function deleteModelCatalogMapping(id: string): Promise<void> {
  requireDesktopRuntime('model catalog').modelCatalog.deleteMapping(id)
}

/**
 * 导出一份可搬走的配置包。**不带参数 = 永不含密钥材料**（明文与 safeStorage 密文都不含，
 * 理由与实现都在 `electron/catalog/catalogPackageFormat.ts`）。
 * 密钥不跟着包走是刻意的：包会被发群里、贴进对话、留在下载目录，而密钥一旦出门就收不回来。
 * 导入方在自己机器上逐条补 key，那一步只花十秒。
 */
export async function exportModelCatalogPackage(): Promise<ModelCatalogImportPackageDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.exportPackage() as ModelCatalogImportPackageDto
}

/**
 * 导入一份配置包。**默认合并、不覆盖**：同名条目保留本机已有的，冲突照实列出来交给用户。
 * 只有他明说「用包里的覆盖」才传 `conflictPolicy: 'replace'`。
 */
export async function importModelCatalogPackage(
  payload: ModelCatalogImportPackageDto,
  options?: { conflictPolicy?: 'keep' | 'replace' },
): Promise<ModelCatalogImportResultDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.importPackage(payload, options) as ModelCatalogImportResultDto
}

export async function fetchModelCatalogDocs(payload: { url: string }): Promise<ModelCatalogDocsFetchResultDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.fetchDocs(payload) as Promise<ModelCatalogDocsFetchResultDto>
}

export async function testModelCatalogMapping(
  id: string,
  payload: ModelCatalogMappingTestRequestDto,
): Promise<ModelCatalogMappingTestResultDto> {
  return requireDesktopRuntime('model catalog').modelCatalog.testMapping(id, payload) as Promise<ModelCatalogMappingTestResultDto>
}
