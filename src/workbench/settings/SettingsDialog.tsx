import React, { type JSX } from 'react'
import { UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { IconAdjustmentsHorizontal, IconBrain, IconFolder, IconInfoCircle, IconLock, IconPlugConnected } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { confirmDialog, DesignModal, ICON_TIERS, NOMI_OVERLAY_Z_INDEX } from '../../design'
import {
  getSettingsEscapeOwnership,
  settingsEscapeTargetWasRemoved,
  shouldYieldSettingsEscape,
} from '../../design/overlayLayers'
import { getDesktopBridge } from '../../desktop/bridge'
import { useNomiColorScheme } from '../../theme/colorScheme'
import { getAppLocale, setAppLocale, SUPPORTED_LOCALES, type AppLocale } from '../../i18n'
import { ScreenshotHotkeySection } from './ScreenshotHotkeySection'
import { CanvasGestureSection } from './CanvasGestureSection'
import { AboutSection } from './AboutSection'
import { ProjectLocationSection } from './ProjectLocationSection'
import { AiModelsSection } from './AiModelsSection'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { AutomationPermissionsSection } from './AutomationPermissionsSection'
import { defaultAutomationPolicySettings } from './settingsAutomationView'
import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'
import { hasSettingsUnsavedChanges } from './settingsUnsavedChanges'
import { focusSettingsSectionWhenReady } from './settingsSectionFocus'
import { AttentionSoundSection } from './AttentionSoundSection'
import { TelemetrySection } from './TelemetrySection'
import { DiagnosticsBundleSection } from './DiagnosticsBundleSection'
import { AgentTraceSection } from './AgentTraceSection'
import { SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsPrimitives'

// ⚠️ 必须懒加载：SettingsDialog 本身是 NomiStudioApp 里**同步 import** 的，而接入面整棵树
// （OnboardingWizard / 各家 VendorCard / ComfyUI 那套）是个 160KB+ 的独立 chunk。直接 import
// 会把它整个拽进首屏主包——实测首帧慢到走查 60s 启动超时。走 chunkBoundary 保住边界，
// 顺带 chunk 挂了只降级这一个 tab、不拖死设置页。
const OnboardingDrawer = lazyWithChunkBoundary('模型', () =>
  import('../../ui/onboarding/OnboardingDrawer').then((module) => ({ default: module.OnboardingDrawer })),
)
// 纯类型（`import type` 会被编译期抹掉），不会把上面那个 160KB chunk 拽进首屏。
import type { ModelPageRequest } from '../../ui/onboarding/useModelPageRequest'

// 语言用「母语名」直读，不随界面语言翻译——换语言时两个名字都稳定可认（沿用 PR#50 的判断）。
const LOCALE_LABEL_KEY: Record<AppLocale, string> = { 'zh-CN': 'common.chinese', en: 'common.english' }

// 2026-11-29 设置栏重设计方案 S-A v2（SettingsRedesign.board.json）：
// 保留 6 个页签 ID 与全部深链兼容，理顺左栏顺序为：通用 / 模型 / AI 策略 / 自动化与权限 / 文件 / 关于；
// 窗口尺寸永久锁定 800×600px（data-settings-frame="fixed"，Δheight === 0px），删除动态撑缩与 yOffset。
export type SettingsTab = 'file' | 'models' | 'ai' | 'automation' | 'general' | 'about'
export type SettingsInitialSection = 'automation' | 'ai-models' | 'tikhub-connector' | null

const TABS: { id: SettingsTab; icon: typeof IconFolder; labelKey: string }[] = [
  { id: 'general', icon: IconAdjustmentsHorizontal, labelKey: 'settings.tab.general' },
  { id: 'models', icon: IconPlugConnected, labelKey: 'settings.tab.models' },
  { id: 'ai', icon: IconBrain, labelKey: 'settings.tab.ai' },
  { id: 'automation', icon: IconLock, labelKey: 'settings.tab.automation' },
  { id: 'file', icon: IconFolder, labelKey: 'settings.tab.file' },
  { id: 'about', icon: IconInfoCircle, labelKey: 'settings.tab.about' },
]

export function SettingsDialog({
  initialTab = 'file',
  initialSection = null,
  initialModelPageRequest = null,
  onClose,
}: {
  initialTab?: SettingsTab
  initialSection?: SettingsInitialSection
  /** 打开设置时就要落到模型 tab 里某一家的接入页（外部入口，如画布「高清 → 去接入」）。 */
  initialModelPageRequest?: ModelPageRequest
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { colorScheme, preference, setColorSchemePreference } = useNomiColorScheme()
  const [tab, setTab] = React.useState<SettingsTab>(initialTab)
  const [modelsMounted, setModelsMounted] = React.useState(initialTab === 'models')
  // 「去配置 KIE」这类请求：切到模型 tab 还不够，得让模型工作区直接落到那家的 Key 输入页。
  const [modelPageRequest, setModelPageRequest] = React.useState<ModelPageRequest>(initialModelPageRequest)
  React.useEffect(() => { if (initialModelPageRequest) setModelPageRequest(initialModelPageRequest) }, [initialModelPageRequest])
  // t 随语言变化重渲，渲染时读 getAppLocale() 即拿最新值（沿用 LanguageMenuButton 的做法）。
  const locale = getAppLocale()
  const [automationPolicy, setAutomationPolicy] = React.useState<AutomationPolicySettings>(defaultAutomationPolicySettings)
  const [automationPolicyLoaded, setAutomationPolicyLoaded] = React.useState(false)
  const dialogRef = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLElement>(null)
  const navRef = React.useRef<HTMLElement>(null)
  const closePromptOpenRef = React.useRef(false)

  const requestClose = React.useCallback(async (): Promise<void> => {
    if (!hasSettingsUnsavedChanges(dialogRef.current)) {
      onClose()
      return
    }
    if (closePromptOpenRef.current) return
    closePromptOpenRef.current = true
    try {
      const discard = await confirmDialog({
        title: t('settings.unsaved.title'),
        message: t('settings.unsaved.message'),
        confirmLabel: t('settings.unsaved.discard'),
        danger: true,
      })
      if (discard) onClose()
    } finally {
      closePromptOpenRef.current = false
    }
  }, [onClose, t])

  const selectTab = React.useCallback((nextTab: SettingsTab): void => {
    if (nextTab === 'models') setModelsMounted(true)
    setTab(nextTab)
  }, [])

  React.useEffect(() => selectTab(initialTab), [initialTab, selectTab])

  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const nav = navRef.current
      const active = nav?.querySelector<HTMLElement>(`[data-settings-tab-id="${tab}"]`)
      if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return
      nav.scrollTo({
        left: active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2,
        behavior: 'auto',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [tab])

  // 深链：那一节可能还没挂出来（「模型」页懒加载），每帧试到焦点真的进了那一节为止（settingsSectionFocus）。
  // 等自动化策略读完再开始：那之前「自动化」那一节的控件全是禁用的，落不上。
  React.useEffect(() => {
    if (!initialSection || !automationPolicyLoaded) return undefined
    return focusSettingsSectionWhenReady({
      dialog: () => dialogRef.current,
      section: () => contentRef.current?.querySelector<HTMLElement>(`[data-settings-section="${initialSection}"]`) ?? null,
    })
  }, [automationPolicyLoaded, initialSection, tab])

  React.useEffect(() => {
    let active = true
    const policy = getDesktopBridge()?.settings?.automationPolicy
    if (!policy?.get) {
      setAutomationPolicyLoaded(true)
      return
    }
    void policy.get()
      .then((value) => {
        if (active && value) setAutomationPolicy(value)
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setAutomationPolicyLoaded(true)
      })
    return () => {
      active = false
    }
  }, [])

  // 目标控件先处理 Esc；document 冒泡仍早于画布的 window 快捷键，所以不会误触画布。
  React.useEffect(() => {
    const delegatedEscapes = new WeakSet<KeyboardEvent>()
    const externalEscapes = new WeakSet<KeyboardEvent>()

    const markDelegatedEscape = (event: KeyboardEvent): void => {
      const dialog = dialogRef.current
      if (event.key !== 'Escape' || !dialog) return
      if (event.isComposing) {
        delegatedEscapes.add(event)
        return
      }
      const ownership = getSettingsEscapeOwnership(dialog, event.target)
      // A later dialog owns the complete event path, including its own document/window handler.
      if (ownership.dialogAbove) {
        externalEscapes.add(event)
        return
      }
      if (shouldYieldSettingsEscape(ownership)) delegatedEscapes.add(event)
    }

    const onKeyBubble = (event: KeyboardEvent): void => {
      const dialog = dialogRef.current
      if (event.key !== 'Escape' || !dialog) return
      if (externalEscapes.has(event)) return
      if (getSettingsEscapeOwnership(dialog, event.target).dialogAbove) return

      const ownership = {
        dialogAbove: false,
        openPopup: delegatedEscapes.has(event),
        targetOwnsEscape: event.defaultPrevented,
        targetWasRemoved: settingsEscapeTargetWasRemoved(event.target),
      }
      if (shouldYieldSettingsEscape(ownership)) {
        event.stopPropagation()
        return
      }

      event.stopPropagation()
      // 模型抽屉是下钻式的：站在子页上时 Esc 先退一层。排掉首页，保证首页按 Esc 可正常关闭设置。
      if (tab === 'models' && dialog.querySelector('[data-model-settings-page]:not([data-model-settings-page="home"])')) {
        event.preventDefault()
        window.dispatchEvent(new CustomEvent('nomi-model-settings-back'))
        return
      }
      void requestClose()
    }

    window.addEventListener('keydown', markDelegatedEscape, true)
    document.addEventListener('keydown', onKeyBubble)
    return () => {
      window.removeEventListener('keydown', markDelegatedEscape, true)
      document.removeEventListener('keydown', onKeyBubble)
    }
  }, [requestClose, tab])

  const updateAutomationPolicy = React.useCallback((patch: Partial<AutomationPolicySettings>): void => {
    if (!automationPolicyLoaded) return
    setAutomationPolicy((current) => {
      const next = { ...current, ...patch }
      void getDesktopBridge()
        ?.settings?.automationPolicy?.set(next)
        .then((stored) => {
          if (stored) {
            setAutomationPolicy(stored)
            window.dispatchEvent(new CustomEvent('nomi-automation-policy-changed'))
          }
        })
        .catch(() => undefined)
      return next
    })
  }, [automationPolicyLoaded])

  return (
    <DesignModal
      opened
      centered
      onClose={() => { void requestClose() }}
      title={t('settings.title')}
      size={800}
      padding={0}
      innerScroll
      closeOnEscape={false}
      trapFocus={false}
      returnFocus={false}
      zIndex={NOMI_OVERLAY_Z_INDEX.applicationModal}
      // 存量锚点（冻结名单 dialogAnchorFreeze.test.ts）：几十个走查按它认设置框。当前页签看页签按钮上的 aria-current。
      frozenAnchors={{ 'data-settings-overlay': 'true', 'data-settings-dialog': 'true' }}
      closeButtonProps={{ 'aria-label': t('settings.close'), ...{ 'data-settings-close': 'true' } }}
      classNames={{
        content: 'rounded-nomi-lg bg-nomi-paper shadow-nomi-lg',
        header: 'absolute inset-x-0 top-0 z-20 !min-h-0 !bg-transparent px-4 py-3 pointer-events-none [&_button]:pointer-events-auto',
        title: 'hidden sm:block',
        body: 'p-0',
      }}
    >
      <div
        ref={(node) => { dialogRef.current = node?.closest<HTMLDivElement>('[role="dialog"]') ?? null }}
        data-settings-frame="fixed"
        data-board="settings.fixed-frame"
        className="relative flex h-[600px] max-h-full w-full flex-col overflow-hidden sm:flex-row"
      >
        <aside
          ref={navRef}
          data-settings-nav
          className="flex w-full flex-none flex-row gap-0.5 overflow-x-auto border-b border-nomi-line bg-nomi-ink-05 p-2 sm:w-[188px] sm:flex-col sm:overflow-x-visible sm:border-b-0 sm:border-r sm:p-3 sm:pt-12"
        >
          {TABS.map(({ id, icon: Icon, labelKey }) => (
            <button
              key={id}
              type="button"
              data-settings-tab-id={id}
              aria-current={tab === id ? 'page' : undefined}
              className={cn(
                'flex w-auto shrink-0 items-center gap-2.5 rounded-nomi-sm border-0 px-3 py-2 text-left text-body-sm cursor-pointer transition-colors duration-nomi-fast ease-nomi-fast sm:w-full',
                tab === id ? 'bg-nomi-ink text-nomi-paper' : 'bg-transparent text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink',
              )}
              onClick={() => selectTab(id)}
            >
              <Icon size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" /> {t(labelKey)}
            </button>
          ))}
        </aside>

        <section
          ref={contentRef}
          data-settings-content
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {modelsMounted ? (
            // 模型管理是独立工作区，首次访问后保持挂载。切走再回来时，向导步骤和脚本草稿不会重置。
            <div
              hidden={tab !== 'models'}
              style={{ display: tab !== 'models' ? 'none' : undefined }}
              data-settings-page="models"
              data-settings-model-workspace
              data-settings-section="models"
              className="flex h-full min-h-0 flex-col overflow-hidden [&_[data-model-settings-page]>header]:pr-14 [&>div:not([data-model-settings-page])>:first-child]:pr-14"
            >
              {/* 本地 Suspense 保住懒加载边界；没有访问模型页时仍不会下载接入模块。 */}
              <React.Suspense fallback={<div className="px-5 py-4 pr-14 text-caption text-nomi-ink-40">{t('settings.automation.loading')}</div>}>
                <OnboardingDrawer pageRequest={modelPageRequest} dataSourceRequested={initialSection === 'tikhub-connector'} />
              </React.Suspense>
            </div>
          ) : null}

          {tab === 'general' ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden" data-board="settings.general.top-appearance-locale">
              <SettingsPageHeader
                title={t('settings.general.title')}
                subtitle={t('settings.general.subtitle')}
              />
              <div
                data-board="u3.settings.general-compact"
                className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3.5"
              >
                <SettingsGroup title={t('settings.general.groupAppearance')}>
                  <SettingsRow
                    title={t('theme.appearance')}
                    subtitle={t('settings.general.appearanceHint')}
                    trailing={(
                      <div
                        role="group"
                        aria-label={t('theme.appearance')}
                        className="inline-flex items-center gap-0.5 rounded-nomi-sm bg-nomi-ink-05 p-0.5"
                      >
                        {([
                          { value: 'light', label: t('theme.light') },
                          { value: 'dark', label: t('theme.dark') },
                          { value: 'system', label: t('settings.general.appearanceSystem') },
                        ] as const).map((option) => {
                          const active = preference === option.value
                          const switchAriaLabel =
                            option.value === 'dark' && colorScheme === 'light'
                              ? t('theme.switchToDark')
                              : option.value === 'light' && colorScheme === 'dark'
                                ? t('theme.switchToLight')
                                : undefined
                          return (
                            <UnstyledButton
                              key={option.value}
                              type="button"
                              data-settings-theme={option.value}
                              aria-pressed={active}
                              aria-label={switchAriaLabel}
                              onClick={() => setColorSchemePreference(option.value)}
                              className={cn(
                                'rounded-nomi-sm border-0 px-2.5 py-1 text-caption cursor-pointer transition-colors duration-nomi-fast ease-nomi-fast',
                                active
                                  ? 'bg-nomi-paper font-medium text-nomi-ink shadow-nomi-sm'
                                  : 'bg-transparent text-nomi-ink-60 hover:text-nomi-ink',
                              )}
                            >
                              {option.label}
                            </UnstyledButton>
                          )
                        })}
                      </div>
                    )}
                  />
                  <SettingsRow
                    title={t('common.language')}
                    subtitle={t('settings.general.languageHint')}
                    trailing={(
                      <div
                        role="group"
                        aria-label={t('common.language')}
                        className="inline-flex items-center gap-0.5 rounded-nomi-sm bg-nomi-ink-05 p-0.5"
                      >
                        {SUPPORTED_LOCALES.map((option) => (
                          <button
                            key={option}
                            type="button"
                            data-settings-locale={option}
                            aria-pressed={option === locale}
                            onClick={() => setAppLocale(option)}
                            className={cn(
                              'rounded-nomi-sm border-0 px-2.5 py-1 text-caption cursor-pointer transition-colors duration-nomi-fast ease-nomi-fast',
                              option === locale
                                ? 'bg-nomi-paper font-medium text-nomi-ink shadow-nomi-sm'
                                : 'bg-transparent text-nomi-ink-60 hover:text-nomi-ink',
                            )}
                          >
                            {t(LOCALE_LABEL_KEY[option])}
                          </button>
                        ))}
                      </div>
                    )}
                  />
                </SettingsGroup>

                <SettingsGroup title={t('settings.general.groupInteraction')}>
                  <CanvasGestureSection />
                  <ScreenshotHotkeySection />
                  <AttentionSoundSection />
                </SettingsGroup>

                <SettingsGroup title={t('settings.general.groupPrivacy')}>
                  <TelemetrySection />
                  <DiagnosticsBundleSection />
                  <AgentTraceSection />
                </SettingsGroup>
              </div>
            </div>
          ) : tab === 'file' ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden" data-board="settings.file.unified">
              <SettingsPageHeader
                title={t('settings.file.title')}
                subtitle={t('settings.file.subtitle')}
              />
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                <ProjectLocationSection />
              </div>
            </div>
          ) : tab === 'ai' ? (
            <fieldset
              disabled={!automationPolicyLoaded}
              aria-busy={!automationPolicyLoaded}
              title={!automationPolicyLoaded ? t('settings.automation.loading') : undefined}
              className="m-0 flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-0 p-0"
            >
              <AiModelsSection
                settings={automationPolicy}
                onChange={updateAutomationPolicy}
              />
            </fieldset>
          ) : tab === 'automation' ? (
            <fieldset
              disabled={!automationPolicyLoaded}
              aria-busy={!automationPolicyLoaded}
              title={!automationPolicyLoaded ? t('settings.automation.loading') : undefined}
              className="m-0 flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-0 p-0"
            >
              <AutomationPermissionsSection settings={automationPolicy} onChange={updateAutomationPolicy} />
            </fieldset>
          ) : tab === 'about' ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden" data-board="settings.about.unified">
              <AboutSection onClose={() => { void requestClose() }} />
            </div>
          ) : null}
        </section>
      </div>
    </DesignModal>
  )
}
