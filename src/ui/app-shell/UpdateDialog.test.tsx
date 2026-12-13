import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { LocaleDigest, UpdateEvent } from '../../../electron/shared/updateReminder'
import { UpdateDialogCard } from './UpdateDialog'
import { UpdatedCardView } from './UpdatedCard'
import { UpdatePillView } from './UpdatePill'
import { deriveDialogView } from './updateDialogView'
import { closeUpdateDialog, openUpdateDialog, requestInstall, resetUpdateStoreForTests, startUpdateSync, useUpdateStore } from './updateStore'


// 这里守更新状态和决定语义；真实 Mantine 高度 / 裁切由实验室普查量。
vi.mock('../../design', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../design')>(),
  DesignModal: ({
    title,
    header,
    size,
    zIndex,
    innerScroll,
    actions,
    children,
  }: {
    title: React.ReactNode
    header?: (title: React.ReactNode, rowAlignment: 'items-center' | 'items-start') => React.ReactNode
    size?: number | string
    zIndex?: number
    innerScroll?: boolean
    actions: React.ReactNode
    children: React.ReactNode
  }) => (
    <section
      data-modal-size={size}
      data-modal-z-index={zIndex ?? 'default'}
      data-modal-inner-scroll={innerScroll ? 'true' : 'false'}
    >
      <header>{header ? header(<h2>{title}</h2>, 'items-center') : <h2>{title}</h2>}</header>
      {children}
      {actions}
    </section>
  ),
}))

const digest: LocaleDigest = { title: '标题', groups: [{ heading: '组', items: ['条目'] }], hiddenGroups: 0 }
const base = { dialogOpen: true, errorStage: null, canAutoInstall: true, macStepsShown: false } as const

describe('更新弹窗显示条件（后台状态从不主动弹窗）', () => {
  it('没被请求过：任何后台状态都不显示', () => {
    for (const phase of ['available', 'downloading', 'downloaded', 'error'] as const) {
      expect(deriveDialogView({ ...base, dialogOpen: false, phase, errorStage: phase === 'error' ? 'download' : null })).toBeNull()
    }
  })

  it('请求过：按阶段给对应那一屏；Mac 点过「去下载」才进三步屏', () => {
    expect(deriveDialogView({ ...base, phase: 'available' })).toBe('available')
    expect(deriveDialogView({ ...base, phase: 'downloading' })).toBe('downloading')
    expect(deriveDialogView({ ...base, phase: 'downloaded' })).toBe('ready')
    expect(deriveDialogView({ ...base, phase: 'error', errorStage: 'download' })).toBe('failed')
    expect(deriveDialogView({ ...base, phase: 'available', canAutoInstall: false })).toBe('available')
    expect(deriveDialogView({ ...base, phase: 'available', canAutoInstall: false, macStepsShown: true })).toBe('mac-steps')
  })

  it('检查开始 / 已是最新 / 空闲 / 手动检查失败：没有可看的详情，不显示', () => {
    for (const phase of ['idle', 'checking', 'up-to-date'] as const) expect(deriveDialogView({ ...base, phase })).toBeNull()
    expect(deriveDialogView({ ...base, phase: 'error', errorStage: 'check' })).toBeNull()
  })
})

describe('检查结束清掉过期弹窗（接真实的状态订阅）', () => {
  beforeEach(() => resetUpdateStoreForTests())

  it('弹窗开着时来了新的检查 / 已是最新事件：弹窗收掉，Mac 三步屏标记也清掉', () => {
    let emit: (event: UpdateEvent) => void = () => undefined
    startUpdateSync({
      snapshot: () => new Promise(() => undefined),
      onEvent: (callback) => { emit = callback; return () => undefined },
    })
    emit({ type: 'available', version: '0.24.0', notes: [], sizeBytes: null, releaseUrl: null })
    expect(useUpdateStore.getState().dialogOpen).toBe(false) // 后台事件不开窗
    openUpdateDialog()
    useUpdateStore.setState({ macStepsShown: true })
    expect(useUpdateStore.getState().dialogOpen).toBe(true)
    emit({ type: 'checking' })
    expect(useUpdateStore.getState()).toMatchObject({ dialogOpen: false, macStepsShown: false })
    openUpdateDialog()
    emit({ type: 'up-to-date' })
    expect(useUpdateStore.getState().dialogOpen).toBe(false)
    closeUpdateDialog()
  })
})

describe('有任务在跑时不显示「重启以更新」', () => {
  const render = (runningTasks: number): string => renderToStaticMarkup(
    <UpdateDialogCard view="ready" version="0.24.0" digest={digest} releaseUrl={null} canAutoInstall runningTasks={runningTasks} />,
  )

  it('有任务：只有说明和「知道了」，没有重启按钮', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = render(3)
    expect(html.replaceAll('<wbr/>', '')).toContain('还有 3 个任务在跑') // <wbr/> 是词边界断点（PhraseText），不是字符
    expect(html).toContain('知道了')
    expect(html).not.toContain(`${i18n.t('updateReminder.dialog.restart')}</button>`)
  })

  it('没有任务：给「稍后」和「重启以更新」', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = render(0)
    expect(html).toContain(i18n.t('updateReminder.dialog.restart'))
    expect(html).toContain('稍后')
    expect(html).not.toContain('知道了')
  })
})

