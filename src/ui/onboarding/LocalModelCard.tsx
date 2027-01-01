/**
 * 「本地模型」接入卡（无鉴权本地文本端点的「发现 + 一键连」，仿 ComfyuiLocalCard / CodexLocalImageCard）。
 *
 * 解决的真实摩擦（可发现性缺口，非能力缺口）：the model-call core (nomiModelConfigFor) 早就能连任意 OpenAI-兼容端点（含免鉴权，
 * authType:'none'），但普通用户根本不知道「自定义供应商」能填 http://localhost:11434/v1。这张卡把已有原语
 * 接到用户摸得着的地方——自动探常见端口（Ollama 11434 / LM Studio 1234 / LocalAI 8080），一键连、拉模型列表、
 * 建档，并**诚实**告诉用户每个模型带不带得动 Agent（能力预检）。
 *
 * 零供应商专有代码（P4 通用第一）：三家都是 OpenAI-兼容，走同一条通用路径。只做**文本**——本地图像/视频
 * 已归 ComfyUI（不开并行版 P1）。没开本地服务时卡片安静不打扰。
 *
 * 建档路径复用现有自定义供应商/OpenAI-兼容那条：把种子 vendor（local-text）的 baseUrlHint 指向探到的端口 +
 * authType:'none' + 翻 enabled，再 upsertModel 一个 kind:'text' 的模型。运行时按 vendor.baseUrlHint /
 * providerKind / authType 直连 chat（见 electron/ai/vendorModelConnection.ts），不新造管线。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconServerBolt, IconPlugConnected, IconCircleCheck, IconAlertTriangle, IconRefresh,
  IconExternalLink, IconBolt, IconMessage, IconHelp, IconCheck,
} from '@tabler/icons-react'
import { getAssistantBrandIcon } from '../../config/assistantIcons'
import { DesignButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { AssistantBrandLogo } from '../../workbench/settings/SettingsPrimitives'
import { notify } from '../notificationPolicy'
import { presentModelStatus, type ConnectionStatusInput } from '../../../electron/shared/modelStatusPresentation'
import type { ChipModel } from './ModelChipGroups'
import { ModelStatusMark } from './ModelStatusMark'
import { connectionHomeStatus } from './modelSettingsHomeState'
import { FoldableModelCard } from './FoldableModelCard'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'

/** 稳定契约：与后端 electron/localRuntime/localTextVendorSeed.ts 的 vendor key 对齐。 */
export const LOCAL_TEXT_VENDOR_KEY = 'local-text'

type EndpointHit = { id: 'ollama' | 'lmstudio' | 'localai'; label: string; baseUrl: string; models: string[] }
type LocalModelTarget = { baseUrl: string; modelId: string }
type CapabilityVerdict = 'agent' | 'chat-only' | 'unknown'

/**
 * 三家运行时的展示名 + 官网（「去装它」链接）。与后端候选表同源，UI 侧用于安装引导。
 * label 是产品品牌名（不翻译），放数据里而非 JSX 字面量——品牌名不进 i18n，也别硬编码在 JSX 表达式。
 */
const RUNTIME_META: Record<EndpointHit['id'], { label: string; homepage: string }> = {
  ollama: { label: 'Ollama', homepage: 'https://ollama.com/download' },
  lmstudio: { label: 'LM Studio', homepage: 'https://lmstudio.ai' },
  localai: { label: 'LocalAI', homepage: 'https://localai.io' },
}
const RUNTIME_ORDER: ReadonlyArray<EndpointHit['id']> = ['ollama', 'lmstudio', 'localai']

type LocalModelCardProps = {
  /** vendor.enabled（父组件从 listVendors 下传，单一来源）。 */
  enabled: boolean
  baseUrl: string
  /** 该 vendor 名下已建档的模型（连上后每个模型一行，带能力徽标）。 */
  models: Array<Pick<ChipModel, 'modelKey' | 'labelZh' | 'enabled' | 'availability' | 'formatInProgress'>>
  connectionStatus?: ConnectionStatusInput['connectionStatus']
  /** 连接/断开/建档后冒泡，父组件重查 + 重新分桶。 */
  onChanged: () => void
  onOpenDetails?: () => void
  detailMode?: boolean
}

