import { ANTIGRAVITY_IMAGE_MODEL_KEY, ANTIGRAVITY_VENDOR_KEY } from '../../../electron/shared/antigravity'
import { assertNever } from '../../../electron/shared/contracts/remoteState'
import { builtinVendorKeyOfKey } from '../../../electron/shared/builtinVendorIdentity'
import { isCandidateVendor, resolvedVendorLineageRoot } from '../../../electron/shared/vendorLineage'
import { groupAntigravityCatalogModels } from './antigravityCardModel'
import { getKnownVendor, getLocalizedKnownVendors, isKnownVendor, type KnownVendor } from '../../config/knownVendors'
import { VENDOR_LOGOS } from '../../assets/vendor-logos'
import { isComfyuiVendorKey } from '../../workbench/generationCanvas/model/comfyuiVendor'
import type { ChipModel } from './ModelChipGroups'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'
import type { MoreBuiltinPlatformEntry } from './ModelSettingsSecondaryPages'
import type { ModelSettingsPage } from './modelSettingsNavigation'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'
import { dreaminaConnectionUsable } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { connectionStatusFromCatalog } from '../../../electron/shared/modelStatusPresentation'
import type { DreaminaStatus } from './DreaminaMemberCard'
import { COMFYUI_VENDOR_KEY } from './ComfyuiLocalCard'
import { CODEX_LOCAL_VENDOR_KEY } from './codexLocalProvider'
import { LOCAL_TEXT_VENDOR_KEY } from './LocalModelCard'
import { DREAMINA_CONNECTION_KEY } from './onboardingDrawerConstants'
import { groupOtherVendorModels } from './onboardingDrawerDerivations'
import { connectionHomeStatus } from './modelSettingsHomeState'
import { openApimartConnect } from './apimartConnectRoute'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'

export type ConnectionGroup = 'featured' | 'local' | 'custom' | 'legacyBuiltin'
export type ConnectionGroups = Record<ConnectionGroup, ModelSettingsHomeConnection[]>
type OpenSettingsPage = (page: Exclude<ModelSettingsPage, { type: 'home' }>) => void

/** 首屏的一家：接上了画账户卡，没接上画连接行；两种画法读同一条。 */
export type FeaturedPlatform = {
  vendorKey: string
  name: string
  logo: string | undefined
  hint: string
  account: NonNullable<KnownVendor['home']>
  onConnect: () => void
}

// 接入方式由目录决定。是否存过 Key 只影响可见性，不能证明它是内置平台。
export function classifyConnection(
  { kind, vendorKey }: Pick<ModelSettingsHomeConnection, 'kind' | 'vendorKey'>,
  meta: OnboardingVendorMeta | undefined,
): ConnectionGroup {
  switch (kind) {
    case 'local':
    case 'account': // 即梦会员通过本机 CLI 登录
      return 'local'
    case 'api':
      if (isCandidateVendor({ meta: meta?.raw })) return 'custom'
      if (getKnownVendor(builtinVendorKeyOfKey(vendorKey))?.home) return 'featured'
      return meta?.builtinPreset === true ? 'legacyBuiltin' : 'custom'
    default:
      return assertNever(kind)
  }
}

function groupComfyuiInstances(models: ChipModel[], vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>) {
  const lineageEntries = [...vendorMeta.entries()].map(([key, meta]) => ({ key, meta: meta.raw }))
  const comfyuiByRoot = new Map<string, { rootKey: string; rootMeta: OnboardingVendorMeta; modelsByKey: Map<string, ChipModel>; anyEnabled: boolean }>()
  for (const [key, meta] of vendorMeta.entries()) {
    if (!isComfyuiVendorKey(key) || isCandidateVendor({ meta: meta.raw })) continue
    comfyuiByRoot.set(key, {
      rootKey: key,
      rootMeta: meta,
      modelsByKey: new Map(models.filter((m) => m.vendorKey === key).map((m) => [m.modelKey, m])),
      anyEnabled: meta.enabled,
    })
  }
  for (const [key, meta] of vendorMeta.entries()) {
    if (!isComfyuiVendorKey(key) || !isCandidateVendor({ meta: meta.raw }) || !meta.enabled) continue
    const rootKey = resolvedVendorLineageRoot(lineageEntries, key)
    const entry = comfyuiByRoot.get(rootKey)
    if (!entry) continue
    entry.anyEnabled = true
    for (const model of models) {
      if (model.vendorKey !== key || !model.enabled) continue
      entry.modelsByKey.set(model.modelKey, model)
    }
  }
  return comfyuiByRoot
}

