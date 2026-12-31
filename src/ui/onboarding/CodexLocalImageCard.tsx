/**
 * 「Codex 本地生图」接入卡（无 key 的本机 provider，与 ComfyuiLocalCard / DreaminaMemberCard 同一模式）。
 *
 * **为什么要单独一张卡**：Codex 在 Nomi 里是两个方向相反的东西，此前被一个按钮绑在一起：
 *   - Codex **→** Nomi：Codex 当司机，经 MCP 驱动 Nomi 建项目/出图（「接入 AI 编程助手」卡）。
 *   - Nomi **→** Codex：Nomi spawn `codex exec` 帮用户出图，烧用户自己的 ChatGPT 额度（**本卡**）。
 * 旧实现里本卡不存在：codex-local 被排除在模型列表外，它唯一的开关是「接入 AI 编程助手」的**副作用**
 * （接入 MCP 顺带开生图、撤销顺带关），而且抽屉每次刷新都会把它掰回 MCP 接入状态——用户自己关掉
 * 也会被冲回去。拆成本卡后：两个方向各开各的，用户的开关是用户的。
 *
 * 接入 = 把种子 vendor（默认 enabled:false）翻成 true。生成门槛本就「authType:'none' + enabled」不要 key。
 * 不探测 codex 是否已装/已登录（无该 IPC）：如实在卡里写明前提，别假装知道（D4 诚实交付）。
 */
import React, { type JSX } from 'react'
import { MODEL_ACCESS_ENTRY } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { useTranslation } from 'react-i18next'
import { IconCircleCheck } from '@tabler/icons-react'
import { getAssistantBrandIcon } from '../../config/assistantIcons'
import { DesignButton, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { AssistantBrandLogo } from '../../workbench/settings/SettingsPrimitives'
import { userFailureText } from '../../workbench/observability/userText'
import { notify } from '../notificationPolicy'
import { FoldableModelCard } from './FoldableModelCard'
import { CODEX_LOCAL_VENDOR_KEY } from './codexLocalProvider'

type CodexLocalImageCardProps = {
  /** vendor.enabled（父组件从 listVendors 下传，单一来源）。 */
  enabled: boolean
  /** 开/关后冒泡，父组件重查 + 重新分桶。 */
  onChanged: () => void
  onOpenDetails?: () => void
  detailMode?: boolean
}

export function CodexLocalImageCard({ enabled, onChanged, onOpenDetails, detailMode = false }: CodexLocalImageCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const catalog = getDesktopBridge()?.modelCatalog
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  // 老 preload（无模型目录口）：整卡不显，避免坏入口。
  if (!catalog?.upsertVendor) return null

  const toggle = (next: boolean) => {
    setBusy(true)
    setError('')
    try {
      // 只翻 enabled——applyVendorUpsert 保留 authType/baseUrl（同 ComfyuiLocalCard）。
      catalog.upsertVendor({ key: CODEX_LOCAL_VENDOR_KEY, enabled: next })
      onChanged()
    } catch (error) {
      // 例如旧安装包打开了新版本目录时，主进程会为防止降级而拒绝写盘（invokeSync 同步抛）。
      // 不能让这个受保护的错误穿过 React 事件处理器变成“按钮点了没反应”（静默失败根因修）。
      notify({
        identity: CODEX_LOCAL_VENDOR_KEY, reason: 'vendor-enabled-write', level: 'inline', type: 'error',
        message: userFailureText(next ? 'onboardingProviders.comfyLocal.enableFailed' : 'onboardingProviders.comfyLocal.disableFailed', error),
        present: setError,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <FoldableModelCard
      dataAccessEntry={MODEL_ACCESS_ENTRY.codexLocal}
      glyph={<AssistantBrandLogo icon={getAssistantBrandIcon('codex')} size={18} framed={false} />}
      glyphTone="logo"
      name={t('onboardingProviders.codexImage.name')}
      subtitle={t('onboardingProviders.codexImage.subtitle')}
      status={enabled ? 'ok' : 'todo'}
      statusLabel={t(enabled ? 'onboardingProviders.codexImage.status.on' : 'onboardingProviders.codexImage.status.off')}
      defaultExpanded={false}
      onOpenDetails={onOpenDetails}
      detailMode={detailMode}
    >
      {enabled ? (
        <div className="flex items-start gap-2 rounded-nomi-sm bg-nomi-accent-soft px-3 py-2.5">
          <IconCircleCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 mt-0.5 text-nomi-accent" />
          <div className="min-w-0">
            <div className="text-body-sm font-semibold text-nomi-ink">{t('onboardingProviders.codexImage.readyTitle')}</div>
            <div className="text-caption text-nomi-ink-60 mt-0.5">{t('onboardingProviders.codexImage.readyBody')}</div>
          </div>
        </div>
      ) : null}

      <div className="text-caption text-nomi-ink-60 leading-4">{t('onboardingProviders.codexImage.requirement')}</div>
      {/* 明说和「接入 AI 编程助手」是两回事——那张卡是「助手来用 Nomi」，这张是「Nomi 用 Codex 出图」。 */}
      <div className="text-caption text-nomi-ink-40 leading-4">{t('onboardingProviders.codexImage.notTheSame')}</div>

      {enabled ? (
        <DesignButton
          type="button"
          size="xs"
          variant="subtle"
          onClick={() => toggle(false)}
          disabled={busy}
          className="self-start text-nomi-ink-60 hover:text-workbench-danger-ink"
        >
          {t('onboardingProviders.codexImage.turnOff')}
        </DesignButton>
      ) : (
        <DesignButton
          type="button"
          size="sm"
          variant="filled"
          onClick={() => toggle(true)}
          disabled={busy}
          className="w-full"
        >
          {t('onboardingProviders.codexImage.turnOn')}
        </DesignButton>
      )}
      {error ? <div role="status" className="text-caption text-workbench-danger-ink">{error}</div> : null}
    </FoldableModelCard>
  )
}
