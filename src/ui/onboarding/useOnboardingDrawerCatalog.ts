import React from 'react'
import { notify } from '../notificationPolicy'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import type { Mapping } from '../../../electron/catalog/types'
import { dreaminaConnectionUsable, type CatalogConnectionStatus } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { connectionStatusFromCatalog, readCatalogConnectionStatus } from '../../../electron/shared/modelStatusPresentation'
import { getDesktopBridge } from '../../desktop/bridge'
import type { IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import { logRendererWarn } from '../../desktop/rendererLog'
import { matchesVerification, type IntegrationVerificationHandoff, type OpenComfyVerification } from './comfyuiVerification'
import {
  createModelSettingsNavigation,
  currentModelSettingsPage,
  pruneStaleIntegrationPages,
  resolveSelfCheckBackNavigation,
  type ModelSettingsNavigation,
  type ModelSettingsPage,
} from './modelSettingsNavigation'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import { isAdapterRunTerminal } from './adapterVerificationViewModel'
import type { CertificationIntentKey } from './certificationIntentKey'
import { CertificationUiError, certificationFailureMessage } from './certificationFailureMessage'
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
import { INTEGRATION_STAGES, type IntegrationStage } from '../../../electron/shared/integrationContract'

export type OnboardingVendorMeta = {
  name: string
  builtinPreset?: boolean
  hasApiKey: boolean
  credentialMaterialSaved?: boolean
  connectionStatus?: CatalogConnectionStatus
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
  loggedIn: null,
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
      connectionStatus: readCatalogConnectionStatus(rawVendor.connectionStatus),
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
  const [dreaminaChecking, setDreaminaChecking] = React.useState(false)
  const [dreaminaVersion, setDreaminaVersion] = React.useState(0)
  const bridge = getDesktopBridge()
  const bridgeMissing = !bridge

  React.useEffect(() => {
    const dreamina = getDesktopBridge()?.dreamina
    if (!dreamina) {
      setDreaminaStatus(null)
      setDreaminaChecking(false)
      return undefined
    }
    let alive = true
    setDreaminaStatus((current) => current ?? DREAMINA_UNCHECKED_STATUS)
    setDreaminaChecking(true)
    dreamina.status()
      .then((status) => {
        if (alive) setDreaminaStatus(status)
      })
      .catch((error: unknown) => {
        void error
        if (alive) setDreaminaStatus((current) => current ? { ...current, loggedIn: null } : DREAMINA_UNCHECKED_STATUS)
      })
      .finally(() => {
        if (alive) setDreaminaChecking(false)
      })
    return () => {
      alive = false
    }
  }, [dreaminaVersion, bridgeMissing])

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

  // The immediate read supplies membership details. The catalog owns readiness,
  // including ready → ready refreshes of the snapshot while the drawer is open.
  const dreaminaEvidence = connectionStatusFromCatalog({
    connectionStatus: projected.vendorMeta.get('dreamina')?.connectionStatus,
    models: projected.models.filter(model => model.vendorKey === 'dreamina'),
  }) ?? (dreaminaChecking ? 'checking' : dreaminaConnectionUsable(dreaminaStatus) === false ? 'unreachable' : 'unknown')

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
    dreaminaStatus: dreaminaStatus ? { ...dreaminaStatus, connectionStatus: dreaminaEvidence } : null,
    loaded: projected.loaded,
    bridgeMissing,
    loadError: projected.loadError,
    readOnly: projected.readOnly,
    reloadFromError,
    refresh,
  }
}

export function useOnboardingPageFeedback(page: ModelSettingsPage) {
  // A draft's editable fields are content, never a notification identity.
  const feedbackOwner = page.type === 'connection'
    ? JSON.stringify([page.type, page.vendorKey, page.focus, page.workflowModelKey, page.workflowRequestId])
    : JSON.stringify(page)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const reportError = React.useCallback((reason: string, message: string) => {
    notify({ identity: `model-settings:${feedbackOwner}`, reason, message, type: 'error', level: 'inline',
      present: (text) => setErrors((current) => ({ ...current, [feedbackOwner]: text })) })
  }, [feedbackOwner])
  return { reportError, message: errors[feedbackOwner] }
}

