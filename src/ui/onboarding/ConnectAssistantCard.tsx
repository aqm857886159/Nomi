/**
 * 接入 AI 编程助手卡（见 docs/plan/2026-06-22-multi-client-mcp-connect.md
 * + docs/plan/2026-09-14-mcp-connection-truthfulness.md）。
 *
 * 一键把 Nomi 接进本机**检测到**的助手（Claude Code / Claude Desktop / Codex / Cursor / WorkBuddy）的 MCP——
 * 用户不读配置、不找路径、不学命令。名单与检测由 electron/shared/mcpClientRegistry.ts 唯一 owner 派生，
 * 没装的不出现（此前五家永远全渲染，没装 pi 也能「一键接入」——假项）。
 * 单卡 + 一行分段切目标，同一个「一键接入 / 状态 / 可信发起方开关 / 撤销」随之变；
 * 其余助手（Cline / Windsurf / pi-mcp-adapter…）走卡尾「其他客户端 · 复制通用配置」，只用独立的 generic 签名。
 *
 * 「连上后允许做什么」（可信发起方）不再是设置页里的独立一栏：它就是每个客户端卡里的第二个开关。
 * 主操作 = 写各客户端配置的 nomi 条目（合并 + 备份，mcpConfig）；读状态零写盘。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconCopy, IconCheck, IconExternalLink,
  IconAlertTriangle,
} from '@tabler/icons-react'
import { MCP_ONBOARDING_CLIENTS, type McpOnboardingClient, type McpTarget, type McpTargetConflict } from '../../../electron/shared/mcpConnectionContract'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { FoldableModelCard } from './FoldableModelCard'
import { DesignButton, DesignSwitch, IconActionButton, ICON_TIERS, NomiSegmented } from '../../design'
import { getAssistantBrandIcon } from '../../config/assistantIcons'
import { AssistantBrandLogo } from '../../workbench/settings/SettingsPrimitives'
import type { McpInfo, McpMigrationResult, McpMigrationState, McpVerifyReason, McpWriteRefusal } from '../../desktop/mcpBridgeTypes'
import {
  ASSISTANT_CLIENT_LABEL,
  ASSISTANT_CLIENT_ORDER,
  resolveAssistantBrokenAction,
  resolveAssistantClient,
  showAssistantClient,
  STALE_CONFIG_I18N,
  type AssistantClientKey,
  type AssistantDot,
  type AssistantVerifyPhase,
} from './assistantActivationState'
import { AssistantStatusBox, type AssistantTestState } from './AssistantStatusBox'
import { useMcpUsage } from './useMcpUsage'
import { genericMcpSnippet } from './mcpGenericSnippet'
import { McpMigrationPrompt } from './McpMigrationPrompt'
import { AssistantConnectionContext } from './assistantConnectionContext'
import { mergeRetryResults, retryTargets } from './mcpMigrationFailureKeys'

const GUIDE_URL = 'https://github.com/aqm857886159/Nomi/blob/main/docs/guide/capability-core-cli-mcp.md'
type ClientKey = AssistantClientKey
type CopyTarget = 'client' | 'generic' | 'codex-project' | 'check' | McpOnboardingClient
// 名字与顺序的 owner 在 assistantActivationState（模型页那张「用 AI 帮我接入」卡念的是同一份）。
const CLIENT_LABEL = ASSISTANT_CLIENT_LABEL
const CLIENT_ORDER = ASSISTANT_CLIENT_ORDER

// 本卡只管一个方向：**让 AI 助手来用 Nomi**（MCP）。
// 反方向的「Nomi 去用 Codex 出图」已拆成独立的 CodexLocalImageCard，各开各的——此前接入 MCP 会
// 顺带开生图模型、撤销顺带关，且抽屉刷新还会把用户手动改的开关掰回来（冲用户数据）。别再接回来。
/**
 * 实连验证状态。**「配置里有 nomi 这行字」≠「还连得上」**——老版本写的 `node …/scripts/nomi-mcp.mjs`
 * 早已随仓库删除、从 dev 构建点的接入会把路径钉在随时会消失的 worktree 上、指向已删除 profile 的
 * NOMI_SETTINGS_DIR 起的是空白 Nomi——三者在旧口径下都显示「已接入」。故打开面板即真起一次配置里那条
 * 命令握手，并把读回来的 profile 与本实例比对（见 mcpVerify）。
 */