function groupConnectionRows({ homeConnections, availableHomeConnections, vendorMeta, comfyuiByRoot, dreaminaStatus, openPage }: {
  homeConnections: readonly ModelSettingsHomeConnection[]
  availableHomeConnections: readonly ModelSettingsHomeConnection[]
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>
  comfyuiByRoot: ReturnType<typeof groupComfyuiInstances>
  dreaminaStatus: DreaminaStatus | null
  openPage: OpenSettingsPage
}): ConnectionGroups {
  const groups: ConnectionGroups = { featured: [], local: [], custom: [], legacyBuiltin: [] }
  const connectedRows = new Set(homeConnections)
  for (const c of [...homeConnections, ...availableHomeConnections]) {
    const dreamina = c.vendorKey === DREAMINA_CONNECTION_KEY
    const meta = vendorMeta.get(dreamina ? 'dreamina' : c.vendorKey)
    const group = classifyConnection(c, meta)
    // 离线转写只在「其他接入方式」管理。孤立模型不能凭空生出一条连接。
    if (c.vendorKey === 'local-speech' || (!meta && c.kind === 'api')) continue
    const configuredLocal = group === 'local' && (comfyuiByRoot.get(c.vendorKey)?.anyEnabled ?? meta?.enabled)
    const saved = meta?.credentialMaterialSaved || meta?.hasApiKey || configuredLocal || (dreamina && dreaminaStatus?.loggedIn === true)
    const active = connectedRows.has(c)
    if (!saved && (!active || group === 'legacyBuiltin')) continue
    const row = active ? c : {
      ...c,
      savedOnly: true,
      onOpen: () => openPage({ type: 'connection', vendorKey: c.vendorKey }),
    }
    const maintenance = group === 'legacyBuiltin' ? getKnownVendor(builtinVendorKeyOfKey(c.vendorKey))?.maintenance : undefined
    groups[group].push(maintenance ? { ...row, maintenance } : row)
  }
  return groups
}