export function useOnboardingCatalogActions(
  refresh: () => void,
  reportError: (reason: string, message: string) => void,
) {
  const { t } = useTranslation()
  const handleDelete = React.useCallback(
    async (rows: ChipModel[]) => {
      const bridge = getDesktopBridge()
      if (!bridge || rows.length === 0) return
      const single = rows.length === 1
      const ok = (single && rows[0].unlisted) || await confirmDialog({
        title: single
          ? t('onboardingProviders.drawer.deleteModel')
          : t('onboardingProviders.drawer.deleteModels', { count: rows.length }),
        message: single
          ? t('onboardingProviders.drawer.deleteSingleMessage', { name: rows[0].labelZh })
          : t('onboardingProviders.drawer.deleteMultipleMessage', { count: rows.length }),
        confirmLabel: t('common.delete'),
        danger: true,
      })
      if (!ok) return
      reportError('delete', '')
      try {
        bridge.modelCatalog.deleteModels(rows.map((r) => ({ vendorKey: r.vendorKey, modelKey: r.modelKey })))
        refresh()
      } catch (e) {
        reportError('delete', e instanceof Error ? e.message : String(e))
      }
    },
    [refresh, reportError, t],
  )

  const handleSetEnabled = React.useCallback(
    (rows: ChipModel[], enabled: boolean) => {
      const bridge = getDesktopBridge()
      if (!bridge || rows.length === 0) return
      reportError('operation', '')
      try {
        for (const row of rows) {
          bridge.modelCatalog.upsertModel({ vendorKey: row.vendorKey, modelKey: row.modelKey, enabled })
        }
        refresh()
      } catch (e) {
        reportError('operation', e instanceof Error ? e.message : String(e))
      }
    },
    [refresh, reportError],
  )

  const handleRetype = React.useCallback(
    (row: ChipModel, kind: string) => {
      const bridge = getDesktopBridge()
      const retype = bridge?.modelCatalog.retypeModel
      if (!retype) return
      reportError('operation', '')
      try {
        retype({ vendorKey: row.vendorKey, modelKey: row.modelKey, kind })
        refresh()
      } catch (e) {
        reportError('operation', e instanceof Error ? e.message : String(e))
      }
    },
    [refresh, reportError],
  )

  return { handleDelete, handleSetEnabled, handleRetype }
}

type ObservedHandoff = {
  entry: IntegrationHandoff
  order: number
  stage?: IntegrationStage | 'checking'
}

async function readHandoffStage(getSession: (id: string) => Promise<unknown>, id: string) {
  const value = await getSession(id).catch(() => null)
  if (!value || typeof value !== 'object' || !('stage' in value)) return undefined
  return INTEGRATION_STAGES.find(stage => stage === value.stage)
}

