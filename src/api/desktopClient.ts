
import { getDesktopBridge } from '../desktop/bridge'
import type {
  AgentChatAttachment,
  AgentChatResponse,
  AgentChatUsage,
} from '../../electron/shared/contracts/agentChatContracts'
import type { VendorAuthType } from '../../electron/shared/catalog/vendorAuth'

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

type ModelCatalogModelDto = {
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

type ModelCatalogImportConflictDto = {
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
