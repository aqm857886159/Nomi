import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { OnboardingWizard } from './OnboardingWizard'
import { VendorOnboardCard } from './VendorOnboardCard'
import { type ChipModel } from './ModelChipGroups'
import { CustomVendorCard } from './CustomVendorCard'
import { CustomCallEditor, type CustomCallTarget } from './CustomCallEditor'
import { consumePendingCustomCallIntent } from './customCallIntent'
import { DreaminaMemberCard } from './DreaminaMemberCard'
import { ComfyuiLocalCard } from './ComfyuiLocalCard'
import { AddComfyuiInstanceButton } from './AddComfyuiInstanceButton'
import { isComfyuiVendorKey } from '../../workbench/generationCanvas/model/comfyuiVendor'
import { NetworkSection } from './NetworkSection'
import { TikhubConnectorCard } from '../../workbench/settings/TikhubConnectorCard'
import { CODEX_LOCAL_VENDOR_KEY } from './codexLocalProvider'
import { CodexLocalImageCard } from './CodexLocalImageCard'
import { LOCAL_TEXT_VENDOR_KEY, LocalModelCard } from './LocalModelCard'
import { AntigravityConnectionCard } from './AntigravityConnectionCard'
import { useAntigravitySettings } from './useAntigravitySettings'
import { useAntigravityModelWorkspace } from './useAntigravityModelWorkspace'
import { getAntigravityModelVariant } from '../../../electron/shared/antigravityModelVariants'
import { ANTIGRAVITY_VENDOR_KEY } from '../../../electron/shared/antigravity'
import { projectOnboardingConnections } from './onboardingDrawerConnections'
import { confirmDialog } from '../../design'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import { notify } from '../notificationPolicy'
import {
  ConnectionWorkspacePage,
  ModelSettingsDetailBoundary,
  ModelUsagePage,
  ModelWorkspacePage,
  ModelWorkspaceRecovery,
  MoreBuiltinPlatformsPage,
  OtherConnectionWays,
  TikhubDataSourcePage,
} from './ModelSettingsWorkspacePages'
import { ModelCapabilityEditor } from './ModelCapabilityEditor'
import { ModelSettingsDetailDialog } from './ModelSettingsDetailDialog'
import { AdapterTaskList, AdapterTaskWorkspace } from './AdapterTaskWorkspace'
import { useProviderAdapterTasks } from './useProviderAdapterTasks'
import { adapterRunsRequiringCatalogRefresh } from './adapterTaskVisibility'
import { isAdapterRunTerminal } from './adapterVerificationViewModel'
import { useModelSettingsPageFocus } from './useModelSettingsPageFocus'
import { getDesktopBridge } from '../../desktop/bridge'
import { executeModelAdaptation, resolveSelfCheckBackNavigation, useIntegrationHandoffNavigation, useIntegrationHandoffs, useOnboardingCatalogActions, useOnboardingDrawerCatalog } from './useOnboardingDrawerCatalog'
import { DREAMINA_CONNECTION_KEY } from './onboardingDrawerConstants'
import { canConfigureModelRequestScript } from './modelRequestScriptAvailability'
import { ModelSettingsHome } from './ModelSettingsHome'
import { KnownVendorKeyConnectPage } from './KnownVendorKeyConnectPage'
import {
  buildExistingConnectionSummary,
  canAddModelsToConnection,
} from './onboardingDrawerDerivations'
import {
  backModelSettingsPage,
  finishAdapterRunNavigation,
  closeModelSettingsDialog,
  createModelSettingsNavigation,
  currentModelSettingsPage,
  modelSettingsDialogEscapeAction,
  modelSettingsDialogOwner,
  openModelSettingsDialog,
  openModelSettingsDialogPage,
  openModelSettingsConnectionPage,
  openModelSettingsPage,
  replaceModelSettingsPage,
  type ModelSettingsPage,
} from './modelSettingsNavigation'
import { useModelPageRequest, type ModelPageRequest } from './useModelPageRequest'
import { CertificationIntentKey } from './certificationIntentKey'
import { CertificationUiError, certificationFailureMessage } from './certificationFailureMessage'
import { IntegrationSelfCheckPanel, type IntegrationVerificationHandoff, type SelfCheckBackPayload } from './IntegrationSelfCheckPanel'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'