// 卡头徽章只放「已接入 / 配置已失效 / 检测中」。曾试过在徽章里带握手耗时当证据，真机走查发现
// 卡头本来就窄，多这一截会把标题挤成「接入 AI 编程...」，且实测常是 0.0s（读起来像没算出来）。
// 「服务真的能握手」的证据改由展开后的工具数承担——那句更具体，也不跟标题抢位置。
type VerifyState = {
  phase: 'checking' | 'ok' | 'broken'
  toolCount: number | null
  reason: McpVerifyReason
}

const REASON_I18N: Partial<Record<McpVerifyReason, string>> = {
  'command-missing': 'commandMissing',
  'argument-missing': 'argumentMissing',
  'spawn-failed': 'spawnFailed',
  timeout: 'timeout',
  'handshake-failed': 'handshakeFailed',
  'client-auth-missing': 'clientAuthMissing',
  'http-not-listening': 'httpNotListening',
}

const REFUSAL_I18N: Record<McpWriteRefusal, string> = {
  'unknown-client': 'unknownClient',
  'client-not-installed': 'clientNotInstalled',
  'isolated-instance': 'isolatedInstance',
  'config-unreadable': 'configUnreadable',
  'http-unavailable': 'httpUnavailable',
  'entry-not-owned': 'entryNotOwned',
  'config-read-only': 'configReadOnly',
}

// 「以后再说」只记到下一版：存的是当时的应用版本号，版本一变就重新问。per-viewer 便利，存不下也照常显示。
const MIGRATION_DEFERRED_KEY = 'nomi.mcpMigration.deferredForVersion'
function migrationDeferredFor(): string | null {
  try { return window.localStorage.getItem(MIGRATION_DEFERRED_KEY) } catch { return null }
}

// 桥类型单一真相源在 desktop/mcpBridgeTypes（此前这里手抄过一份，两处会各自漂移）。


type ConnectAssistantCardProps = {
  /** MCP 接入状态由设置宿主统一读取后下传；null = 不显（加载中/老 preload）。 */
  info: McpInfo | null
  /** 接入/撤销后冒泡，由设置宿主重读连接快照。 */
  onChanged: () => void
  /** 可信发起方开关：连上后是否允许这个客户端自动发起制作。写的是 automationPolicy.trustedHosts。 */
  onTrustChange: (client: string, trusted: boolean) => void
  onOpenDetails?: () => void
  detailMode?: boolean
  initialClient?: ClientKey | 'generic'
}

