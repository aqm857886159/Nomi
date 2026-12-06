import React, { useLayoutEffect, useRef, useState } from 'react'
import {
  IconAdjustmentsHorizontal,
  IconArrowLeft,
  IconShieldCheck,
  IconBrain,
  IconFolder,
  IconInfoCircle,
  IconPlugConnected,
  IconX,
} from '@tabler/icons-react'
import { DesignButton, IconActionButton } from '../../../../design/actions'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { NomiSegmented } from '../../../../design/NomiSegmented'
import { useNomiColorScheme } from '../../../../theme/colorScheme'
import { LabLocaleGate } from '../../labLocaleGate'
import { AI } from './AI'
import { About } from './About'
import { Automation } from './Automation'
import { File } from './File'
import { General } from './General'
import { Models } from './Models'
import { OptionsContext, type Option, type Scenario, type Tab } from './optionsContext'

const tabs = {
  general: { label: ['通用', 'General'], icon: IconAdjustmentsHorizontal, component: General },
  models: { label: ['模型', 'Models'], icon: IconPlugConnected, component: Models },
  ai: { label: ['AI 策略', 'AI policy'], icon: IconBrain, component: AI },
  automation: { label: ['自动化与权限', 'Automation & permissions'], icon: IconShieldCheck, component: Automation },
  file: { label: ['文件与保存', 'File & saving'], icon: IconFolder, component: File },
  about: { label: ['关于', 'About'], icon: IconInfoCircle, component: About },
}
const scenarios: Record<Scenario, [string, string]> = {
  normal: ['已配置', 'Configured'],
  empty: ['未配置', 'Empty'],
  long: ['长文本', 'Long text'],
  error: ['异常', 'Error'],
  loading: ['加载', 'Loading'],
}
const flatTabs: Tab[] = ['general', 'models', 'ai', 'automation', 'file', 'about']
const query = new URLSearchParams(window.location.search)