export function useIntegrationHandoffs(
  loaded: boolean,
  refresh: () => void,
  openPage: (page: Extract<ModelSettingsPage, { type: 'add' }>) => void,
) {
  const [integrationHandoffs, setIntegrationHandoffs] = React.useState<IntegrationHandoff[]>([])
  const pendingList = React.useRef<symbol | null>(null)
  const [assisted, setAssisted] = React.useState<Pick<ObservedHandoff, 'entry' | 'order'> | null>(null)
  const knownRequests = React.useRef(new Map<string, ObservedHandoff>())
  const nextOrder = React.useRef(0)
  const openedOrder = React.useRef(0)
  const verificationRefreshTimer = React.useRef<number | null>(null)

  const publish = React.useCallback(() => {
    setIntegrationHandoffs(Array.from(knownRequests.current.values())
      .filter(item => item.entry.target !== 'credential' || item.stage === 'needs_credential')
      .map(item => item.entry))
  }, [])

  const reloadIntegrationHandoffs = React.useCallback(async () => {
    const { integrationHandoffList: list, integrationSessionGet: getSession } = getDesktopBridge()?.onboarding ?? {}
    if (!list) return
    const request = Symbol()
    pendingList.current = request
    try {
      const entries = await list()
      if (pendingList.current !== request) return
      // 先按落盘顺序登记，重叠刷新复用在途查询。列表版本只决定待办，不能撤销已观察到的会话。
      const pending = new Map<string, ObservedHandoff>()
      for (const entry of entries) {
        pending.set(entry.requestId, knownRequests.current.get(entry.requestId) ?? { entry, order: ++nextOrder.current })
      }
      knownRequests.current = pending
      pendingList.current = null
      publish()
      if (!getSession) return
      const check = async (item: ObservedHandoff) => {
        const { entry, order } = item
        if (item.stage || (entry.target !== 'credential' && entry.ownerClientId === 'nomi')) return
        item.stage = 'checking'
        let stage = await readHandoffStage(getSession, entry.sessionId)
        // 撤单前的旧快照无法区分「已保存」与「已取消」，向会话主人再确认一次。
        if (stage === 'needs_credential' && (pendingList.current || knownRequests.current.get(entry.requestId) !== item)) {
          stage = await readHandoffStage(getSession, entry.sessionId)
        }
        item.stage = stage
        if (!stage || stage === 'cancelled') return
        if (stage === 'needs_credential' && knownRequests.current.get(entry.requestId) !== item) return
        if (entry.ownerClientId !== 'nomi') {
          setAssisted(current => current && current.order >= order ? current : { entry, order })
        }
        if (stage === 'needs_credential') publish()
      }
      await Promise.all(Array.from(pending.values(), check))
    } catch (error) {
      logRendererWarn('onboarding-handoff-refresh-failed', undefined, error)
    } finally {
      if (pendingList.current === request) pendingList.current = null
    }
  }, [publish])

  const refreshAfterIntegrationVerification = React.useCallback(() => {
    if (verificationRefreshTimer.current !== null) {
      window.clearTimeout(verificationRefreshTimer.current)
      verificationRefreshTimer.current = null
    }
    refresh()
    let attempts = 0
    const tick = () => {
      refresh()
      attempts += 1
      if (attempts < 60) verificationRefreshTimer.current = window.setTimeout(tick, 500)
      else verificationRefreshTimer.current = null
    }
    verificationRefreshTimer.current = window.setTimeout(tick, 500)
  }, [refresh])
  React.useEffect(() => () => {
    if (verificationRefreshTimer.current !== null) window.clearTimeout(verificationRefreshTimer.current)
  }, [])
  React.useEffect(() => {
    if (!loaded) return
    void reloadIntegrationHandoffs()
    const subscribe = getDesktopBridge()?.onboarding?.integrationHandoffSubscribe
    const unsubscribe = subscribe?.(event => {
      // Retirement is durable before this event. Invalidate membership synchronously,
      // even if the next list call stalls or fails while a session read is in flight.
      if (event && typeof event === 'object' && 'action' in event && event.action === 'retired'
        && 'target' in event && event.target === 'credential' && 'sessionId' in event) {
        for (const [id, { entry }] of knownRequests.current) {
          if (entry.target === 'credential' && entry.sessionId === event.sessionId) knownRequests.current.delete(id)
        }
        publish()
      }
      void reloadIntegrationHandoffs()
    })
    const timer = window.setInterval(() => {
      if (!pendingList.current) void reloadIntegrationHandoffs()
    }, 1000)
    return () => {
      pendingList.current = null
      unsubscribe?.()
      window.clearInterval(timer)
    }
  }, [loaded, publish, reloadIntegrationHandoffs])
  React.useEffect(() => {
    if (!loaded) return
    const credential = integrationHandoffs.filter(item => item.target === 'credential').at(-1)
    if (!credential) return
    const order = knownRequests.current.get(credential.requestId)?.order
    if (!order || order <= openedOrder.current || (assisted && order < assisted.order)) return
    openedOrder.current = order
    openPage({ type: 'add', integrationSessionId: credential.sessionId })
  }, [loaded, integrationHandoffs, openPage, assisted])

  return { integrationHandoffs, assistedSession: assisted?.entry ?? null, setIntegrationHandoffs, reloadIntegrationHandoffs, refreshAfterIntegrationVerification }
}