export function projectOnboardingConnections({ models, vendorMeta, dreaminaStatus, localNames, openPage }: {
  models: ChipModel[]
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>
  dreaminaStatus: DreaminaStatus | null
  localNames: { dreamina: string; dreaminaSubtitle?: string; codex: string; antigravity: string }
  openPage: OpenSettingsPage
}) {
  // 卡片显示的文字按当前界面语言取（目录本身只有数据）；调用方每次渲染都重投影，切语言即跟着变。
  const knownCards = getLocalizedKnownVendors()
    .map((directory) => {
      const meta = vendorMeta.get(directory.vendorKey)
      if (!meta) return null
      const vendorModels = models.filter((m) => m.vendorKey === directory.vendorKey)
      return { directory, meta, vendorModels }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  // A stored credential is not a verified connection. Keep disabled/staged
  // vendors out of the normal connected projection until certification
  // promotion publishes a usable revision.
  const connectedKnown = knownCards.filter(({ meta, vendorModels }) => {
    const status = connectionStatusFromCatalog({ connectionStatus: meta.connectionStatus, models: vendorModels })
    return meta.hasApiKey && meta.enabled && (status === undefined || status === 'ready')
  })
  const availableKnown = knownCards.filter((card) => !connectedKnown.includes(card))
  const otherModels = models.filter((m) =>
    !isKnownVendor(m.vendorKey) &&
    m.vendorKey !== 'dreamina' &&
    !isComfyuiVendorKey(m.vendorKey) &&
    m.vendorKey !== CODEX_LOCAL_VENDOR_KEY &&
    m.vendorKey !== LOCAL_TEXT_VENDOR_KEY &&
    m.vendorKey !== ANTIGRAVITY_VENDOR_KEY,
  )
  const otherVendorKeys = [...vendorMeta.keys()].filter((vendorKey) => (
    !isKnownVendor(vendorKey) &&
    vendorKey !== 'dreamina' &&
    vendorKey !== DREAMINA_CONNECTION_KEY &&
    !isComfyuiVendorKey(vendorKey) &&
    vendorKey !== CODEX_LOCAL_VENDOR_KEY &&
    vendorKey !== LOCAL_TEXT_VENDOR_KEY &&
    vendorKey !== ANTIGRAVITY_VENDOR_KEY
  ))

  const comfyuiByRoot = groupComfyuiInstances(models, vendorMeta)
  const localStatus = (meta: OnboardingVendorMeta | undefined, models: ChipModel[]) =>
    connectionStatusFromCatalog({ connectionStatus: meta?.connectionStatus, models })

  const comfyuiInstances = [...comfyuiByRoot.values()]
    .sort((a, b) => (a.rootKey === COMFYUI_VENDOR_KEY ? -1 : b.rootKey === COMFYUI_VENDOR_KEY ? 1 : a.rootKey.localeCompare(b.rootKey)))
    .map((entry) => ({
      key: entry.rootKey,
      meta: { ...entry.rootMeta, enabled: entry.anyEnabled },
      models: [...entry.modelsByKey.values()],
    }))
  const comfyuiConnected = comfyuiInstances.filter((instance) => instance.meta.enabled && localStatus(instance.meta, instance.models) === 'ready')
  const comfyuiAvailableList = comfyuiInstances.filter((instance) => !comfyuiConnected.includes(instance))

  const dreaminaMeta = vendorMeta.get('dreamina')
  const dreaminaAvailable = dreaminaStatus !== null || dreaminaMeta?.enabled === true
  const dreaminaModels = models.filter(model => model.vendorKey === 'dreamina')
  const dreaminaEvidence = localStatus(dreaminaMeta, dreaminaModels) ?? dreaminaStatus?.connectionStatus
    ?? (dreaminaConnectionUsable(dreaminaStatus) === false ? 'unreachable' : 'unknown')
  const dreaminaConnected = dreaminaEvidence === 'ready' && dreaminaModels.some(model => model.availability?.usable === true)
  const codexImageMeta = vendorMeta.get(CODEX_LOCAL_VENDOR_KEY)
  const codexImageAvailable = codexImageMeta !== undefined
  const codexImageEnabled = codexImageMeta?.enabled === true
  const codexImageModels = models.filter((model) => model.vendorKey === CODEX_LOCAL_VENDOR_KEY)
  const codexImageConnected = codexImageEnabled && localStatus(codexImageMeta, codexImageModels) === 'ready'
  const localTextMeta = vendorMeta.get(LOCAL_TEXT_VENDOR_KEY)
  const localTextAvailable = localTextMeta !== undefined
  const localTextModels = models.filter((model) => model.vendorKey === LOCAL_TEXT_VENDOR_KEY)
  const localTextConnected = localTextMeta?.enabled === true && localStatus(localTextMeta, localTextModels) === 'ready'

  const otherVendorGroups = groupOtherVendorModels(otherModels, vendorMeta, otherVendorKeys)
  const antigravityMeta = vendorMeta.get(ANTIGRAVITY_VENDOR_KEY)
  const antigravityEnabled = antigravityMeta?.enabled === true
  const antigravityModels = models.filter((model) => model.vendorKey === ANTIGRAVITY_VENDOR_KEY)
  const antigravityConnected = antigravityEnabled && localStatus(antigravityMeta, antigravityModels) === 'ready'
  const antigravityModelRows = groupAntigravityCatalogModels(antigravityModels.filter((model) => model.modelKey !== 'auto' && model.modelKey !== ANTIGRAVITY_IMAGE_MODEL_KEY)).map((group) => group.model)

  // 种子里的供应商名（火山方舟、本地模型…）过一次展示名边界再给标题用；用户自建的连接名原样显示。
  const connectionTitle = (vendorKey: string): string => {
    const known = knownCards.find((card) => card.directory.vendorKey === vendorKey)
    if (known) return translateModelDisplayText(known.meta.name)
    const custom = otherVendorGroups.find((group) => group.vendorKey === vendorKey)
    if (custom) return custom.name
    const comfy = comfyuiInstances.find((instance) => instance.key === vendorKey)
    if (comfy) return translateModelDisplayText(comfy.meta.name)
    if (vendorKey === DREAMINA_CONNECTION_KEY) return localNames.dreamina
    if (vendorKey === CODEX_LOCAL_VENDOR_KEY) return localNames.codex
    // 本地模型走 vendor 自己的 name（种子里是「本地模型」），不另建 localName 键。
    if (vendorKey === LOCAL_TEXT_VENDOR_KEY) return translateModelDisplayText(localTextMeta?.name ?? vendorKey)
    if (vendorKey === ANTIGRAVITY_VENDOR_KEY) return localNames.antigravity
    return vendorKey
  }

  const homeConnection = (
    value: Omit<ModelSettingsHomeConnection, 'onOpen'>,
    onOpen?: () => void,
  ): ModelSettingsHomeConnection => ({
    ...value,
    onOpen: onOpen ?? (() => openPage({ type: 'connection', vendorKey: value.vendorKey })),
  })

  const homeConnections: ModelSettingsHomeConnection[] = [
    ...connectedKnown.map((card) => homeConnection({
      vendorKey: card.directory.vendorKey,
      name: card.meta.name,
      kind: 'api',
      models: card.vendorModels,
      connectionStatus: card.meta.connectionStatus,
      logo: card.directory.logo,
      glyph: card.directory.glyph,
    })),
    ...otherVendorGroups.map((group) => {
      const meta = vendorMeta.get(group.vendorKey)
      return homeConnection({
        vendorKey: group.vendorKey,
        name: group.name,
        kind: group.vendorKey === 'local-speech' ? 'local' : 'api',
        models: group.models,
        connectionStatus: meta?.connectionStatus,
        // 与可用性主人同一条：要 key（authType 不是 none）而没有，才算「待接入」。
        keyMissing: meta ? !meta.hasApiKey && meta.authType !== 'none' : false,
      })
    }),
    ...comfyuiConnected.map((instance) => homeConnection({
      vendorKey: instance.key,
      name: instance.meta.name,
      kind: 'local',
      models: instance.models,
      connectionStatus: localStatus(instance.meta, instance.models),
      logo: VENDOR_LOGOS.comfyui,
      glyph: 'C',
    })),
    ...(dreaminaConnected ? [homeConnection({
      vendorKey: DREAMINA_CONNECTION_KEY,
      connectionStatus: dreaminaEvidence,
      name: connectionTitle(DREAMINA_CONNECTION_KEY),
      kind: 'account',
      models: dreaminaModels,
      logo: VENDOR_LOGOS.dreamina,
      glyph: 'Jm',
    })] : []),
    ...(codexImageConnected ? [homeConnection({
      vendorKey: CODEX_LOCAL_VENDOR_KEY,
      name: connectionTitle(CODEX_LOCAL_VENDOR_KEY),
      kind: 'local',
      models: codexImageModels,
      connectionStatus: localStatus(codexImageMeta, codexImageModels),
      glyph: 'C',
    })] : []),
    ...(localTextConnected ? [homeConnection({
      vendorKey: LOCAL_TEXT_VENDOR_KEY,
      name: connectionTitle(LOCAL_TEXT_VENDOR_KEY),
      kind: 'local',
      models: localTextModels,
      connectionStatus: localStatus(localTextMeta, localTextModels),
      glyph: 'L',
    })] : []),
    ...(antigravityConnected ? [homeConnection({
      vendorKey: ANTIGRAVITY_VENDOR_KEY,
      name: connectionTitle(ANTIGRAVITY_VENDOR_KEY),
      kind: 'local',
      models: antigravityModelRows,
      connectionStatus: localStatus(antigravityMeta, antigravityModels),
      auxiliaryCounts: { tools: antigravityModels.filter((model) => model.modelKey === ANTIGRAVITY_IMAGE_MODEL_KEY).length, routes: antigravityModels.filter((model) => model.modelKey === 'auto').length },
      glyph: 'AG',
    })] : []),
  ]

  // APIMart 未接入时按 E0（big.entry-routing）统一先关设置再打开整窗「连接 APIMart」大页；
  // 其余 usesPlatformConnect 供应商走设置内 platformConnect 页。
  const connectAction = (directory: KnownVendor): (() => void) => builtinVendorKeyOfKey(directory.vendorKey) === 'apimart'
    ? () => openApimartConnect()
    : () => openPage(directory.usesPlatformConnect !== false
      ? { type: 'platformConnect', vendorKey: directory.vendorKey }
      : { type: 'connection', vendorKey: directory.vendorKey })

  const availableHomeConnections: ModelSettingsHomeConnection[] = [
    ...availableKnown.map((card) => homeConnection({
      vendorKey: card.directory.vendorKey,
      name: card.meta.name,
      kind: 'api',
      keyMissing: !card.meta.hasApiKey && card.meta.authType !== 'none',
      // 未接入 ≠ 没有预置模型。这里曾硬写 `models: []`，把上面第 27 行刚算出来的真实清单
      // 当场丢掉，于是「已有预置地址、模型和请求适配」这句话下面永远没有列表、搜索框也
      // 搜不到还没接入那几家的模型名（2026-09-14 修）。
      models: card.vendorModels,
      connectionStatus: card.meta.connectionStatus,
      logo: card.directory.logo,
      glyph: card.directory.glyph,
    }, connectAction(card.directory))),
    ...comfyuiAvailableList.map((instance) => homeConnection({
      vendorKey: instance.key,
      name: instance.meta.name,
      kind: 'local',
      models: instance.models,
      connectionStatus: localStatus(instance.meta, instance.models) ?? (instance.meta.enabled ? 'unknown' : undefined),
      logo: VENDOR_LOGOS.comfyui,
      glyph: 'C',
    })),
    ...(dreaminaAvailable && !dreaminaConnected ? [homeConnection({
      vendorKey: DREAMINA_CONNECTION_KEY,
      name: connectionTitle(DREAMINA_CONNECTION_KEY),
      kind: 'account',
      models: dreaminaModels,
      connectionStatus: dreaminaEvidence,
      logo: VENDOR_LOGOS.dreamina,
      glyph: 'Jm',
    })] : []),
    ...(codexImageAvailable && !codexImageConnected ? [homeConnection({
      vendorKey: CODEX_LOCAL_VENDOR_KEY,
      name: connectionTitle(CODEX_LOCAL_VENDOR_KEY),
      kind: 'local',
      models: codexImageModels,
      connectionStatus: localStatus(codexImageMeta, codexImageModels) ?? (codexImageEnabled ? 'unknown' : undefined),
      glyph: 'C',
    })] : []),
    ...(localTextAvailable && !localTextConnected ? [homeConnection({
      vendorKey: LOCAL_TEXT_VENDOR_KEY,
      name: connectionTitle(LOCAL_TEXT_VENDOR_KEY),
      kind: 'local',
      models: localTextModels,
      connectionStatus: localStatus(localTextMeta, localTextModels) ?? (localTextMeta?.enabled ? 'unknown' : undefined),
      glyph: 'L',
    })] : []),
    ...(antigravityMeta && !antigravityConnected ? [homeConnection({
      vendorKey: ANTIGRAVITY_VENDOR_KEY,
      name: connectionTitle(ANTIGRAVITY_VENDOR_KEY),
      kind: 'local',
      models: antigravityModelRows,
      connectionStatus: localStatus(antigravityMeta, antigravityModels) ?? (antigravityEnabled ? 'unknown' : undefined),
      glyph: 'AG',
    })] : []),
  ]
  const allConnections = [...homeConnections, ...availableHomeConnections]
  const localOptions = allConnections.filter(c =>
    isComfyuiVendorKey(c.vendorKey) || c.vendorKey === LOCAL_TEXT_VENDOR_KEY || c.vendorKey === 'local-speech')
  const groups = groupConnectionRows({ homeConnections, availableHomeConnections, vendorMeta, comfyuiByRoot, dreaminaStatus, openPage })
  const connectedKnownKeys = new Set(connectedKnown.map((c) => c.directory.vendorKey))
  const moreBuiltinPlatforms: MoreBuiltinPlatformEntry[] = [
    ...knownCards
      .filter((card) => !card.directory.home)
      .map((card) => {
        const configured = connectedKnownKeys.has(card.directory.vendorKey)
        const connected = configured && connectionHomeStatus({ models: card.vendorModels, connectionStatus: card.meta.connectionStatus }).state === 'ready'
        return {
          vendorKey: card.directory.vendorKey,
          name: translateModelDisplayText(card.meta.name),
          tagline: card.directory.tagline,
          logo: card.directory.logo,
          glyph: card.directory.glyph,
          connected,
          maintenance: card.directory.maintenance,
          onOpen: () => openPage(
            configured || card.directory.usesPlatformConnect === false
              ? { type: 'connection', vendorKey: card.directory.vendorKey }
              : { type: 'platformConnect', vendorKey: card.directory.vendorKey },
          ),
        }
      }),
    ...(dreaminaAvailable ? [{
      vendorKey: DREAMINA_CONNECTION_KEY,
      name: localNames.dreamina,
      tagline: localNames.dreaminaSubtitle ?? '',
      logo: VENDOR_LOGOS.dreamina,
      glyph: 'Jm',
      connected: dreaminaConnected,
      onOpen: () => openPage({ type: 'connection', vendorKey: DREAMINA_CONNECTION_KEY }),
    }] : []),
  ]
  const featured: FeaturedPlatform[] = knownCards.flatMap(({ directory, meta }) => directory.home ? [{
    vendorKey: directory.vendorKey,
    name: translateModelDisplayText(meta.name),
    logo: directory.logo,
    hint: directory.homeHint ?? directory.tagline,
    account: directory.home,
    onConnect: connectAction(directory),
  }] : [])
  return { groups, featured, localOptions, moreBuiltinPlatforms, knownCards, otherVendorGroups, comfyuiInstances, comfyuiConnected, codexImageEnabled,
    codexImageStatus: connectionHomeStatus({ models: codexImageModels, connectionStatus: codexImageMeta?.connectionStatus }),
    antigravityEnabled, connectionTitle, homeConnections, availableHomeConnections }
}
