import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAdjustmentsHorizontal, IconBrain, IconFolder, IconInfoCircle, IconPlugConnected, IconShieldCheck, IconX } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { confirmDialog, DesignButton, DesignModal, ICON_TIERS, NOMI_OVERLAY_Z_INDEX, NomiSegmented } from '../../design'
import { hasOpenDialogAbove, useSettingsEscape } from '../../design/overlayLayers'
import { getDesktopBridge } from '../../desktop/bridge'
import { useAutomationPolicyWrite } from './automationPolicyWrite'
import { useNomiColorScheme } from '../../theme/colorScheme'
import { getAppLocale, setAppLocale, SUPPORTED_LOCALES, type AppLocale } from '../../i18n'
import { ScreenshotHotkeySection } from './ScreenshotHotkeySection'
import { CanvasGestureSection } from './CanvasGestureSection'
import { AboutSection } from './AboutSection'
import { AutoSaveSection } from './AutoSaveSection'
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
import { AssistantConnectionContext, type AssistantCheckResults } from '../../ui/onboarding/assistantConnectionContext'

// 语言用「母语名」直读，不随界面语言翻译——换语言时两个名字都稳定可认（沿用 PR#50 的判断）。
const LOCALE_LABEL_KEY: Record<AppLocale, string> = { 'zh-CN': 'common.chinese', en: 'common.english' }

// 2026-11-29 设置栏重设计方案 S-A v2（SettingsRedesign.board.json）：
// 保留 6 个页签 ID 与全部深链兼容，理顺左栏顺序为：通用 / 模型 / AI 策略 / 自动化与权限 / 文件 / 关于；
// 窗口尺寸上限 800×600px，矮窗上下各留 32px（data-settings-frame="fixed"，Δheight === 0px），删除动态撑缩与 yOffset。
export type SettingsTab = 'file' | 'models' | 'ai' | 'automation' | 'general' | 'about'
export type SettingsInitialSection = 'automation' | 'ai-models' | 'model-box-subpage' | 'tikhub-connector' | 'telemetry' | null

type TabEntry = { id: SettingsTab; icon: typeof IconFolder; labelKey: string }
type TabGroup = { id: 'preferences' | 'connections' | 'application'; labelKey: string; tabs: TabEntry[] }

const TABS: TabEntry[] = [
  { id: 'general', icon: IconAdjustmentsHorizontal, labelKey: 'settings.tab.general' },
  { id: 'ai', icon: IconBrain, labelKey: 'settings.tab.ai' },
  { id: 'file', icon: IconFolder, labelKey: 'settings.tab.file' },
  { id: 'models', icon: IconPlugConnected, labelKey: 'settings.tab.models' },
  { id: 'automation', icon: IconShieldCheck, labelKey: 'settings.tab.automation' },
  { id: 'about', icon: IconInfoCircle, labelKey: 'settings.tab.about' },
]

const TAB_BY_ID = Object.fromEntries(TABS.map((entry) => [entry.id, entry])) as Record<SettingsTab, TabEntry>

const NAV_GROUPS: TabGroup[] = [
  {
    id: 'preferences',
    labelKey: 'settings.navGroups.preferences',
    tabs: [TAB_BY_ID.general, TAB_BY_ID.ai, TAB_BY_ID.file],
  },
  {
    id: 'connections',
    labelKey: 'settings.navGroups.connections',
    tabs: [TAB_BY_ID.models, TAB_BY_ID.automation],
  },
  {
    id: 'application',
    labelKey: 'settings.navGroups.application',
    tabs: [TAB_BY_ID.about],
  },
]