export function ConnectAssistantCard({
  info,
  onChanged,
  onTrustChange,
  onOpenDetails,
  detailMode = false,
  initialClient,
}: ConnectAssistantCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const [target, setTarget] = React.useState<ClientKey>(() =>
    initialClient && initialClient !== 'generic' ? initialClient : 'claude',
  )
  const genericSectionRef = React.useRef<HTMLDivElement>(null)
  const pickedDefault = React.useRef(false)
  const [busy, setBusy] = React.useState(false)
  const [copied, setCopied] = React.useState<CopyTarget | null>(null)
  const [error, setError] = React.useState('')
  const [verify, setVerify] = React.useState<VerifyState | null>(null)
  const [checkNonce, setCheckNonce] = React.useState(0)
  // 「测试连接」是用户主动点的那一次验证：自动验证（打开面板、接入后复验）不在框里报「刚刚测试过」。
  const manualTest = React.useRef(false)
  const [testState, setTestState] = React.useState<AssistantTestState>('idle')
  const [revoke, setRevoke] = React.useState<McpTarget | null>(null)
  const readOnly = !info?.clients[target]?.appInstalled || info?.clients[target]?.entryNotOwned === true
  const selectedRevision = readOnly ? undefined : info?.clients[target]?.revision
  const confirmingRevoke = revoke !== null && revoke.client === target && revoke.revision === selectedRevision
  React.useEffect(() => {
    if (revoke && !confirmingRevoke) setRevoke(null)
  }, [revoke, confirmingRevoke])
  // 每个助手最近一次验证的结果：小圆点要给所有标签上色，不只是当前选中的那个。
  const shared = React.useContext(AssistantConnectionContext)
  const [localPhases, setLocalPhases] = React.useState<Partial<Record<ClientKey, AssistantVerifyPhase>>>({})
  const phaseByClient = shared?.results ?? localPhases
  const setPhaseByClient = shared?.setResults ?? setLocalPhases
  const [now, setNow] = React.useState(() => Date.now())
  const usageByClient = useMcpUsage()
  const [migration, setMigration] = React.useState<McpMigrationState | null>(null)
  const [migrationResults, setMigrationResults] = React.useState<McpMigrationResult[] | null>(null)
  const batch = React.useRef<McpTarget[]>([])
  const migrationLabels = React.useRef<Record<string, string>>({})
  const [deferred, setDeferred] = React.useState<string | null>(() => migrationDeferredFor())

  const desktop = getDesktopBridge()
  const capability = desktop?.capability

  // 「3 小时前」「刚刚」会随时间变：每 15 秒重算一次相对时间（不碰数据，只刷新显示）。
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  React.useEffect(() => {
    window.addEventListener('nomi-automation-policy-changed', onChanged)
    return () => window.removeEventListener('nomi-automation-policy-changed', onChanged)
  }, [onChanged])

  // 迁移名单：宿主里还写着旧连接方式的（主进程按真实配置读，只读）。改完 / 重读信息后跟着刷新。
  const readMigration = capability?.mcpMigrationState
  React.useEffect(() => {
    if (!readMigration) return
    let alive = true
    void readMigration().then((state) => { if (alive) setMigration(state) }).catch(() => { if (alive) setMigration(null) })
    return () => { alive = false }
  }, [readMigration, info])

  // A visit or a config can be shown without an install marker. Neither enables host controls.
  const listed = React.useMemo(
    () => CLIENT_ORDER.filter((key) => showAssistantClient(info?.clients[key], usageByClient[key])),
    [info, usageByClient],
  )

  // Prefer the requested client, then a configured local client. A later usage push never steals selection.
  React.useEffect(() => {
    if (!info || pickedDefault.current || listed.length === 0) return
    pickedDefault.current = true
    if (initialClient && initialClient !== 'generic' && listed.includes(initialClient)) {
      setTarget(initialClient)
      return
    }
    setTarget(listed.find((key) => info.clients[key]?.appInstalled && info.clients[key]?.installed) ?? listed[0])
  }, [info, listed, initialClient])

  React.useEffect(() => {
    if (initialClient !== 'generic') return
    genericSectionRef.current?.scrollIntoView({ block: 'nearest' })
  }, [initialClient])

  // 打开面板即实连一次（只对「配置里有这条、且形状不是已知过时」的客户端跑：没接入的不 spawn，
  // 已知过时的形状读配置就能判死，spawn 只会起一个错的 Nomi）。
  // checkNonce：接入/重连后配置没变成「未接入」，靠布尔值触发不了重验，故显式打点。
  const verifyBridge = capability?.verifyMcp
  const appDetected = info?.clients[target]?.appInstalled === true
  const targetInstalled = !readOnly && info?.clients[target]?.installed === true
  const targetStaleShape = info?.clients[target] ? STALE_CONFIG_I18N[info.clients[target].configState] ?? null : null
  const elsewhere = info?.clients[target]?.configState === 'launcher-elsewhere'
  React.useEffect(() => {
    if (!verifyBridge || !targetInstalled || targetStaleShape || elsewhere) {
      setVerify(null)
      return
    }
    let alive = true
    setVerify({ phase: 'checking', toolCount: null, reason: 'ok' })
    void verifyBridge(target)
      .then((res) => {
        if (!alive) return
        setVerify({ phase: res.ok ? 'ok' : 'broken', toolCount: res.toolCount, reason: res.reason })
        setPhaseByClient((prev) => ({ ...prev, [target]: res.ok ? 'ok' : 'broken' }))
        if (manualTest.current) {
          manualTest.current = false
          setTestState(res.ok ? { toolCount: res.toolCount } : 'idle')
        }
      })
      .catch(() => {
        // 老 preload / 桥异常：退回「只读配置」的老口径，不误报失效。
        if (!alive) return
        setVerify(null)
        manualTest.current = false
        setTestState('idle')
      })
    return () => {
      alive = false
    }
  }, [verifyBridge, target, selectedRevision, targetInstalled, targetStaleShape, elsewhere, checkNonce, setPhaseByClient])

  // 加载中 / 老 preload（无 capability.mcpInfo）：整卡不显，避免坏入口。
  if (!capability?.mcpInfo || !info) return null

  const label = CLIENT_LABEL[target]
  const client = info.clients[target]
  const hasTarget = Boolean(client) && listed.includes(target)
  const staleShape = client ? STALE_CONFIG_I18N[client.configState] ?? null : null
  const developmentConnection = client?.configState === 'development'

  const flash = (what: CopyTarget) => {
    setCopied(what)
    window.setTimeout(() => setCopied((current) => (current === what ? null : current)), 1600)
  }

  const refreshChanged = (name: string) => {
    setRevoke(null)
    setError(t('onboardingProviders.assistant.refused.targetChanged', { client: name }))
    onChanged()
  }
  const writeFailed = (reason: McpWriteRefusal | McpTargetConflict) => {
    if (reason === 'target-changed') return refreshChanged(label)
    setError(t(`onboardingProviders.assistant.refused.${REFUSAL_I18N[reason]}`, { client: label }))
  }

  const handleInstall = (switchHere: boolean) => {
    if (!capability.installMcp) return
    if (!selectedRevision) return refreshChanged(label)
    setBusy(true)
    setError('')
    try {
      const result = capability.installMcp({
        client: target, revision: selectedRevision,
        intent: switchHere ? 'switch' : client.installed ? 'rewrite' : 'connect',
      })
      if (!result.ok) {
        writeFailed(result.reason)
        return
      }
      onChanged()
      setCheckNonce((n) => n + 1) // 重连后立刻复验，别让刚修好的还挂着「已失效」。
    } catch (e) {
      setError(t('onboardingProviders.assistant.connectFailed', { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }

  const handleDeferMigration = () => {
    if (!migration) return
    try { window.localStorage.setItem(MIGRATION_DEFERRED_KEY, migration.appVersion) } catch { /* 存不下就本次会话内不再问 */ }
    setDeferred(migration.appVersion)
  }

  // A changed target needs fresh consent. Other failures keep their original
  // revisions even if the refreshed list includes them again.
  const receipts = migrationResults?.filter((row) => row.ok || !row.targetChanged) ?? []
  const failed = retryTargets(receipts)
  const askHosts = migration?.hosts.filter(({ client }) => !migrationResults
    || migrationResults.some((row) => row.client === client && !row.ok && row.targetChanged)) ?? []

  const finishMigration = (results: McpMigrationResult[]) => {
    const changed = results.filter((row) => !row.ok && row.targetChanged)
    setMigrationResults((previous) => previous ? mergeRetryResults(previous, results) : results)
    if (changed.length) {
      setMigration(null)
      refreshChanged(changed.map(({ client }) => migrationLabels.current[client]).join(t('onboardingProviders.assistant.migration.separator')))
    } else onChanged()
    setCheckNonce((n) => n + 1)
  }

  const handleMigrate = () => {
    if (!capability.migrateMcpHosts || !askHosts.length) return
    setBusy(true)
    setError('')
    const targets = askHosts.map(({ client, revision }) => ({ client, revision }))
    for (const host of askHosts) migrationLabels.current[host.client] = host.label
    batch.current = [...batch.current.filter(({ client }) => failed.includes(client)), ...targets]
    void capability.migrateMcpHosts(targets)
      .then(finishMigration)
      .catch((e: unknown) => setError(t('onboardingProviders.assistant.connectFailed', { message: e instanceof Error ? e.message : String(e) })))
      .finally(() => setBusy(false))
  }

  const handleRetryMigration = () => {
    if (!capability.migrateMcpHosts || !failed.length) return
    setBusy(true)
    void capability.migrateMcpHosts(batch.current.filter(({ client }) => failed.includes(client)))
      .then(finishMigration)
      .catch((e: unknown) => setError(t('onboardingProviders.assistant.connectFailed', { message: e instanceof Error ? e.message : String(e) })))
      .finally(() => setBusy(false))
  }

  const handleUninstall = () => {
    if (!capability.uninstallMcp || !confirmingRevoke || !revoke) return
    setBusy(true)
    setError('')
    try {
      const result = capability.uninstallMcp({ ...revoke, intent: 'revoke' })
      if (!result.ok) {
        writeFailed(result.reason)
        return
      }
      onChanged()
    } catch (e) {
      setError(t('onboardingProviders.assistant.disconnectFailed', { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }

  const generic = genericMcpSnippet(info.server)
  const manual = info.tokenReady ? info.onboarding : undefined
  const setupAvailable = appDetected && !client?.installed
  const windows = desktop?.platform === 'win32'
  const projectSnippet = windows && manual && !(target === 'codex' && setupAvailable)
    ? info.clients.codex?.snippet
    : undefined
  const copy = async (what: CopyTarget, value: string) => {
    setError('')
    try {
      await navigator.clipboard.writeText(value)
      flash(what)
    } catch {
      // Clipboard errors can include the rejected payload, including its proof.
      setError(t('onboardingProviders.assistant.manual.copyFailed'))
    }
  }
  const handleCopyGeneric = () => {
    if (generic) void copy('generic', generic)
  }

  // 状态以**实连结果**为准（已知过时的配置形状不必实连，读回来就是 broken）；助手有没有真的来过看主进程记的使用情况。
  // 配置只确认第一步。徽章、状态框和圆点只从当前客户端的使用记录确认来访。
  const connectionOf = (key: ClientKey) => {
    const entry = info.clients[key]
    return resolveAssistantClient({
      target: key, entry,
      verifyPhase: key === target ? verify?.phase ?? null : phaseByClient[key] ?? null,
      trustedHosts: info.trustedHosts ?? [],
      usage: usageByClient[key],
      now,
    })
  }
  const activation = connectionOf(target)
  const { trusted } = activation
  const usage = usageByClient[target] ?? null
  const badgeLabel = (badge: typeof activation.badge): string => ({
    using: t('onboardingProviders.assistant.status.using'),
    connected: t('onboardingProviders.assistant.status.connected'),
    pending: activation.box === 'written'
      ? t(client?.configState === 'custom' ? 'onboardingProviders.assistant.status.review' : 'onboardingProviders.assistant.status.configured')
      : t('onboardingProviders.assistant.status.pending'),
    broken: t('onboardingProviders.assistant.status.broken'),
    none: t('onboardingProviders.assistant.status.none'),
    checking: t('onboardingProviders.assistant.status.checking'),
  })[badge]
  // 失效时卡头徽章 / 标题 / 主按钮做什么由共享投影按原因定：端口被占改写配置没用，主按钮就是「测试连接」，不再写「修复接入」。
  const brokenPlan = activation.box === 'broken' && !client?.entryNotOwned
    ? resolveAssistantBrokenAction({ staleShape: Boolean(staleShape), reason: verify?.reason ?? 'ok' })
    : null
  const statusLabel = !hasTarget
    ? t('onboardingProviders.assistant.status.notDetected')
    : activation.box === 'none' && !info.tokenReady
      ? t('onboardingProviders.assistant.status.notReady')
      : brokenPlan
        ? t(brokenPlan.badgeKey)
        : badgeLabel(activation.badge)

  const clientDot = (key: ClientKey): JSX.Element | null => {
    const dot: AssistantDot = connectionOf(key).dot
    if (!dot) return null
    return (
      <span
        data-assistant-dot={dot}
        role="img"
        aria-label={dot === 'green' ? t('onboardingProviders.assistant.box.dotConnected') : t('onboardingProviders.assistant.box.dotPending')}
        className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dot === 'green' ? 'bg-workbench-success' : 'bg-nomi-warning')}
      />
    )
  }

  const selectTarget = (value: ClientKey) => {
    setTarget(value)
    setError('')
    setTestState('idle')
    setRevoke(null)
    manualTest.current = false
  }
  const handleTest = () => {
    manualTest.current = true
    setTestState('running')
    setCheckNonce((n) => n + 1)
  }
  const handleRevokeConfirm = () => {
    setRevoke(null)
    handleUninstall()
  }

  const brokenDetail = client?.installed && (activation.box === 'broken' || activation.box === 'elsewhere') ? (
    <>
      {activation.box === 'elsewhere' ? <div>{client.configuredCommand}</div> : staleShape
        ? t(`onboardingProviders.assistant.staleConfig.${staleShape}`, { client: label })
        : t(`onboardingProviders.assistant.reason.${REASON_I18N[verify?.reason ?? 'ok'] || 'handshakeFailed'}`, { client: label })}
      {activation.box === 'elsewhere' && client.configuredSettingsDir ? <div className="mt-0.5">{client.configuredSettingsDir}</div> : null}
    </>
  ) : null
  const primaryLabel = setupAvailable
    ? t('onboardingProviders.assistant.connect', { client: label })
    : activation.box === 'elsewhere'
      ? t('onboardingProviders.assistant.switchHere', { client: label })
      : brokenPlan
        ? t(brokenPlan.labelKey, { client: label })
        : undefined
  const statusBox = (
    <AssistantStatusBox
      box={activation.box}
      client={label}
      usage={usage}
      now={now}
      detail={client?.entryNotOwned ? t('onboardingProviders.assistant.refused.entryNotOwned', { client: label }) : brokenDetail}
      brokenCode={client?.entryNotOwned ? 'entry-not-owned' : staleShape ? client.configState : verify?.reason ?? 'broken'}
      primaryLabel={readOnly ? undefined : primaryLabel}
      readOnly={readOnly}
      setupAvailable={setupAvailable}
      brokenTitle={client?.entryNotOwned ? t('onboardingProviders.assistant.status.review') : brokenPlan ? t(brokenPlan.titleKey) : undefined}
      verifiedToolCount={verify?.phase === 'ok' ? verify.toolCount : null}
      approvalHint={t('onboardingProviders.assistant.hostApprovalHint', { client: label })}
      test={readOnly ? 'idle' : testState}
      busy={busy}
      confirmingRevoke={confirmingRevoke}
      copied={copied === 'client'}
      onPrimary={brokenPlan?.action === 'retest' ? handleTest : () => handleInstall(elsewhere)}
      onTest={handleTest}
      onRewrite={() => handleInstall(false)}
      onRevoke={() => selectedRevision ? setRevoke({ client: target, revision: selectedRevision }) : refreshChanged(label)}
      onRevokeConfirm={handleRevokeConfirm}
      onRevokeCancel={() => setRevoke(null)}
      onCopy={() => { if (setupAvailable) void copy('client', client.snippet) }}
    />
  )

  const checkText = t('onboardingProviders.assistant.example')
  const copyCheck = (
    <IconActionButton
      type="button"
      className="size-6 align-middle"
      data-assistant-check-copy
      aria-label={t('onboardingProviders.assistant.copyCheck')}
      title={t(copied === 'check' ? 'onboardingProviders.assistant.copied' : 'onboardingProviders.assistant.copyCheck')}
      onClick={() => { void copy('check', checkText) }}
      icon={copied === 'check'
        ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
        : <IconCopy size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
    />
  )
  const checkPhrase = (
    <>
      <div className="text-caption text-nomi-ink-40">{t('onboardingProviders.assistant.sayNow', { client: label })}</div>
      <div className="text-body-sm text-nomi-ink-80 leading-5 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-3 py-2">
        “{checkText}” {copyCheck}
      </div>
    </>
  )

  const migrationBlock = (
    <>
      {receipts.length > 0 ? (
        <McpMigrationPrompt phase="done" labels={migrationLabels.current} results={receipts} busy={busy} onRetry={handleRetryMigration} />
      ) : null}
      {migration && askHosts.length > 0 && deferred !== migration.appVersion ? (
        <McpMigrationPrompt
          phase="ask"
          hosts={askHosts.map((h) => h.label)}
          busy={busy}
          onDefer={handleDeferMigration}
          onConfirm={handleMigrate}
        />
      ) : null}
    </>
  )

  const genericSection = (
    <div ref={genericSectionRef} data-assistant-generic-clients className="border-t border-nomi-line-soft pt-3">
      <div className="text-body-sm font-semibold text-nomi-ink">{t('onboardingProviders.assistant.generic.title')}</div>
      <div className="mt-0.5 text-caption leading-4 text-nomi-ink-60">{t('onboardingProviders.assistant.generic.body')}</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <DesignButton
          type="button"
          size="xs"
          variant="default"
          data-assistant-generic-copy
          disabled={!generic}
          onClick={handleCopyGeneric}
          className="flex-1"
          leftSection={copied === 'generic'
            ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
            : <IconCopy size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
        >
          {copied === 'generic' ? t('onboardingProviders.assistant.copied') : t('onboardingProviders.assistant.generic.copy')}
        </DesignButton>
        <DesignButton
          type="button"
          size="xs"
          variant="subtle"
          onClick={() => window.open(GUIDE_URL, '_blank', 'noopener')}
          rightSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
          className="text-nomi-ink-60 hover:text-nomi-accent"
        >
          {t('onboardingProviders.assistant.guide')}
        </DesignButton>
      </div>
      {manual ? (
        <details className="mt-2 text-caption text-nomi-ink-60">
          <summary className="cursor-pointer hover:text-nomi-accent">{t('onboardingProviders.assistant.manual.title')}</summary>
          <p className="mt-1 leading-4">
            {t(windows ? 'onboardingProviders.assistant.manual.windowsHint' : 'onboardingProviders.assistant.manual.hint')}
            {projectSnippet ? (
              <>
                {' '}{t('onboardingProviders.assistant.manual.projectHint')}{' '}
                <IconActionButton
                  type="button"
                  className="size-6 align-middle"
                  data-assistant-manual-copy="codex-project"
                  aria-label={t('onboardingProviders.assistant.manual.project')}
                  title={t(copied === 'codex-project' ? 'onboardingProviders.assistant.copied' : 'onboardingProviders.assistant.manual.project')}
                  onClick={() => { void copy('codex-project', projectSnippet) }}
                  icon={copied === 'codex-project'
                    ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
                    : <IconCopy size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                />
              </>
            ) : null}
          </p>
          <div className="mt-1 grid grid-cols-2 gap-1">
            {MCP_ONBOARDING_CLIENTS.map(key => (
              <DesignButton
                key={key}
                type="button"
                size="xs"
                variant="subtle"
                data-assistant-manual-copy={key}
                onClick={() => { void copy(key, manual[key]) }}
              >
                {copied === key ? t('onboardingProviders.assistant.copied') : t(
                  key === 'claude' || key === 'codex' ? 'onboardingProviders.assistant.manual.command' : 'onboardingProviders.assistant.manual.link',
                  { client: key === 'vscode' ? 'VS Code' : CLIENT_LABEL[key] },
                )}
              </DesignButton>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )

  return (
    <FoldableModelCard
      glyph={<AssistantBrandLogo icon={getAssistantBrandIcon('mcp')} size={16} framed={false} />}
      glyphTone="ink"
      name={t('onboardingProviders.assistant.name')}
      subtitle={t('onboardingProviders.assistant.subtitle')}
      // Green indicates observed activity during this Nomi run. It is not a live-connection indicator.
      status={activation.headerStatus}
      statusLabel={statusLabel}
      defaultExpanded={false}
      onOpenDetails={onOpenDetails}
      detailMode={detailMode}
    >
      {!info.tokenReady ? (
        <div className="text-caption text-nomi-ink-60 leading-relaxed">
          {t('onboardingProviders.assistant.credentialPending')}
        </div>
      ) : listed.length === 0 ? (
        <>
          <div data-assistant-none-detected className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2.5 text-caption leading-relaxed text-nomi-ink-60">
            <IconAlertTriangle size={15} className="mt-0.5 shrink-0 text-nomi-ink-40" aria-hidden="true" />
            <span>{t('onboardingProviders.assistant.noneDetected', { clients: CLIENT_ORDER.map((key) => CLIENT_LABEL[key]).join(' / '), check: checkText })} {copyCheck}</span>
          </div>
          {genericSection}
        </>
      ) : (
        <>
          {listed.some((key) => info.clients[key]?.appInstalled) ? migrationBlock : null}
          <NomiSegmented
            ariaLabel={t('onboardingProviders.assistant.name')}
            density="compact"
            value={target}
            onChange={(value) => selectTarget(value as ClientKey)}
            options={listed.map((key) => ({
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <AssistantBrandLogo icon={getAssistantBrandIcon(key)} size={14} framed={false} />
                  {clientDot(key)}
                  {CLIENT_LABEL[key]}
                </span>
              ),
              value: key,
              dataAttrs: { 'data-assistant-client': key },
            }))}
          />

          {hasTarget ? statusBox : null}

          {hasTarget && !targetInstalled && (activation.box === 'using' || activation.box === 'recent') ? checkPhrase : null}
          {hasTarget && targetInstalled && activation.box !== 'broken' && activation.box !== 'elsewhere' ? (
            <>
              {/* 第二个开关：「连上」管能不能到 Nomi，「可信发起方」管连上后能不能自动发起制作。同一张卡说清两件事。 */}
              <div
                data-assistant-trust-row={target}
                className="flex items-center justify-between gap-3 rounded-nomi-sm border border-nomi-line px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-body-sm font-medium text-nomi-ink">
                    {t('onboardingProviders.assistant.trust.title', { client: label })}
                  </div>
                  <div className="mt-0.5 text-caption leading-4 text-nomi-ink-60">
                    {t('onboardingProviders.assistant.trust.hint')}
                  </div>
                </div>
                <DesignSwitch
                  checked={trusted}
                  onChange={(event) => onTrustChange(target, event.currentTarget.checked)}
                  aria-label={t('onboardingProviders.assistant.trust.title', { client: label })}
                />
              </div>
              {developmentConnection ? (
                <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-ink-05 px-3 py-2 text-caption text-nomi-ink-60">
                  <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-0.5 shrink-0 text-nomi-warning-ink" aria-hidden="true" />
                  <span>{t('onboardingProviders.assistant.developmentConnection')}</span>
                </div>
              ) : null}
              {checkPhrase}
              {/* 「让助手替你接模型」这件事的家在设置 →「模型」页顶部那张卡（它管的是「跟助手说什么」，
                  本卡管的是「把 Nomi 接进助手」）。这里只放一条指路，不在两处各留一份指引（P1）。 */}
              <DesignButton
                type="button"
                size="xs"
                variant="subtle"
                data-assistant-add-model-pointer
                onClick={() => window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))}
                className="self-start text-nomi-ink-60 hover:text-nomi-accent"
              >
                {t('onboardingProviders.assistant.addModelPointer')}
              </DesignButton>
            </>
          ) : null}

          {genericSection}
        </>
      )}

      {error ? <div className="text-caption text-workbench-danger-ink">{error}</div> : null}
      <div data-assistant-open-nomi-first className="text-caption leading-relaxed text-nomi-ink-40">{t('onboardingProviders.assistant.openNomiFirst')}</div>
    </FoldableModelCard>
  )
}
