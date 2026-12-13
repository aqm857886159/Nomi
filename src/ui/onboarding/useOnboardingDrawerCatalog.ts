import React from 'react'
import type { Mapping } from '../../../electron/catalog/types'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DreaminaStatus } from './DreaminaMemberCard'
import type { ChipModel } from './ModelChipGroups'
import { projectModelSettingsCatalog } from './modelSettingsCatalogProjection'
import type { ModelCatalogReadOnlyDto } from '../../workbench/api/modelCatalogApi'
import { vendorFieldLossNoticeAt } from '../../../electron/shared/vendorFieldLossNotice'
import {
  hydrateModelCatalog,
  notifyModelOptionsRefresh,
  type RendererCatalogSnapshot,
} from '../../config/modelCatalogCache'
import { useCatalogStoreState } from '../../config/useModelOptions'
import { assertNever } from '../../../electron/shared/contracts/remoteState'

export type OnboardingVendorMeta = {
  name: string
  builtinPreset?: boolean
  hasApiKey: boolean
  credentialMaterialSaved?: boolean
  baseUrl: string
  enabled: boolean
  authType: string
  customCallOnly: boolean
  /** v12→v13 迁移盖的「这家的声明我补不了」标记时间戳；空/缺席 = 没盖过。见 vendorFieldLossRepair.ts。 */
  fieldLossNoticeAt?: string | null
  /** vendor.meta 原样——关掉上面那条提示时要把它写回、只去掉那一个键。 */
  raw?: unknown
}

const DREAMINA_UNCHECKED_STATUS: DreaminaStatus = {
  installed: false,
  loggedIn: false,
  totalCredit: null,
  vipLevel: '',
  notMaestroVip: false,
}

const EMPTY_MODELS: ChipModel[] = []
const EMPTY_MAPPINGS: Mapping[] = []
const EMPTY_VENDOR_META = new Map<string, OnboardingVendorMeta>()
const EMPTY_SCRIPTS = new Map<string, string>()

function projectDrawerSnapshot(snapshot: RendererCatalogSnapshot | undefined): {
  models: ChipModel[]
  mappings: Mapping[]
  vendorMeta: Map<string, OnboardingVendorMeta>
  customCallScripts: Map<string, string>
  readOnly: ModelCatalogReadOnlyDto | null
} {
  if (!snapshot) {
    return {
      models: EMPTY_MODELS,
      mappings: EMPTY_MAPPINGS,
      vendorMeta: EMPTY_VENDOR_META,
      customCallScripts: EMPTY_SCRIPTS,
      readOnly: null,
    }
  }
  const metaMap = new Map<string, OnboardingVendorMeta>()
  for (const vendor of snapshot.vendors) {
    const rawVendor = vendor as Record<string, unknown>
    metaMap.set(String(vendor.key), {
      builtinPreset: rawVendor.builtinPreset === true,
      name: String(vendor.name || vendor.key),
      hasApiKey: Boolean(vendor.hasApiKey),
      credentialMaterialSaved: vendor.credentialMaterialSaved === true,
      baseUrl: String(vendor.baseUrlHint || ''),
      enabled: vendor.enabled !== false,
      authType: String(vendor.authType || ''),
      customCallOnly: Boolean((vendor.meta as Record<string, unknown> | undefined)?.customCallOnly),
      fieldLossNoticeAt: vendorFieldLossNoticeAt(rawVendor),
      raw: vendor.meta,
    })
  }
  const projectedCatalog = projectModelSettingsCatalog(
    snapshot.models as unknown as Array<Record<string, unknown>>,
  )
  return {
    models: projectedCatalog.models,
    mappings: (Array.isArray(snapshot.mappings) ? [...snapshot.mappings] : []) as Mapping[],
    vendorMeta: metaMap,
    customCallScripts: projectedCatalog.fallbackScripts,
    readOnly: snapshot.health?.readOnly ?? null,
  }
}

export function useOnboardingDrawerCatalog(): {
  models: ChipModel[]
  mappings: Mapping[]
  vendorMeta: Map<string, OnboardingVendorMeta>
  customCallScripts: Map<string, string>
  dreaminaStatus: DreaminaStatus | null
  loaded: boolean
  bridgeMissing: boolean
  /** 这一次读为什么失败；非空时**上一份数据仍在其余字段里**，不是空目录，界面上必须看得见。 */
  loadError: string | null
  /** 目录为什么只能读不能改（`newer_on_disk` = 装过新版又装回旧版）。null = 可写。 */
  readOnly: ModelCatalogReadOnlyDto | null
  reloadFromError: () => void
  refresh: () => void
} {
  const catalogState = useCatalogStoreState()
  const [dreaminaStatus, setDreaminaStatus] = React.useState<DreaminaStatus | null>(null)
  const [dreaminaVersion, setDreaminaVersion] = React.useState(0)
  const bridge = getDesktopBridge()
  const bridgeMissing = !bridge

  React.useEffect(() => {
    const dreamina = getDesktopBridge()?.dreamina
    if (!dreamina) {
      setDreaminaStatus(null)
      return undefined
    }
    let alive = true
    setDreaminaStatus((current) => current ?? DREAMINA_UNCHECKED_STATUS)
    dreamina.status()
      .then((status) => {
        if (alive) setDreaminaStatus(status as DreaminaStatus)
      })
      .catch((error: unknown) => {
        void error
        if (alive) setDreaminaStatus((current) => current ?? DREAMINA_UNCHECKED_STATUS)
      })
    return () => {
      alive = false
    }
  }, [dreaminaVersion, catalogState.status])

  const projected = React.useMemo(() => {
    switch (catalogState.status) {
      case 'ready':
        return { ...projectDrawerSnapshot(catalogState.data), loaded: true, loadError: null as string | null }
      case 'failed':
        // 读失败保留上一份数据，只挂出失败原因（永不静默清空配置）。
        return {
          ...projectDrawerSnapshot(catalogState.stale),
          loaded: true,
          loadError: bridgeMissing ? null : catalogState.error.message,
        }
      case 'loading':
        return {
          ...projectDrawerSnapshot(catalogState.stale),
          loaded: bridgeMissing,
          loadError: null as string | null,
        }
      case 'uninitialized':
        return {
          ...projectDrawerSnapshot(undefined),
          loaded: bridgeMissing,
          loadError: null as string | null,
        }
      default:
        return assertNever(catalogState)
    }
  }, [catalogState, bridgeMissing])

  const refresh = React.useCallback(() => {
    setDreaminaVersion((value) => value + 1)
    notifyModelOptionsRefresh('all')
    void hydrateModelCatalog({ force: true })
  }, [])

  const reloadFromError = React.useCallback(() => {
    setDreaminaVersion((value) => value + 1)
    void hydrateModelCatalog({ force: true })
  }, [])

  return {
    models: projected.models,
    mappings: projected.mappings,
    vendorMeta: projected.vendorMeta,
    customCallScripts: projected.customCallScripts,
    dreaminaStatus,
    loaded: projected.loaded,
    bridgeMissing,
    loadError: projected.loadError,
    readOnly: projected.readOnly,
    reloadFromError,
    refresh,
  }
}