export function SettingsDialog({
  initialTab = 'general',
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
  // 手动切页只打开页签首页，不能重放最初的整理页深链。
  const [{ tab, section }, setPage] = React.useState({ tab: initialTab, section: initialSection })
  const [modelsMounted, setModelsMounted] = React.useState(initialTab === 'models')
  const [results, setResults] = React.useState<AssistantCheckResults>({})
  const assistantConnections = React.useMemo(() => ({ results, setResults }), [results])
  // 「去配置 KIE」这类请求：切到模型 tab 还不够，得让模型工作区直接落到那家的 Key 输入页。
  const [modelPageRequest, setModelPageRequest] = React.useState<ModelPageRequest>(initialModelPageRequest)
  const [modelHomeRequest, requestModelHome] = React.useReducer((n: number) => n + 1, 0)
  const [automationVisit, resetAutomation] = React.useReducer((n: number) => n + 1, 0)
  const editedFields = React.useRef(new WeakSet<Element>())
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

  const selectTab = React.useCallback((nextTab: SettingsTab, nextSection: SettingsInitialSection = null): void => {
    if (nextTab === 'models') setModelsMounted(true)
    setPage((current) => current.tab === nextTab && current.section === nextSection
      ? current
      : { tab: nextTab, section: nextSection })
  }, [])

  const editingModel = React.useCallback((): boolean => {
    // 模型详情和工作流在 Portal 里，沿用 Esc 的层级判定，不能让后台请求越过前台编辑器。
    if (dialogRef.current && hasOpenDialogAbove(dialogRef.current)) return true
    const workspace = contentRef.current?.querySelector<HTMLElement>('[data-settings-model-workspace]')
    // 不读取或保存输入内容。用户回到首页和助手要求跳转都不能丢掉正在编辑的表单。
    return !!workspace && (hasSettingsUnsavedChanges(workspace)
      || Array.from(workspace.querySelectorAll('input, textarea')).some(field => editedFields.current.has(field)))
  }, [])
  React.useEffect(() => {
    if (initialModelPageRequest?.setup && editingModel()) {
      initialModelPageRequest.setup.finish({ opened: false, reason: 'request_replaced' })
      return
    }
    setModelPageRequest(initialModelPageRequest)
    selectTab(initialTab, initialSection)
  }, [initialModelPageRequest, editingModel, initialTab, initialSection, selectTab])

  // 只有用户点左栏才要求回到首层。外部传来的平台和设置项深链仍按原目标打开。
  const selectFromNav = (id: SettingsTab) => {
    modelPageRequest?.setup?.finish({ opened: false, reason: 'request_replaced' })
    if (id === 'models') {
      setModelPageRequest(null)
      if (!editingModel()) requestModelHome()
    }
    if (id === 'automation' && tab === id && contentRef.current?.querySelector('[data-settings-section="mcp-assistant-connections"]')) {
      resetAutomation()
    }
    selectTab(id)
  }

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
    if (!section || !automationPolicyLoaded) return undefined
    return focusSettingsSectionWhenReady({
      dialog: () => dialogRef.current,
      section: () => contentRef.current?.querySelector<HTMLElement>(`[data-settings-section="${section}"]`) ?? null,
    })
  }, [automationPolicyLoaded, section, tab])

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

  const escape = useSettingsEscape(dialogRef, (dialog) => {
    // 模型子页先返回一层，首页和其余页签走原有的未保存确认。
    if (tab === 'models' && dialog.querySelector('[data-model-settings-page]:not([data-model-settings-page="home"])')) {
      window.dispatchEvent(new CustomEvent('nomi-model-settings-back'))
      return
    }
    void requestClose()
  })

  const { update: updateAutomationPolicy, error: automationPolicyError } = useAutomationPolicyWrite(automationPolicy, setAutomationPolicy, automationPolicyLoaded)

  const automationPolicyBanner = automationPolicyError ? (
    <p role="alert" data-automation-policy-error className="m-0 shrink-0 border-b border-nomi-line-soft px-4 py-2 text-caption text-nomi-danger-ink">
      {automationPolicyError}
    </p>
  ) : null

  return (
    <DesignModal
      opened
      centered
      onClose={() => { void requestClose() }}
      title={t('settings.title')}
      size={800}
      padding={0}
      innerScroll
      {...escape}
      // 模型任务可能从详情弹窗回到外层。交给当前设置窗接住首尾 Tab，详情和选择面板仍走各自的 Portal。
      trapFocus={tab === 'models'}
      returnFocus={false}
      zIndex={NOMI_OVERLAY_Z_INDEX.applicationModal}
      // 存量锚点（冻结名单 dialogAnchorFreeze.test.ts）：几十个走查按它认设置框。当前页签看页签按钮上的 aria-current。
      frozenAnchors={{ 'data-settings-overlay': 'true', 'data-settings-dialog': 'true' }}
      closeButtonProps={{
        'aria-label': t('settings.close'),
        ...{ 'data-settings-close': 'true' },
        size: 28,
        className: '!size-7 text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink',
        icon: <IconX size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />,
      }}
      classNames={{
        content: 'rounded-nomi-lg bg-nomi-paper shadow-nomi-lg',
        header: 'absolute inset-x-0 top-0 z-20 flex h-14 !min-h-0 items-center justify-end !bg-transparent px-4 py-0 pointer-events-none [&_button]:pointer-events-auto',
        title: 'sr-only',
        body: 'p-0',
      }}
    >
      <div
        ref={(node) => { dialogRef.current = node?.closest<HTMLDivElement>('[role="dialog"]') ?? null }}
        data-settings-frame="fixed"
        data-board="settings.fixed-frame"
        className="relative flex h-[min(600px,calc(100dvh-64px))] w-full flex-col overflow-hidden sm:flex-row"
      >
        <aside
          ref={navRef}
          data-settings-nav
          aria-label={t('settings.title')}
          className="flex w-full flex-none flex-row gap-2 overflow-x-auto border-b border-nomi-line-soft bg-nomi-ink-05 p-2 sm:w-[188px] sm:flex-col sm:gap-4 sm:overflow-y-auto sm:overflow-x-visible sm:border-b-0 sm:border-r sm:p-3"
        >
          <div className="hidden px-2 py-1 text-body-sm font-semibold text-nomi-ink sm:block">{t('settings.title')}</div>
          <div className="flex flex-row gap-1 sm:flex-col sm:gap-4">
            {NAV_GROUPS.map((group) => (
              <div key={group.id} data-settings-nav-group={group.id} className="flex flex-row gap-1 sm:flex-col sm:gap-1">
                <div className="hidden px-2 pb-1 text-caption font-medium text-nomi-ink-60 sm:block">
                  {t(group.labelKey)}
                </div>
                {group.tabs.map(({ id, icon: Icon, labelKey }) => {
                  const active = tab === id
                  return (
                    <DesignButton
                      key={id}
                      type="button"
                      size="xs"
                      variant={active ? 'filled' : 'subtle'}
                      data-settings-tab-id={id}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        '!h-auto min-h-9 w-auto shrink-0 !justify-start !px-2 !py-2 text-left sm:w-full',
                        '[&_.mantine-Button-inner]:justify-start [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal',
                      )}
                      onClick={() => selectFromNav(id)}
                    >
                      <span className="flex items-center gap-2 text-left text-body-sm leading-4">
                        <Icon size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0" aria-hidden="true" />
                        <span>{t(labelKey)}</span>
                      </span>
                    </DesignButton>
                  )
                })}
              </div>
            ))}
          </div>
        </aside>

        <section
          ref={contentRef}
          data-settings-content
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {modelsMounted ? (
            // 工作区常驻。左栏重选只重置浏览路径，不重建工作区或中断编辑。
            <div
              hidden={tab !== 'models'}
              style={{ display: tab !== 'models' ? 'none' : undefined }}
              data-settings-page="models"
              data-settings-model-workspace
              onInputCapture={({ target }) => {
                if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement
                  && ['text', 'password', 'url', 'number'].includes(target.type))) {
                  editedFields.current.add(target)
                }
              }}
              data-settings-section="models"
              className="flex h-full min-h-0 flex-col overflow-hidden [&_[data-model-settings-page]>header]:pr-14 [&>div:not([data-model-settings-page])>:first-child]:pr-14"
            >
              {/* 本地 Suspense 保住懒加载边界；没有访问模型页时仍不会下载接入模块。 */}
              <React.Suspense fallback={<div className="px-5 py-4 pr-14 text-caption text-nomi-ink-40">{t('settings.automation.loading')}</div>}>
                <AssistantConnectionContext.Provider value={assistantConnections}>
                  <OnboardingDrawer pageRequest={modelPageRequest} isEditingModel={editingModel} homeRequest={modelHomeRequest} dataSourceRequested={section === 'tikhub-connector'} />
                </AssistantConnectionContext.Provider>
              </React.Suspense>
            </div>
          ) : null}

          {tab === 'general' ? (
            <div className="flex h-full min-h-0 flex-col overflow-hidden" data-board="settings.general.top-appearance-locale">
              <SettingsPageHeader title={t('settings.general.title')} />
              <div
                data-board="u3.settings.general-compact"
                className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
              >
                <SettingsGroup title={t('settings.general.groupAppearance')}>
                  <SettingsRow
                    title={t('theme.appearance')}
                    subtitle={t('settings.general.appearanceHint')}
                    trailing={(
                      <NomiSegmented
                        ariaLabel={t('theme.appearance')}
                        selectionRole="toggle"
                        density="compact"
                        fit="content"
                        allowReselect
                        value={preference}
                        onChange={(next) => setColorSchemePreference(next as typeof preference)}
                        options={[
                          {
                            value: 'light',
                            label: t('theme.light'),
                            ariaLabel: colorScheme === 'dark' ? t('theme.switchToLight') : undefined,
                            title: colorScheme === 'dark' ? t('theme.switchToLight') : undefined,
                            dataAttrs: { 'data-settings-theme': 'light' },
                          },
                          {
                            value: 'dark',
                            label: t('theme.dark'),
                            ariaLabel: colorScheme === 'light' ? t('theme.switchToDark') : undefined,
                            title: colorScheme === 'light' ? t('theme.switchToDark') : undefined,
                            dataAttrs: { 'data-settings-theme': 'dark' },
                          },
                          {
                            value: 'system',
                            label: t('settings.general.appearanceSystem'),
                            dataAttrs: { 'data-settings-theme': 'system' },
                          },
                        ]}
                      />
                    )}
                  />
                  <SettingsRow
                    title={t('common.language')}
                    subtitle={t('settings.general.languageHint')}
                    trailing={(
                      <NomiSegmented
                        ariaLabel={t('common.language')}
                        selectionRole="toggle"
                        density="compact"
                        fit="content"
                        value={locale}
                        onChange={(next) => setAppLocale(next as AppLocale)}
                        options={SUPPORTED_LOCALES.map((option) => ({
                          value: option,
                          label: t(LOCALE_LABEL_KEY[option]),
                          dataAttrs: { 'data-settings-locale': option },
                        }))}
                      />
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
              <SettingsPageHeader title={t('settings.file.title')} />
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                <ProjectLocationSection />
                <AutoSaveSection />
              </div>
            </div>
          ) : tab === 'ai' ? (
            <fieldset
              disabled={!automationPolicyLoaded}
              aria-busy={!automationPolicyLoaded}
              title={!automationPolicyLoaded ? t('settings.automation.loading') : undefined}
              className="m-0 flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-0 p-0"
            >
              {automationPolicyBanner}
              <AiModelsSection
                view={section === 'model-box-subpage' ? 'model-box' : 'main'}
                onViewChange={(view) => selectTab('ai', view === 'model-box' ? 'model-box-subpage' : null)}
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
              {automationPolicyBanner}
              <AssistantConnectionContext.Provider value={assistantConnections}>
                <AutomationPermissionsSection key={automationVisit} settings={automationPolicy} onChange={updateAutomationPolicy} />
              </AssistantConnectionContext.Provider>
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