describe('主进程拒绝立即安装（有任务在跑，数量未知）后，弹窗如实回到「有任务在跑」', () => {
  beforeEach(() => resetUpdateStoreForTests())

  it('requestInstall 收到 busy → installBlocked 置位；成功 / 其他失败不置位；关弹窗清掉', async () => {
    await requestInstall({ install: async () => ({ ok: false, reason: 'busy' }) })
    expect(useUpdateStore.getState().installBlocked).toBe(true)
    closeUpdateDialog()
    expect(useUpdateStore.getState().installBlocked).toBe(false)
    await requestInstall({ install: async () => ({ ok: true }) })
    await requestInstall({ install: async () => ({ ok: false }) })
    await requestInstall({ install: async () => { throw new Error('ipc down') } })
    expect(useUpdateStore.getState().installBlocked).toBe(false)
  })

  it.each([
    ['zh-CN', '还有任务在跑，现在重启会中断它们', '知道了', '重启以更新</button>'],
    ['en', 'Tasks are still running', 'Got it', 'Restart to update</button>'],
  ])('%s：已下载 + installBlocked → 只有说明和确认按钮，没有重启按钮', async (language, running, gotIt, restart) => {
    await i18n.changeLanguage(language)
    const html = renderToStaticMarkup(<UpdateDialogCard view="ready" version="0.24.0" digest={digest} releaseUrl={null} canAutoInstall runningTasks={0} installBlocked />)
    expect(html.replaceAll('<wbr/>', '')).toContain(running)
    expect(html).toContain(gotIt)
    expect(html).not.toContain(restart)
  })

  it('上次没装上（failed 屏）重试被拒：显示「有任务在跑」说明、不再显示失败正文和重试按钮', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = renderToStaticMarkup(<UpdateDialogCard view="failed" version="0.24.0" digest={digest} releaseUrl={null} canAutoInstall errorStage="install" errorReason="other" installBlocked />)
    expect(html.replaceAll('<wbr/>', '')).toContain('还有任务在跑')
    expect(html).not.toContain('安装程序没能启动')
    expect(html).not.toContain('重试</button>')
  })
})