export function LocalModelCard({ enabled, baseUrl, models, connectionStatus, onChanged, onOpenDetails, detailMode = false }: LocalModelCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const catalog = getDesktopBridge()?.modelCatalog
  const [hits, setHits] = React.useState<EndpointHit[] | null>(null)
  const [probing, setProbing] = React.useState(false)
  const [busyModel, setBusyModel] = React.useState<LocalModelTarget | null>(null)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const clearError = (identity: string) => setErrors((current) => ({ ...current, [identity]: '' }))
  const reportError = (identity: string, reason: string, value: unknown) => notify({
    identity: `local-model:${identity}`, reason, type: 'error', level: 'inline',
    message: value instanceof Error ? value.message : String(value),
    present: (message) => setErrors((current) => ({ ...current, [identity]: message })),
  })
  const configuredAddress = enabled ? baseUrl.trim().replace(/\/+$/, '') : ''
  const capabilityRequest = React.useRef<LocalModelTarget | null>(null)
  const discoveryRevision = React.useRef(0)
  const [verdicts, setVerdicts] = React.useState<{ baseUrl: string; models: Record<string, CapabilityVerdict> } | null>(null)

  React.useLayoutEffect(() => () => { capabilityRequest.current = null }, [catalog])
  React.useLayoutEffect(() => {
    // Keep the manual check when the catalog refresh confirms this very selection.
    if (capabilityRequest.current?.baseUrl !== configuredAddress) {
      capabilityRequest.current = null
      setBusyModel(null)
    }
    setVerdicts((current) => current?.baseUrl === configuredAddress ? current : null)
    setProbing(false)
    return () => { discoveryRevision.current += 1 }
  }, [catalog, configuredAddress])

  const probe = React.useCallback(async () => {
    if (!catalog?.probeLocalTextEndpoints) return
    const revision = ++discoveryRevision.current
    setProbing(true)
    let discovered: EndpointHit[]
    try {
      discovered = (await catalog.probeLocalTextEndpoints()).hits
    } catch {
      discovered = []
    }
    if (revision !== discoveryRevision.current) return
    setHits(discovered)
    setProbing(false)
  }, [catalog])

  // 发现只读取服务列表。能力检查仍由用户点连接触发。
  React.useEffect(() => { void probe() }, [configuredAddress, probe])

  if (!catalog?.upsertVendor) return null

  const handleConnect = async (hit: EndpointHit, modelId: string) => {
    const request = { baseUrl: hit.baseUrl, modelId }
    capabilityRequest.current = request
    clearError(`${hit.baseUrl}/${modelId}`)
    setBusyModel(request)
    try {
      catalog.upsertVendor({ key: LOCAL_TEXT_VENDOR_KEY, enabled: true, baseUrlHint: hit.baseUrl, authType: 'none', providerKind: 'openai-compatible' })
      catalog.upsertModel({ vendorKey: LOCAL_TEXT_VENDOR_KEY, modelKey: modelId, labelZh: modelId, kind: 'text', enabled: true })
      onChanged()
      const result = await catalog.probeLocalTextCapability?.(request).catch(() => ({ verdict: 'unknown' as const }))
      if (!result || capabilityRequest.current !== request) return
      setVerdicts((current) => ({
        baseUrl: request.baseUrl,
        models: { ...(current?.baseUrl === request.baseUrl ? current.models : {}), [modelId]: result.verdict },
      }))
    } catch (error) {
      if (capabilityRequest.current === request) reportError(`${hit.baseUrl}/${modelId}`, 'connect', error)
    } finally {
      if (capabilityRequest.current === request) {
        capabilityRequest.current = null
        setBusyModel(null)
      }
    }
  }

  /** 断开某个已建档模型（删模型；名下无模型时整卡回到未连态由父组件分桶决定）。 */
  const handleDisconnect = (modelKey: string) => {
    clearError(modelKey)
    setBusyModel({ baseUrl: configuredAddress, modelId: modelKey })
    try {
      catalog.deleteModels([{ vendorKey: LOCAL_TEXT_VENDOR_KEY, modelKey }])
      if (capabilityRequest.current?.modelId === modelKey) capabilityRequest.current = null
      setVerdicts((current) => current && ({ ...current, models: { ...current.models, [modelKey]: 'unknown' } }))
      // 名下已无模型 → 停用 vendor（回到「可接入」桶）。
      if (models.length <= 1) catalog.upsertVendor({ key: LOCAL_TEXT_VENDOR_KEY, enabled: false })
      onChanged()
    } catch (e) {
      reportError(modelKey, 'disconnect', e)
    } finally {
      setBusyModel(null)
    }
  }

  const isBusy = (baseUrl: string, modelId: string) => busyModel?.baseUrl === baseUrl && busyModel.modelId === modelId
  const connectedModelKeys = new Set(models.map((m) => m.modelKey))
  const modelStatus = enabled && models.length > 0 ? connectionHomeStatus({ models, connectionStatus }) : undefined
  const statusLabel = probing
    ? t('onboardingProviders.localModel.status.detecting')
    : hits && hits.length > 0
      ? t('onboardingProviders.localModel.status.detected')
      : t('onboardingProviders.localModel.status.notDetected')

  const capabilityBadge = (verdict?: CapabilityVerdict): JSX.Element => {
    if (verdict === 'agent') {
      return (
        <span className="inline-flex items-center gap-1 text-micro text-workbench-success-ink bg-nomi-accent-soft px-2 py-0.5 rounded-full shrink-0">
          <IconBolt size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />{t('onboardingProviders.localModel.capability.agent')}
        </span>
      )
    }
    if (verdict === 'chat-only') {
      return (
        <span className="inline-flex items-center gap-1 text-micro text-nomi-ink-60 bg-nomi-ink-05 px-2 py-0.5 rounded-full shrink-0">
          <IconMessage size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />{t('onboardingProviders.localModel.capability.chatOnly')}
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 text-micro text-nomi-ink-60 bg-nomi-ink-05 px-2 py-0.5 rounded-full shrink-0">
        <IconHelp size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />{t('onboardingProviders.localModel.capability.unknown')}
      </span>
    )
  }

  const installHints = (
    <div className="flex flex-col gap-1">
      {RUNTIME_ORDER.map((id) => (
        <DesignButton
          key={id}
          type="button"
          size="xs"
          variant="subtle"
          onClick={() => window.open(RUNTIME_META[id].homepage, '_blank', 'noopener')}
          className="self-start text-micro text-nomi-ink-60 hover:text-nomi-accent"
          rightSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
        >
          {RUNTIME_META[id].label}
        </DesignButton>
      ))}
    </div>
  )

  const detectedBrand = hits?.find((hit) => hit.id === 'ollama' || hit.id === 'lmstudio')?.id

  return (
    <FoldableModelCard
      glyph={detectedBrand
        ? <AssistantBrandLogo icon={getAssistantBrandIcon(detectedBrand)} size={18} framed={false} />
        : <IconServerBolt size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} />}
      glyphTone={detectedBrand ? 'logo' : 'ink'}
      name={t('onboardingProviders.localModel.cardName')}
      subtitle={t('onboardingProviders.localModel.subtitle')}
      modelStatus={modelStatus}
      statusLabel={statusLabel}
      defaultExpanded={false}
      onOpenDetails={onOpenDetails}
      detailMode={detailMode}
    >
      {/* 已建档模型（连上后每行带能力徽标 + 断开）。 */}
      {models.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {models.map((m) => (
            <div key={m.modelKey} className="flex items-center gap-2.5 px-3 py-2 bg-nomi-ink-05 rounded-nomi-sm">
              <ModelStatusMark status={presentModelStatus(m)} variant="row" />
              <div className="flex-1 min-w-0">
                <div className="text-body-sm text-nomi-ink truncate font-mono">{translateModelDisplayText(m.labelZh)}</div>
                {errors[m.modelKey] ? <p role="alert" className="mt-1 text-caption text-workbench-danger-ink">{errors[m.modelKey]}</p> : null}
              </div>
              {capabilityBadge(m.enabled && verdicts?.baseUrl === configuredAddress ? verdicts.models[m.modelKey] : undefined)}
              <DesignButton
                type="button"
                size="xs"
                variant="subtle"
                onClick={() => handleDisconnect(m.modelKey)}
                disabled={isBusy(configuredAddress, m.modelKey)}
                className="text-micro text-nomi-ink-60 hover:text-workbench-danger-ink shrink-0"
              >
                {t('onboardingProviders.localModel.disconnect')}
              </DesignButton>
            </div>
          ))}
        </div>
      ) : null}

      {/* 探到的运行时 + 可连的模型（尚未建档的那些）。 */}
      {hits && hits.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          {hits.map((hit) => {
            const connectable = hit.models.filter((modelId) => hit.baseUrl !== configuredAddress || !connectedModelKeys.has(modelId))
            return (
              <div key={hit.id} className="flex flex-col gap-1.5 rounded-nomi-sm border border-nomi-line px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <IconCircleCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-workbench-success-ink" />
                  <span className="text-body-sm font-semibold text-nomi-ink">{hit.label}</span>
                  <code className="text-micro font-mono text-nomi-ink-40">{hit.baseUrl}</code>
                </div>
                {connectable.length > 0 ? (
                  connectable.map((modelId) => (
                    <div key={modelId} className="flex items-center gap-2 pl-6">
                      <div className="flex-1 min-w-0"><span className="text-caption font-mono text-nomi-ink-60 truncate">{modelId}</span>
                        {errors[`${hit.baseUrl}/${modelId}`] ? <p role="alert" className="mt-1 text-caption text-workbench-danger-ink">{errors[`${hit.baseUrl}/${modelId}`]}</p> : null}
                      </div>
                      <DesignButton
                        type="button"
                        size="xs"
                        variant="filled"
                        onClick={() => handleConnect(hit, modelId)}
                        loading={isBusy(hit.baseUrl, modelId)}
                        disabled={isBusy(hit.baseUrl, modelId)}
                        className="shrink-0"
                        leftSection={<IconPlugConnected size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
                      >
                        {t('onboardingProviders.localModel.connect')}
                      </DesignButton>
                    </div>
                  ))
                ) : (
                  <div className="pl-6 text-micro text-nomi-ink-60 inline-flex items-center gap-1">
                    <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="text-workbench-success-ink" />
                    {hit.models.length > 0
                      ? t('onboardingProviders.localModel.allConnected')
                      : t('onboardingProviders.localModel.noModelsLoaded')}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : models.length === 0 ? (
        // 没探到任何本地服务：安静提示 + 安装引导（不报错——本地服务本就常没开）。
        <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2.5">
          <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 mt-0.5 text-nomi-ink-60" />
          <div className="min-w-0">
            <div className="text-body-sm font-semibold text-nomi-ink">
              {probing ? t('onboardingProviders.localModel.detecting') : t('onboardingProviders.localModel.notDetectedTitle')}
            </div>
            <div className="text-caption text-nomi-ink-60 mt-0.5">{t('onboardingProviders.localModel.notDetectedBody')}</div>
          </div>
        </div>
      ) : null}

      {/* 重新检测 + 安装引导。 */}
      <div className="flex items-start justify-between gap-2">
        <DesignButton
          type="button"
          size="xs"
          variant="default"
          onClick={() => void probe()}
          loading={probing}
          disabled={probing}
          leftSection={<IconRefresh size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
        >
          {probing ? t('onboardingProviders.localModel.detectingInline') : t('onboardingProviders.localModel.redetect')}
        </DesignButton>
        {installHints}
      </div>
    </FoldableModelCard>
  )
}