export function SettingsOptions() {
  const [option, setOption] = useState<Option>('A')
  const [tab, select] = useState<Tab>('general')
  const [stack, setStack] = useState<{ id: string; title: string }[]>([])
  const [en, setEn] = useState(query.get('locale') === 'en')
  const [scenario, setScenario] = useState<Scenario>('normal')
  const [open, setOpen] = useState(true)
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const { colorScheme: theme, setColorSchemePreference: setTheme } = useNomiColorScheme()
  const active = stack.at(-1)
  const page = active?.id ?? 'home'
  const t = (zh: string, english: string) => (en ? english : zh)
  const tabTo = (next: Tab, destination?: { page: string; title: string }) => {
    if (scroll.current) scroll.current.scrollTop = 0
    select(next)
    setStack(destination ? [{ id: destination.page, title: destination.title }] : [])
  }
  const go = (id: string, title: string) => setStack((prev) => [...prev, { id, title }])
  const back = () => setStack((prev) => prev.slice(0, -1))
  const Section = tabs[tab].component
  const description = active
    ? tabs[tab].label[Number(en)]
    : {
        general: t('外观、语言、画布交互与诊断偏好', 'Appearance, language, canvas gestures & diagnostics'),
        models:
          scenario === 'empty'
            ? t('APIMart 未连接 · 可用模型 0', 'APIMart disconnected · 0 available models')
            : scenario === 'loading'
              ? ''
              : t(
                  'APIMart 已连接 · 1 个旧连接 · 图片 1 · 视频 1 · 音频 0 · 文字 0',
                  'APIMart connected · 1 legacy · Image 1 · Video 1 · Audio 0 · Text 0',
                ),
        ai: t('默认模型、模型框与素材上传', 'Default models, picker visibility & asset uploads'),
        automation: t(
          '外部 AI 助手 MCP 接入与任务通知',
          'External AI assistants, MCP connections & task notifications',
        ),
        file: t('项目存储目录与读写状态', 'Project storage and folder access'),
        about: t('版本、更新与帮助', 'Version, updates & help'),
      }[tab]
  const groups: { label: string; tabs: Tab[] }[] =
    option === 'C'
      ? [
          { label: t('偏好设置', 'Preferences'), tabs: ['general', 'ai', 'file'] },
          { label: t('连接与权限', 'Connections & access'), tabs: ['models', 'automation'] },
          { label: t('应用', 'Application'), tabs: ['about'] },
        ]
      : [{ label: '', tabs: flatTabs }]
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [tab, page, scenario, option])
  useLayoutEffect(() => {
    if (page !== 'home') heading.current?.focus({ preventScroll: true })
  }, [page])
  return (
    <LabLocaleGate locale={en ? 'en' : 'zh-CN'}>
      <OptionsContext.Provider value={{ option, en, t, page, go, tabTo, back, scenario, theme, setTheme, setEn }}>
        <div
          data-options-stage
          lang={en ? 'en' : 'zh-CN'}
          className="flex w-[min(100vw,1100px)] min-w-0 flex-col items-center justify-center gap-3 bg-nomi-bg px-4 py-4 text-nomi-ink"
          style={{ minHeight: 'min(720px,100svh)' }}
        >
          <div className="flex w-full max-w-[800px] flex-wrap items-center justify-between gap-2">
            <NomiSegmented
              density="compact"
              fit="content"
              ariaLabel="A / B / C"
              value={option}
              onChange={(v) => setOption(v as Option)}
              options={['A', 'B', 'C'].map((value) => ({ value, label: value }))}
            />
            <NomiSegmented
              density="compact"
              fit="content"
              ariaLabel={t('演示数据', 'Fixture')}
              value={scenario}
              onChange={(v) => setScenario(v as Scenario)}
              options={Object.entries(scenarios).map(([value, labels]) => ({ value, label: t(...labels) }))}
            />
          </div>
          {open ? (
            <section
              data-options-dialog
              data-option={option}
              data-tab={tab}
              data-page={page}
              data-scenario={scenario}
              role="dialog"
              aria-label={t('设置', 'Settings')}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.defaultPrevented) {
                  if (active) back()
                  else setOpen(false)
                }
              }}
              className="flex h-[min(600px,calc(100svh-80px))] w-full max-w-[800px] overflow-hidden rounded-nomi-lg border border-nomi-line bg-nomi-paper shadow-nomi-lg"
            >
              <aside className="flex w-[188px] max-w-[28%] shrink-0 flex-col gap-4 overflow-y-auto border-r border-nomi-line bg-nomi-ink-05 p-3">
                <div className="px-2 py-1 text-body-sm font-semibold">{t('设置', 'Settings')}</div>
                <nav aria-label={t('设置页签', 'Settings tabs')} className="space-y-5">
                  {groups.map((group) => (
                    <div key={group.label} className="space-y-1">
                      {group.label && (
                        <div className="px-2 pb-1 text-caption font-medium text-nomi-ink-60">{group.label}</div>
                      )}
                      {group.tabs.map((id) => {
                        const Icon = tabs[id].icon
                        return (
                          <DesignButton
                            key={id}
                            size="xs"
                            variant={tab === id ? 'filled' : 'subtle'}
                            aria-current={tab === id ? 'page' : undefined}
                            data-tab-link={id}
                            onClick={() => tabTo(id)}
                            className="!h-auto min-h-9 w-full !justify-start !px-2 !py-2 text-left [&_.mantine-Button-inner]:justify-start [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
                          >
                            <span className="flex items-center gap-2 text-left text-body-sm leading-4">
                              <Icon {...ICON_TIERS.tool} className="shrink-0" />
                              {tabs[id].label[Number(en)]}
                            </span>
                          </DesignButton>
                        )
                      })}
                    </div>
                  ))}
                </nav>
              </aside>
              <main className="flex min-w-0 flex-1 flex-col">
                <header
                  data-option-header
                  className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-nomi-line px-4"
                >
                  <div className="min-w-0 self-start pt-2">
                    <h2 ref={heading} tabIndex={-1} className="m-0 text-body font-semibold leading-4">
                      {active?.title ?? tabs[tab].label[Number(en)]}
                    </h2>
                    {description && <p className="m-0 text-caption leading-4 text-nomi-ink-60">{description}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {active && (
                      <IconActionButton
                        size={28}
                        className="!size-7"
                        aria-label={t('返回', 'Back')}
                        onClick={back}
                        icon={<IconArrowLeft {...ICON_TIERS.tool} />}
                      />
                    )}
                    <IconActionButton
                      size={28}
                      className="!size-7"
                      aria-label={t('关闭设置', 'Close settings')}
                      onClick={() => setOpen(false)}
                      icon={<IconX {...ICON_TIERS.tool} />}
                    />
                  </div>
                </header>
                <div ref={scroll} data-options-scroll className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-4">
                  <Section key={tab + '-' + scenario} />
                </div>
              </main>
            </section>
          ) : (
            <DesignButton
              onClick={() => {
                setOpen(true)
                tabTo('file')
              }}
            >
              {t('打开设置', 'Open settings')}
            </DesignButton>
          )}
        </div>
      </OptionsContext.Provider>
    </LabLocaleGate>
  )
}