export function useIntegrationHandoffNavigation({
  page,
  homeRequest,
  integrationHandoffs,
  setNavigation,
  reloadIntegrationHandoffs,
}: {
  page: ModelSettingsPage
  homeRequest: number
  integrationHandoffs: readonly IntegrationHandoff[]
  setNavigation: React.Dispatch<React.SetStateAction<ModelSettingsNavigation>>
  reloadIntegrationHandoffs: () => Promise<void>
}) {
  const workflowOpenRequestRef = React.useRef(0)
  // Keep focus on the credential session that just exited until the user leaves
  // home or explicitly opens a queued verification, regardless of list timing.
  const [focusedCredentialSessionId, setFocusedCredentialSessionId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (page.type === 'home') return
    if (page.type === 'add' && page.integrationSessionId) {
      setFocusedCredentialSessionId(page.integrationSessionId)
      return
    }
    setFocusedCredentialSessionId(null)
  }, [page])

  React.useEffect(() => {
    const active = new Set(integrationHandoffs.filter((item) => item.target === 'credential').map((item) => item.sessionId))
    setNavigation((current) => pruneStaleIntegrationPages(current, active))
  }, [integrationHandoffs, setNavigation])

  const openVerificationHandoff = React.useCallback<OpenComfyVerification>((prepared) => {
    // A late prepare cannot replace a different editor or another session's handoff.
    setNavigation((current) => currentModelSettingsPage(current) === page ? { stack: [{ type: 'home', prepared }] } : current)
    void reloadIntegrationHandoffs()
  }, [page, reloadIntegrationHandoffs, setNavigation])

  // Only manual entry may take the queue head. A delayed list or a retired request
  // must never lend the originating backend to an unrelated workflow.
  const target = page.type === 'home' ? page.prepared?.handoff : undefined
  const verificationHandoff = integrationHandoffs.find((item): item is IntegrationVerificationHandoff =>
    target ? matchesVerification(item, target)
      : item.target === 'verification' && (!focusedCredentialSessionId || item.sessionId === focusedCredentialSessionId),
  )

  const lastHomeRequest = React.useRef(homeRequest)
  React.useLayoutEffect(() => {
    if (lastHomeRequest.current === homeRequest) return
    lastHomeRequest.current = homeRequest
    setNavigation(current => {
      const active = currentModelSettingsPage(current)
      // 显式准备的交接单在别处退回后，只有用户再点模型首页才能恢复手动队列。
      if (active.type === 'home') return active.prepared && !verificationHandoff ? createModelSettingsNavigation() : current
      // 编辑器、向导和接手任务有自己的返回与确认逻辑，不能从旁清空它们。
      if (active.type === 'add' || active.type === 'verification'
        || active.type === 'script' || active.type === 'capability') return current
      return createModelSettingsNavigation()
    })
  }, [homeRequest, setNavigation, verificationHandoff])

  return {
    workflowOpenRequestRef,
    verificationHandoff,
    openVerificationHandoff,
  }
}

export async function executeModelAdaptation({
  model,
  adapt,
  adapterRuns,
  adaptationIntentKey,
  confirmConsent,
  openPage,
  recordAdapterRun,
  refresh,
  reportError,
  setAdaptStartingModel,
  t,
}: {
  model: ChipModel
  adapt: NonNullable<NonNullable<ReturnType<typeof getDesktopBridge>>['onboarding']>['httpCertificationStartExisting'] | undefined
  adapterRuns: readonly DesktopHttpCertificationRun[]
  adaptationIntentKey: CertificationIntentKey
  confirmConsent: () => Promise<boolean>
  openPage: (next: Exclude<ModelSettingsPage, { type: 'home' }>) => void
  recordAdapterRun: (run: DesktopHttpCertificationRun) => void
  refresh: () => void
  reportError: (reason: string, message: string) => void
  setAdaptStartingModel: React.Dispatch<React.SetStateAction<string | null>>
  t: TFunction
}): Promise<void> {
  reportError('adaptation', '')
  const alreadyRunning = adapterRuns.find(
    (run) =>
      run.vendorKey === model.vendorKey &&
      run.selectedModelKeys.includes(model.modelKey) &&
      !isAdapterRunTerminal(run.stage),
  )
  if (alreadyRunning) {
    openPage({ type: 'verification', runId: alreadyRunning.id })
    return
  }
  if (!adapt) {
    reportError('adaptation', t('onboardingProviders.workspace.adapter.unavailable'))
    return
  }
  if (!(await confirmConsent())) return
  const identity = `${model.vendorKey}/${model.modelKey}`
  setAdaptStartingModel(identity)
  try {
    const result = await adapt({
      entryPoint: 'manual-ui',
      idempotencyKey: adaptationIntentKey.for({
        action: 'start',
        vendorKey: model.vendorKey,
        models: [{ modelKey: model.modelKey, kind: model.kind }],
      }),
      vendorKey: model.vendorKey,
      models: [{ modelKey: model.modelKey, labelZh: model.labelZh, kind: model.kind }],
    })
    if (!result.ok) {
      adaptationIntentKey.rotate()
      throw new CertificationUiError(result.code)
    }
    adaptationIntentKey.rotate()
    recordAdapterRun(result.run)
    refresh()
    openPage({ type: 'verification', runId: result.run.id })
  } catch (error) {
    reportError(
      'adaptation',
      error instanceof CertificationUiError
        ? certificationFailureMessage(t, error.code)
        : t('modelSetup.saveFailedHint'),
    )
  } finally {
    setAdaptStartingModel((current) => (current === identity ? null : current))
  }
}

export { resolveSelfCheckBackNavigation }