export function OnboardingDrawer({ pageRequest = null, isEditingModel, dataSourceRequested = false, homeRequest = 0 }: {
  pageRequest?: ModelPageRequest
  isEditingModel?: () => boolean
  dataSourceRequested?: boolean
  homeRequest?: number
} = {}): JSX.Element {
  const { t } = useTranslation()
  const adaptationIntentKey = React.useRef(new CertificationIntentKey())
  const [navigation, setNavigation] = React.useState(createModelSettingsNavigation)
  const page = currentModelSettingsPage(navigation)
  const feedbackOwner = JSON.stringify(page)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const reportError = React.useCallback((reason: string, message: string) => {
    notify({ identity: `model-settings:${feedbackOwner}`, reason, message, type: 'error', level: 'inline',
      present: (text) => setErrors((current) => ({ ...current, [feedbackOwner]: text })) })
  }, [feedbackOwner])
  const feedback = errors[feedbackOwner] ? <p role="alert" className="px-3 py-2 text-caption leading-relaxed text-workbench-danger">{errors[feedbackOwner]}</p> : null
  const detailDialogOwner = modelSettingsDialogOwner(navigation)
  const openPage = React.useCallback((next: Exclude<ModelSettingsPage, { type: 'home' }>) => {
    setNavigation((current) => openModelSettingsPage(current, next))
  }, [])
  const lastHomeRequest = React.useRef(homeRequest)
  React.useLayoutEffect(() => {
    if (lastHomeRequest.current === homeRequest) return
    lastHomeRequest.current = homeRequest
    setNavigation(current => {
      const active = currentModelSettingsPage(current)
      // 编辑器、向导和接手任务有自己的返回与确认逻辑，不能从旁清空它们。
      if (active.type === 'home' || active.type === 'add' || active.type === 'verification'
        || active.type === 'script' || active.type === 'capability') return current
      return createModelSettingsNavigation()
    })
  }, [homeRequest])
  const goBack = React.useCallback(() => {
    // A late save can only pop the page that started it.
    setNavigation(current => currentModelSettingsPage(current) === page ? backModelSettingsPage(current) : current)
  }, [page])
  const assistantFocus = useModelSettingsPageFocus(page, goBack)
  const openWizard = React.useCallback(
    (preset?: string, existingVendorKey?: string, initialScreen?: 'form' | 'scriptDraft') => {
      openPage({ type: 'add', ...(preset ? { preset } : {}), ...(existingVendorKey ? { existingVendorKey } : {}), ...(initialScreen ? { initialScreen } : {}) })
    },
    [openPage],
  )
  const {
    models,
    mappings,
    vendorMeta,
    customCallScripts,
    dreaminaStatus,
    loaded,
    bridgeMissing, loadError, readOnly,
    reloadFromError,
    refresh,
  } = useOnboardingDrawerCatalog()
  const { integrationHandoffs, assistedSession, setIntegrationHandoffs, reloadIntegrationHandoffs, refreshAfterIntegrationVerification } =
    useIntegrationHandoffs(loaded, refresh, openPage)
  const { selfCheckReturnOriginRef, workflowOpenRequestRef, verificationHandoff, openVerificationHandoff, clearReturnOrigin } =
    useIntegrationHandoffNavigation({ page, integrationHandoffs, setNavigation, reloadIntegrationHandoffs })
  const leaveIntegrationSelfCheck = React.useCallback(({ modelKey, baseUrl, requestId }: SelfCheckBackPayload) => {
    setIntegrationHandoffs((cur) => cur.filter((item) => item.requestId !== requestId))
    const origin = selfCheckReturnOriginRef.current
    const workflowRequestId = ++workflowOpenRequestRef.current
    const vendors = [...vendorMeta.entries()].map(([vendorKey, meta]) => ({ vendorKey, baseUrl: meta.baseUrl }))
    setNavigation((cur) => resolveSelfCheckBackNavigation(cur, {
      origin, sessionModelKey: modelKey, sessionBaseUrl: baseUrl, models, vendors, requestId: workflowRequestId,
    }))
    selfCheckReturnOriginRef.current = null
    void reloadIntegrationHandoffs()
    refresh()
  }, [models, vendorMeta, selfCheckReturnOriginRef, workflowOpenRequestRef, setIntegrationHandoffs, reloadIntegrationHandoffs, refresh])
  const [selectedVariants, setSelectedVariants] = React.useState<Record<string, string>>({})
  const antigravitySession = useAntigravitySettings(
    'vendorKey' in page && page.vendorKey === ANTIGRAVITY_VENDOR_KEY,
    refresh,
    page.type === 'model' && page.vendorKey === ANTIGRAVITY_VENDOR_KEY ? page.modelKey : undefined,
  )
  const antigravityWorkspace = useAntigravityModelWorkspace(
    page.type === 'model'
      ? models.find((model) => model.vendorKey === page.vendorKey && model.modelKey === page.modelKey)
      : undefined,
    models,
    antigravitySession,
    (modelKey) => {
      const familyKey = getAntigravityModelVariant(modelKey)?.familyKey ?? modelKey
      setSelectedVariants((current) => ({ ...current, [familyKey]: modelKey }))
      setNavigation((current) =>
        replaceModelSettingsPage(current, { type: 'model', vendorKey: ANTIGRAVITY_VENDOR_KEY, modelKey }),
      )
    },
  )
  const [customCallTarget, setCustomCallTarget] = React.useState<CustomCallTarget | null>(null)
  const [enableAfterCapability, setEnableAfterCapability] = React.useState<string | null>(null)
  const closeModelDialog = React.useCallback(() => {
    setCustomCallTarget(null)
    setEnableAfterCapability(null)
    setNavigation((current) => closeModelSettingsDialog(current))
  }, [])
  const {
    runs: adapterRuns,
    visibleRuns: visibleAdapterTaskRuns,
    recordRun: recordAdapterRun,
    cancelRun: cancelAdapterRun,
    retryRun: retryAdapterRun,
  } = useProviderAdapterTasks()
  const previousAdapterRunsRef = React.useRef(adapterRuns)
  const [adaptStartingModel, setAdaptStartingModel] = React.useState<string | null>(null)
  const connectionRecoveryRequestRef = React.useRef(0)
  const openCustomCall = React.useCallback(
    (vendorKey: string, modelKey: string) => {
      const model = models.find((item) => item.vendorKey === vendorKey && item.modelKey === modelKey)
      setCustomCallTarget({
        vendorKey,
        modelKey,
        label: model?.labelZh || modelKey,
        script: customCallScripts.get(`${vendorKey}/${modelKey}`) || '',
        draft: model?.customCallDraft,
      })
      setNavigation((current) =>
        openModelSettingsDialogPage(current, { vendorKey, modelKey }, { type: 'script', vendorKey, modelKey }),
      )
    },
    [models, customCallScripts],
  )

  // 报错卡跳转意图：挂载后（数据就绪）消费一次；抽屉已开着时再点报错卡 → 事件再消费。
  React.useEffect(() => {
    if (!loaded) return
    const consume = () => {
      const intent = consumePendingCustomCallIntent()
      if (intent) openCustomCall(intent.vendorKey, intent.modelKey)
    }
    consume()
    window.addEventListener('nomi-open-model-catalog', consume)
    return () => window.removeEventListener('nomi-open-model-catalog', consume)
  }, [loaded, openCustomCall])

  React.useEffect(() => {
    const terminalRuns = adapterRunsRequiringCatalogRefresh(previousAdapterRunsRef.current, adapterRuns)
    previousAdapterRunsRef.current = adapterRuns
    if (terminalRuns.length > 0) refresh()
  }, [adapterRuns, refresh])

  const startModelAdaptation = React.useCallback(
    (model: ChipModel): Promise<void> =>
      executeModelAdaptation({
        model,
        adapt: getDesktopBridge()?.onboarding?.httpCertificationStartExisting,
        adapterRuns,
        adaptationIntentKey: adaptationIntentKey.current,
        confirmConsent: () => confirmDialog({
          title: t('onboardingProviders.workspace.adapter.consentTitle'),
          message: t('onboardingProviders.workspace.adapter.consentMessage'),
          confirmLabel: t('onboardingProviders.workspace.adapter.consentConfirm'),
        }),
        openPage,
        recordAdapterRun,
        refresh,
        reportError,
        setAdaptStartingModel,
        t,
      }),
    [adapterRuns, openPage, recordAdapterRun, refresh, reportError, t],
  )

  const { handleDelete, handleSetEnabled, handleRetype } = useOnboardingCatalogActions(refresh, reportError)

  const {
    knownCards,
    otherVendorGroups,
    comfyuiInstances,
    comfyuiConnected,
    codexImageEnabled,
    antigravityEnabled,
    connectionTitle,
    homeConnections,
    groups, localOptions, moreBuiltinPlatforms,
  } = projectOnboardingConnections({
    models,
    vendorMeta,
    dreaminaStatus,
    openPage,
    localNames: {
      dreamina: t('onboardingProviders.dreamina.name'),
      dreaminaSubtitle: t('onboardingProviders.dreamina.subtitle'),
      codex: t('onboardingProviders.codexImage.name'),
      antigravity: t('antigravity.name'),
    },
  })
  useModelPageRequest(pageRequest, openPage, dataSourceRequested, {
    page, groups, moreBuiltinPlatforms, vendorMeta, loaded, isEditingModel, unavailable: bridgeMissing || !!loadError,
  })
  const openModelPage = (model: ChipModel) => openPage({ type: 'model', vendorKey: model.vendorKey, modelKey: model.modelKey })
  const handleCertificationStarted = React.useCallback(
    (run: DesktopHttpCertificationRun): void => {
      refresh()
      setCustomCallTarget(null)
      recordAdapterRun(run)
      setNavigation((current) => openModelSettingsPage(current, { type: 'verification', runId: run.id }))
    },
    [recordAdapterRun, refresh],
  )

  if (page.type === 'platformConnect') {
    const card = knownCards.find((candidate) => candidate.directory.vendorKey === page.vendorKey)
    if (!card) {
      return <ModelWorkspaceRecovery vendorName={page.vendorKey} modelKey="" onBack={goBack} />
    }
    return (
      <KnownVendorKeyConnectPage
        directory={card.directory}
        vendorName={translateModelDisplayText(card.meta.name)} baseUrl={card.meta.baseUrl}
        // 数量与发布提示都读主进程 availability（#765）；列表与数量同源＝传过滤后的数组，不另立 modelCount（#788）。
        models={card.vendorModels.filter((model) => model.availability?.usable === true)}
        hasApiKey={card.meta.hasApiKey} credentialMaterialSaved={card.meta.credentialMaterialSaved}
        curatedModelsPublished={card.vendorModels.some((model) => model.availability?.usable === true)}
        onBack={goBack}
        onSaved={refresh}
      />
    )
  }

  const renderConnectionDetails = (
    vendorKey: string,
    focus?: Extract<ModelSettingsPage, { type: 'connection' }>['focus'],
    workflowModelKey?: string,
    workflowRequestId?: number,
  ): JSX.Element | null => {
    const card = knownCards.find((item) => item.directory.vendorKey === vendorKey)
    if (card) return <VendorOnboardCard key={card.directory.vendorKey} directory={card.directory} vendorName={translateModelDisplayText(card.meta.name)} baseUrl={card.meta.baseUrl} hasApiKey={card.meta.hasApiKey} models={card.vendorModels} onToggleModel={(model, enabled) => handleSetEnabled([model], enabled)} onDeleteModel={(model) => void handleDelete([model])} onChanged={refresh} detailMode focus={focus} onOpenModel={openModelPage} />
    const custom = otherVendorGroups.find((group) => group.vendorKey === vendorKey)
    if (custom) return <CustomVendorCard key={custom.vendorKey} vendorKey={custom.vendorKey} name={custom.name} models={custom.models} vendorMeta={vendorMeta.get(custom.vendorKey)} onToggle={handleSetEnabled} onDelete={handleDelete} onCustomCall={(row) => openCustomCall(row.vendorKey, row.modelKey)} onRetype={handleRetype} onChanged={refresh} detailMode focus={focus} onOpenModel={openModelPage} />
    const comfy = comfyuiInstances.find((instance) => instance.key === vendorKey)
    if (comfy) {
      return (
        <ComfyuiLocalCard
          vendorKey={comfy.key}
          instanceName={translateModelDisplayText(comfy.meta.name)}
          enabled={comfy.meta.enabled}
          baseUrl={comfy.meta.baseUrl}
          models={comfy.models}
          mappings={mappings}
          onChanged={refresh}
          onVerificationRequested={(modelKey) => openVerificationHandoff({ vendorKey: comfy.key, ...(modelKey ? { modelKey } : {}) })}
          initialWorkflowModelKey={workflowModelKey}
          initialWorkflowRequestId={workflowRequestId}
          detailMode
        />
      )
    }
    if (vendorKey === DREAMINA_CONNECTION_KEY) return <DreaminaMemberCard status={dreaminaStatus} onChanged={refresh} detailMode />
    if (vendorKey === CODEX_LOCAL_VENDOR_KEY) return <CodexLocalImageCard enabled={codexImageEnabled} onChanged={refresh} detailMode />
    if (vendorKey === LOCAL_TEXT_VENDOR_KEY) return <LocalModelCard enabled={vendorMeta.get(LOCAL_TEXT_VENDOR_KEY)?.enabled ?? false} models={models.filter((m) => m.vendorKey === LOCAL_TEXT_VENDOR_KEY)} onChanged={refresh} detailMode />
    if (vendorKey === ANTIGRAVITY_VENDOR_KEY) {
      return (
        <AntigravityConnectionCard
          enabled={antigravityEnabled}
          models={models.filter((model) => model.vendorKey === ANTIGRAVITY_VENDOR_KEY)}
          selectedVariants={selectedVariants}
          session={antigravitySession}
          onChanged={refresh}
          onOpenModel={(model) => openPage({ type: 'model', vendorKey: model.vendorKey, modelKey: model.modelKey })}
        />
      )
    }
    return null
  }

  const existingConnectionSummary = (vendorKey?: string) =>
    buildExistingConnectionSummary(vendorKey, vendorKey ? connectionTitle(vendorKey) : '', models, vendorMeta)

  const renderConnectionWorkspace = (
    vendorKey: string,
    focus?: Extract<ModelSettingsPage, { type: 'connection' }>['focus'],
  ): JSX.Element => {
    return (
      <ConnectionWorkspacePage
        vendorKey={vendorKey}
        title={connectionTitle(vendorKey)}
        details={<>
          {page.type === 'connection' ? feedback : null}
          {renderConnectionDetails(
            vendorKey, focus,
            page.type === 'connection' ? page.workflowModelKey : undefined,
            page.type === 'connection' ? page.workflowRequestId : undefined,
          )}
        </>}
        canAddModels={canAddModelsToConnection(vendorKey, vendorMeta)}
        onAddModels={() => openWizard(undefined, vendorKey)}
        onBack={goBack}
      />
    )
  }

  const renderInModelDialog = (content: JSX.Element): JSX.Element => {
    if (!detailDialogOwner) return <>{feedback}{content}</>
    return (
      <>
        {renderConnectionWorkspace(detailDialogOwner.vendorKey)}
        <ModelSettingsDetailDialog
          label={detailDialogOwner.modelKey}
          onClose={closeModelDialog}
          escapeAction={modelSettingsDialogEscapeAction(navigation)}
        >
          {feedback}{content}
        </ModelSettingsDetailDialog>
      </>
    )
  }

  const renderWizard = (page: Extract<ModelSettingsPage, { type: 'add' }>): JSX.Element => {
    return (
      <OnboardingWizard
        key={page.integrationSessionId ?? page.existingVendorKey ?? page.preset ?? 'add'}
        opened
        presentation="page"
        onClose={goBack}
        onCertificationStarted={handleCertificationStarted}
        onConnectionConfigured={() => refresh()}
        initialPreset={page.preset}
        initialScreen={page.initialScreen}
        existingVendorKey={page.existingVendorKey}
        integrationSessionId={page.integrationSessionId}
        existingConnection={existingConnectionSummary(page.existingVendorKey)}
        onDirectScriptDraftCreated={(identity) => {
          setCustomCallTarget({ ...identity, script: '', draft: true })
          setNavigation((current) =>
            openModelSettingsDialogPage(current, identity, { type: 'script', vendorKey: identity.vendorKey, modelKey: identity.modelKey }),
          )
          refresh()
        }}
      />
    )
  }

  const handoff = page.type === 'add' && page.integrationSessionId ? page : null
  const interrupted = handoff ? navigation.stack.at(-2) : page
  if (handoff || interrupted?.type === 'add' || interrupted?.type === 'connection') {
    // Keep the interrupted form (manual add, picker state, or saved connection)
    // in its own React slot. The active page comes first for Back/Escape dispatch.
    return (
      <>
        {handoff && renderWizard(handoff)}
        {interrupted?.type === 'add' && (
          <div hidden={!!handoff} inert={!!handoff} className={handoff ? undefined : 'contents'}>
            {renderWizard(interrupted)}
          </div>
        )}
        {interrupted?.type === 'connection' && (
          <div hidden={!!handoff} inert={!!handoff} className={handoff ? undefined : 'contents'}>
            {renderConnectionWorkspace(interrupted.vendorKey, interrupted.focus)}
          </div>
        )}
      </>
    )
  }

  if (page.type === 'home' && verificationHandoff) {
    return (
      <IntegrationSelfCheckPanel
        key={verificationHandoff.requestId}
        handoff={verificationHandoff as IntegrationVerificationHandoff}
        onBack={leaveIntegrationSelfCheck}
        onDone={() => {
          clearReturnOrigin()
          void reloadIntegrationHandoffs()
          refreshAfterIntegrationVerification()
        }}
      />
    )
  }

  if (page.type === 'verification') {
    const run = adapterRuns.find((item) => item.id === page.runId)
    const savedKeys = new Set(models
      .filter(model => model.vendorKey === run?.vendorKey && (!model.adapterRunId || model.adapterRunId === run?.id))
      .map(model => model.modelKey))
    return renderInModelDialog(
      <AdapterTaskWorkspace
        run={run}
        savedBaseUrlFor={modelKey => run && savedKeys.has(modelKey) ? vendorMeta.get(run.vendorKey)?.baseUrl : undefined}
        assistantFocus={assistantFocus}
        assistedModelKey={page.assistedModelKey}
        onAssistedConnect={modelKey => openPage({ ...page, assistedModelKey: modelKey })}
        onBack={goBack}
        onDone={() => setNavigation((current) => finishAdapterRunNavigation(current, run, (vendorKey) => vendorMeta.has(vendorKey)))}
        onCancel={() => {
          if (run) void cancelAdapterRun(run)
        }}
        onRetry={(modelKey) => {
          if (!run) return
          reportError('retry', '')
          void retryAdapterRun(run, modelKey)
            .then((nextRun) => {
              setNavigation((current) => replaceModelSettingsPage(current, { type: 'verification', runId: nextRun.id }))
            })
            .catch(
              (error) =>
                reportError('retry', error instanceof CertificationUiError
                  ? certificationFailureMessage(t, error.code) : t('modelSetup.saveFailedHint')),
            )
        }}
        onSelfConnect={(modelKey) => {
          if (!run) return
          setCustomCallTarget(null)
          setNavigation((current) =>
            openModelSettingsDialog(current, {
              vendorKey: run.vendorKey,
              modelKey,
            }),
          )
        }}
        onRecoverConnection={(target) => {
          if (!run) return
          connectionRecoveryRequestRef.current += 1
          setNavigation((current) =>
            openModelSettingsConnectionPage(current, run.vendorKey, {
              target,
              requestId: connectionRecoveryRequestRef.current,
            }),
          )
        }}
      />,
    )
  }

  if (page.type === 'script') {
    const target = customCallTarget ?? {
      vendorKey: page.vendorKey,
      modelKey: page.modelKey,
      label:
        models.find((model) => model.vendorKey === page.vendorKey && model.modelKey === page.modelKey)?.labelZh ||
        page.modelKey,
      script: customCallScripts.get(`${page.vendorKey}/${page.modelKey}`) || '',
      draft: models.find((model) => model.vendorKey === page.vendorKey && model.modelKey === page.modelKey)
        ?.customCallDraft,
    }
    return renderInModelDialog(
      <CustomCallEditor
        target={target}
        presentation="page"
        onClose={() => {
          setCustomCallTarget(null)
          goBack()
        }}
        onSaved={refresh}
        onContinueCapability={() => {
          setCustomCallTarget(null)
          setEnableAfterCapability(`${page.vendorKey}/${page.modelKey}`)
          setNavigation((current) =>
            replaceModelSettingsPage(current, {
              type: 'capability',
              vendorKey: page.vendorKey,
              modelKey: page.modelKey,
            }),
          )
        }}
      />,
    )
  }

  if (page.type === 'capability') {
    const model = models.find((item) => item.vendorKey === page.vendorKey && item.modelKey === page.modelKey)
    return renderInModelDialog(
      <ModelCapabilityEditor
        model={model}
        vendorName={connectionTitle(page.vendorKey)}
        onBack={() => {
          setEnableAfterCapability(null)
          goBack()
        }}
        onSaved={() => {
          setEnableAfterCapability(null)
          refresh()
        }}
        enableAfterSave={enableAfterCapability === `${page.vendorKey}/${page.modelKey}`}
      />,
    )
  }

  if (page.type === 'model') {
    const model = models.find((item) => item.vendorKey === page.vendorKey && item.modelKey === page.modelKey)
    const canUseScript = canConfigureModelRequestScript(model)
    const activeRun = model
      ? adapterRuns.find(
          (run) =>
            run.vendorKey === model.vendorKey &&
            run.selectedModelKeys.includes(model.modelKey) &&
            !isAdapterRunTerminal(run.stage),
        )
      : undefined
    const modelRun = model
      ? (activeRun ??
        adapterRuns.find((run) => run.id === model.adapterRunId) ??
        adapterRuns.find((run) => run.vendorKey === model.vendorKey && run.selectedModelKeys.includes(model.modelKey)))
      : undefined
    const vendor = vendorMeta.get(page.vendorKey)
    const canAutoAdapt = Boolean(
      model &&
      vendor?.baseUrl &&
      (vendor.hasApiKey || vendor.authType === 'none') &&
      !vendor.customCallOnly &&
      !isComfyuiVendorKey(page.vendorKey) &&
      page.vendorKey !== CODEX_LOCAL_VENDOR_KEY &&
      page.vendorKey !== ANTIGRAVITY_VENDOR_KEY,
    )
    const vendorName = connectionTitle(page.vendorKey)
    const recovery = <ModelWorkspaceRecovery vendorName={vendorName} modelKey={page.modelKey} onBack={goBack} />
    return renderInModelDialog(
      <ModelSettingsDetailBoundary key={`${page.vendorKey}/${page.modelKey}`} fallback={recovery}>
        <ModelWorkspacePage
          model={model}
          connection={antigravityWorkspace}
          vendorName={vendorName}
          modelKey={page.modelKey}
          canUseScript={canUseScript}
          canAutoAdapt={canAutoAdapt}
          hasActiveRun={Boolean(activeRun)}
          hasTask={Boolean(modelRun)}
          adaptStarting={adaptStartingModel === `${page.vendorKey}/${page.modelKey}`}
          enabledLocked={Boolean(model?.customCallDraft || activeRun)}
          mappings={mappings}
          onOpenScript={() => openCustomCall(page.vendorKey, page.modelKey)}
          onStartAdapt={() => {
            if (model) void startModelAdaptation(model)
          }}
          onOpenTask={() => {
            if (!modelRun) return
            openPage({ type: 'verification', runId: modelRun.id })
          }}
          onOpenCapability={() => openPage({ type: 'capability', vendorKey: page.vendorKey, modelKey: page.modelKey })}
          onSetEnabled={(enabled) => {
            if (model && !model.customCallDraft) handleSetEnabled([model], enabled)
          }}
          onRetype={(kind) => {
            if (model) handleRetype(model, kind)
          }}
          onDelete={() => {
            if (model) void handleDelete([model])
          }}
          onBack={goBack}
        />
      </ModelSettingsDetailBoundary>,
    )
  }
  if (page.type === 'usage') return <ModelUsagePage vendor={page.vendorKey} name={connectionTitle(page.vendorKey)} onBack={goBack} />
  if (page.type === 'moreBuiltin') return <MoreBuiltinPlatformsPage platforms={moreBuiltinPlatforms} onBack={goBack} />
  if (page.type === 'tikhub') return <TikhubDataSourcePage onBack={goBack}><TikhubConnectorCard /></TikhubDataSourcePage>
  if (page.type === 'otherWays') return <OtherConnectionWays onBack={goBack} section={page.section}
    local={localOptions} builtinCount={moreBuiltinPlatforms.length}
    onMoreBuiltin={() => openPage({ type: 'moreBuiltin' })}
    onTikhub={() => openPage({ type: 'tikhub' })}
    onCustomApi={() => openWizard('newapi')} onDirectScript={() => openWizard(undefined, undefined, 'scriptDraft')}
    onImported={refresh} network={<NetworkSection />}
    footer={comfyuiConnected.length > 0 && <AddComfyuiInstanceButton onAdded={refresh} />} />
  return (
    <ModelSettingsHome
      assistedSession={assistedSession}
      connections={homeConnections}
      groups={groups}
      onOpenModel={openModelPage}
      onUsage={vendorKey => openPage({ type: 'usage', vendorKey })}
      onReplaceKey={vendorKey => openPage({ type: 'connection', vendorKey, focus: { target: 'apiKey', requestId: Date.now() } })}
      onAddress={vendorKey => openPage({ type: 'connection', vendorKey, focus: { target: 'baseUrl', requestId: Date.now() } })}
      onWays={() => openPage({ type: 'otherWays' })}
      loaded={loaded}
      bridgeMissing={bridgeMissing}
      loadError={loadError} readOnly={readOnly} onChanged={refresh}
      taskCount={visibleAdapterTaskRuns.length}
      adapterRuns={adapterRuns}
      taskContent={
        <AdapterTaskList
          runs={visibleAdapterTaskRuns}
          onOpen={(run) => openPage({ type: 'verification', runId: run.id })}
          onCancel={(run) => {
            void cancelAdapterRun(run)
          }}
        />
      }
      onReload={reloadFromError}
    />
  )
}