describe('U1 弹窗版头、分组卡片与五态展示契约', () => {
  it('大版本 available：540px 默认层级 + NomiLogoMark + v{from} → v{to} 胶囊 + 分组卡片 + 隐藏组提示 + 信任条', async () => {
    await i18n.changeLanguage('zh-CN')
    const richDigest: LocaleDigest = {
      title: '一个账户几步接好模型',
      groups: [
        { heading: '接入模型与看清花费', items: ['一个账户接通模型', '发送键先看约价'] },
        { heading: '画布、样片与生成框', items: ['480p 样片看动作'] },
      ],
      hiddenGroups: 2,
    }
    const markup = renderToStaticMarkup(
      <UpdateDialogCard
        view="available"
        version="0.25.0"
        currentVersion="0.24.1"
        digest={richDigest}
        releaseUrl="https://example.com/v0.25.0"
        sizeLabel="272 MB"
        canAutoInstall
      />,
    )
    // <wbr/> 是词边界断点（PhraseText），不是字符：按可见文字断言时先去掉。
    const html = markup.replaceAll('<wbr/>', '')
    expect(html).toContain('data-modal-size="540"')
    expect(html).toContain('data-modal-z-index="default"')
    expect(html).toContain('data-modal-inner-scroll="true"')
    expect(html).toContain('overflow-y-auto')
    expect(html).toContain('nomi-logo-mark')
    expect(html).toContain('v0.24.1 → v0.25.0')
    expect(html).toContain('接入模型与看清花费')
    expect(html).toContain('画布、样片与生成框')
    expect(html).toContain('还有 2 组改动')
    expect(html).toContain('项目和素材都在你电脑上')
    expect(html).toContain('272 MB')
  })

  it('缺省或相同 currentVersion 时仅展示 v{to}，不拼 vX → vX', async () => {
    await i18n.changeLanguage('zh-CN')
    const noFrom = renderToStaticMarkup(<UpdateDialogCard view="available" version="0.25.0" digest={digest} releaseUrl={null} canAutoInstall />)
    const sameFrom = renderToStaticMarkup(<UpdateDialogCard view="available" version="0.25.0" currentVersion="0.25.0" digest={digest} releaseUrl={null} canAutoInstall />)
    for (const html of [noFrom, sameFrom]) {
      expect(html).toContain('>v0.25.0<')
      expect(html).not.toContain('→')
    }
  })

  it('热修小版（第三位非 0）与 downloading / failed / mac-steps 走紧凑版头，不渲染大版头 Logo', async () => {
    await i18n.changeLanguage('zh-CN')
    const hotfix = renderToStaticMarkup(<UpdateDialogCard view="available" version="0.23.1" currentVersion="0.23.0" digest={digest} releaseUrl={null} canAutoInstall />)
    const downloading = renderToStaticMarkup(
      <MantineProvider env="test">
        <UpdateDialogCard view="downloading" version="0.25.0" digest={digest} releaseUrl={null} canAutoInstall percent={42} />
      </MantineProvider>,
    )
    const failed = renderToStaticMarkup(<UpdateDialogCard view="failed" version="0.25.0" digest={digest} releaseUrl={null} canAutoInstall errorMessage="ECONNRESET" errorStage="download" errorReason="interrupted" />)
    const macSteps = renderToStaticMarkup(<UpdateDialogCard view="mac-steps" version="0.25.0" digest={digest} releaseUrl={null} canAutoInstall={false} />)
    for (const html of [hotfix, downloading, failed, macSteps]) expect(html).not.toContain('nomi-logo-mark')
    expect(hotfix).toContain('v0.23.0 → v0.23.1')
    expect(downloading).toContain('已下载 42%')
    expect(failed).toContain(i18n.t('generationCommon.error.technicalDetails'))
    expect(macSteps).toContain('data-update-mac-steps="true"')
  })

  it('ready 空闲态保留完整说明链接与本机数据承诺，有任务阻塞态用语义告警条', async () => {
    await i18n.changeLanguage('zh-CN')
    const idle = renderToStaticMarkup(
      <UpdateDialogCard view="ready" version="0.25.0" digest={digest} releaseUrl="https://example.com/v0.25.0" canAutoInstall runningTasks={0} />,
    )
    expect(idle).toContain(i18n.t('updateReminder.dialog.fullNotes'))
    expect(idle).toContain(i18n.t('updateReminder.dialog.localData'))
    expect(idle).toContain(i18n.t('updateReminder.dialog.restart'))
    const busy = renderToStaticMarkup(
      <UpdateDialogCard view="ready" version="0.25.0" digest={digest} releaseUrl="https://example.com/v0.25.0" canAutoInstall runningTasks={2} />,
    )
    expect(busy).toContain('bg-nomi-warning-soft')
    expect(busy).toContain('border-nomi-warning-edge')
  })

  it('UpdatedCardView 用轻底胶囊渲染要点，UpdatePillView 保留角标与收起态锚点', async () => {
    await i18n.changeLanguage('zh-CN')
    const card = renderToStaticMarkup(
      <UpdatedCardView fromVersion="0.24.1" toVersion="0.25.0" headline="一句标题" items={['要点一', '要点二']} releaseUrl="https://example.com/v0.25.0" />,
    )
    expect(card).toContain('从 0.24.1 更新到 0.25.0')
    expect(card).toContain('bg-nomi-ink-05')
    expect(card.replaceAll('<wbr/>', '')).toContain('要点一')
    expect(card).toContain(i18n.t('updateReminder.dialog.fullNotes'))
    expect(card).not.toContain('data-updated-telemetry-fixes')
    expect(card).toContain(i18n.t('updateReminder.updated.telemetrySettingsHint'))

    const cardWithFixes = renderToStaticMarkup(
      <UpdatedCardView
        toVersion="0.25.0"
        headline="一句标题"
        items={['要点一']}
        telemetryFixes={['Agent 传错参数后反复重试 → 现在连错 3 次就停下']}
        releaseUrl="https://example.com/v0.25.0"
      />,
    )
    expect(cardWithFixes).toContain('data-updated-telemetry-fixes')
    expect(cardWithFixes).toContain(i18n.t('updateReminder.updated.telemetryFixesTitle'))
    expect(cardWithFixes.replaceAll('<wbr/>', '')).toContain('Agent 传错参数后反复重试 → 现在连错 3 次就停下')
    expect(cardWithFixes).toContain(i18n.t('updateReminder.updated.telemetrySettingsHint'))

    await i18n.changeLanguage('en')
    const enCardWithFixes = renderToStaticMarkup(
      <UpdatedCardView
        toVersion="0.25.0"
        headline="Headline"
        items={['Item 1']}
        telemetryFixes={['Cost hint truncated in English → Now shown in full']}
        releaseUrl="https://example.com/v0.25.0"
      />,
    )
    expect(enCardWithFixes).toContain(i18n.t('updateReminder.updated.telemetryFixesTitle'))
    expect(enCardWithFixes).toContain('Cost hint truncated in English → Now shown in full')
    expect(enCardWithFixes).toContain(i18n.t('updateReminder.updated.telemetrySettingsHint').replaceAll('&', '&amp;'))

    await i18n.changeLanguage('zh-CN')
    const pill = renderToStaticMarkup(<UpdatePillView phase="available" version="0.25.0" host="appbar" />)
    expect(pill).toContain('data-update-badge="available"')
    expect(pill).toContain('新版本 0.25')
  })
})
