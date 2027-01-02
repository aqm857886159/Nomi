import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { LocaleDigest, UpdateEvent } from '../../../electron/shared/updateReminder'
import { UpdateDialogCard } from './UpdateDialog'
import { releaseShowcaseSchema, showcaseFromVersionNotes } from '../../../electron/shared/releaseShowcase'
import sample from '../../../docs/release-notes/v0.25.1.showcase.json'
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
const legacy = (version: string, copy = digest) => showcaseFromVersionNotes({ version, zh: copy, en: copy, platforms: null })
const base = { errorStage: null, canAutoInstall: true, macStepsShown: false } as const

describe('更新弹窗显示条件（后台状态从不主动弹窗）', () => {
  it('按阶段给对应那一屏；Mac 点过「去下载」才进三步屏', () => {
    expect(deriveDialogView({ ...base, phase: 'available' })).toBe('available')
    expect(deriveDialogView({ ...base, phase: 'downloading' })).toBe('downloading')
    expect(deriveDialogView({ ...base, phase: 'downloaded' })).toBe('ready')
    expect(deriveDialogView({ ...base, phase: 'error', errorStage: 'download' })).toBe('failed')
    expect(deriveDialogView({ ...base, phase: 'error', errorStage: 'open-download', canAutoInstall: false })).toBe('failed')
    expect(deriveDialogView({ ...base, phase: 'available', canAutoInstall: false })).toBe('available')
    expect(deriveDialogView({ ...base, phase: 'available', canAutoInstall: false, macStepsShown: true })).toBe('mac-steps')
  })

  it('检查开始 / 已是最新 / 空闲 / 手动检查失败：没有可看的详情，不显示', () => {
    for (const phase of ['idle', 'checking', 'up-to-date'] as const) expect(deriveDialogView({ ...base, phase })).toBeNull()
    expect(deriveDialogView({ ...base, phase: 'error', errorStage: 'check' })).toBeNull()
  })
})

describe('检查结束清掉过期弹窗（接真实的状态订阅）', () => {
  let emit: (event: UpdateEvent) => void
  beforeEach(() => {
    resetUpdateStoreForTests()
    startUpdateSync({
      snapshot: () => new Promise(() => undefined),
      onEvent: (callback) => { emit = callback; return () => undefined },
    })
    emit({ type: 'available', version: '0.24.0', notes: [], sizeBytes: null, releaseUrl: null })
  })

  it('后台事件可以改变详情，但不会打开更新弹窗', () => {
    expect(useUpdateStore.getState().dialogOpen).toBe(false)
    emit({ type: 'progress', percent: 50 })
    expect(useUpdateStore.getState().dialogOpen).toBe(false)
    emit({ type: 'downloaded', version: '0.24.0' })
    expect(useUpdateStore.getState().dialogOpen).toBe(false)
    emit({ type: 'error', message: 'failed', stage: 'install', reason: 'other' })
    expect(useUpdateStore.getState().dialogOpen).toBe(false)
  })

  it('弹窗开着时来了新的检查 / 已是最新事件：弹窗收掉，Mac 三步屏标记也清掉', () => {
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

describe('任务保护与版本重启动作', () => {
  const render = (runningTasks: number): string => renderToStaticMarkup(
    <UpdateDialogCard view="ready" showcase={legacy('0.24.0')} releaseUrl={null} canAutoInstall runningTasks={runningTasks} />,
  )

  it('有任务：只有说明和「知道了」，没有重启按钮', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = render(3)
    expect(html).toContain('还有 3 个任务在跑')
    expect(html).toContain('知道了')
    expect(html).not.toContain('立即重启体验')
    expect(html).not.toMatch(/大约 \d+ 秒/)
  })

  it('没有任务：给「稍后」和对应版本重启按钮', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = render(0)
    expect(html).toContain('立即重启体验 v0.24.0')
    expect(html).toContain('稍后')
    expect(html).not.toContain('知道了')
    expect(html).toMatch(/Nomi 会关掉大约 \d+ 秒，装好自己打开/)
  })

  it('没装上、点重试也会关掉 Nomi：同样先说大约多久', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = renderToStaticMarkup(<UpdateDialogCard view="failed" showcase={legacy('0.24.0')} releaseUrl={null} canAutoInstall errorStage="install" errorReason="other" />)
    expect(html).toMatch(/没有装完。点重试再装一次，Nomi 会关掉大约 \d+ 秒。/)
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
    ['zh-CN', '还有任务在跑，现在重启会中断它们', '知道了', '立即重启体验'],
    ['en', 'Tasks are still running', 'Got it', 'Restart to try'],
  ])('%s：已下载 + installBlocked → 只有说明和确认按钮，没有重启按钮', async (language, running, gotIt, restart) => {
    await i18n.changeLanguage(language)
    const html = renderToStaticMarkup(<UpdateDialogCard view="ready" showcase={legacy('0.24.0')} releaseUrl={null} canAutoInstall runningTasks={0} installBlocked />)
    expect(html).toContain(running)
    expect(html).toContain(gotIt)
    expect(html).not.toContain(restart)
  })

  it('上次没装上（failed 屏）重试被拒：显示「有任务在跑」说明、不再显示失败正文和重试按钮', async () => {
    await i18n.changeLanguage('zh-CN')
    const html = renderToStaticMarkup(<UpdateDialogCard view="failed" showcase={legacy('0.24.0')} releaseUrl={null} canAutoInstall errorStage="install" errorReason="other" installBlocked />)
    expect(html).toContain('还有任务在跑')
    expect(html).not.toContain('没有装完')
    expect(html).not.toContain('重试</button>')
  })
})

describe('U1 弹窗版头、分组卡片与五态展示契约', () => {
  it('大版本 available：760px 默认层级 + NomiLogoMark + v{from} → v{to} 胶囊 + 分组卡片 + 隐藏组提示 + 信任条', async () => {
    await i18n.changeLanguage('zh-CN')
    const richDigest: LocaleDigest = {
      title: '一个账户几步接好模型',
      groups: [
        { heading: '接入模型与看清花费', items: ['一个账户接通模型', '发送键先看约价'] },
        { heading: '画布、样片与生成框', items: ['480p 样片看动作'] },
      ],
      hiddenGroups: 2,
    }
    const html = renderToStaticMarkup(
      <UpdateDialogCard
        view="available"
        showcase={legacy('0.25.0', richDigest)}
        currentVersion="0.24.1"
        releaseUrl="https://example.com/v0.25.0"
        sizeLabel="272 MB"
        canAutoInstall
      />,
    )
    expect(html).toContain('data-modal-size="760"')
    expect(html).toContain('data-modal-z-index="default"')
    expect(html).toContain('data-modal-inner-scroll="true"')
    expect(html).toContain('overflow-y-auto')
    expect(html).toContain('nomi-logo-mark')
    expect(html).toContain('v0.24.1 → v0.25.0')
    expect(html).toContain('接入模型与看清花费')
    expect(html).toContain('画布、样片与生成框')
    expect(html).toContain('还有 2 组改动')
    expect(html).toContain(i18n.t('updateReminder.dialog.localData'))
    expect(html).toContain('272 MB')
  })

  it('缺省或相同 currentVersion 时仅展示 v{to}，不拼 vX → vX', async () => {
    await i18n.changeLanguage('zh-CN')
    const noFrom = renderToStaticMarkup(<UpdateDialogCard view="available" showcase={legacy('0.25.0')} releaseUrl={null} canAutoInstall />)
    const sameFrom = renderToStaticMarkup(<UpdateDialogCard view="available" showcase={legacy('0.25.0')} currentVersion="0.25.0" releaseUrl={null} canAutoInstall />)
    for (const html of [noFrom, sameFrom]) {
      expect(html).toContain('>v0.25.0<')
      expect(html).not.toContain('→')
    }
  })

  it('补丁和下载进度保留内容，失败和 Mac 三步走紧凑版头', async () => {
    await i18n.changeLanguage('zh-CN')
    const hotfix = renderToStaticMarkup(<UpdateDialogCard view="available" showcase={legacy('0.23.1')} currentVersion="0.23.0" releaseUrl={null} canAutoInstall />)
    const downloading = renderToStaticMarkup(
      <MantineProvider env="test">
        <UpdateDialogCard view="downloading" showcase={legacy('0.25.0')} releaseUrl={null} canAutoInstall percent={42} />
      </MantineProvider>,
    )
    const failed = renderToStaticMarkup(<UpdateDialogCard view="failed" showcase={legacy('0.25.0')} releaseUrl={null} canAutoInstall errorMessage="ECONNRESET" errorStage="download" errorReason="interrupted" />)
    const macSteps = renderToStaticMarkup(<UpdateDialogCard view="mac-steps" showcase={legacy('0.25.0')} releaseUrl={null} canAutoInstall={false} />)
    for (const html of [failed, macSteps]) expect(html).not.toContain('nomi-logo-mark')
    expect(hotfix).toContain('v0.23.0 → v0.23.1')
    expect(downloading).toContain('已下载 42%')
    expect(failed).toContain(i18n.t('generationCommon.error.technicalDetails'))
    expect(macSteps).toContain('data-update-mac-steps="true"')
  })

  it('ready 空闲态保留完整说明链接与本机数据承诺，有任务阻塞态用语义告警条', async () => {
    await i18n.changeLanguage('zh-CN')
    const idle = renderToStaticMarkup(
      <UpdateDialogCard view="ready" showcase={legacy('0.25.0')} releaseUrl="https://example.com/v0.25.0" canAutoInstall runningTasks={0} />,
    )
    expect(idle).toContain(i18n.t('updateReminder.dialog.fullNotes'))
    expect(idle).toContain(i18n.t('updateReminder.dialog.localData'))
    expect(idle).toContain('立即重启体验 v0.25.0')
    expect(idle).not.toContain('<img')
    expect(idle).toContain(digest.title)
    const busy = renderToStaticMarkup(
      <UpdateDialogCard view="ready" showcase={legacy('0.25.0')} releaseUrl="https://example.com/v0.25.0" canAutoInstall runningTasks={2} />,
    )
    expect(busy).toContain('bg-nomi-warning-soft')
    expect(busy).toContain('border-nomi-warning-edge')
  })

  it('清单展示完整收益和体积，安装前不承诺未安装的动作', async () => {
    await i18n.changeLanguage('en')
    const showcase = releaseShowcaseSchema.parse(sample)
    const html = renderToStaticMarkup(
      <MantineProvider env="test">
        <UpdateDialogCard view="available" showcase={showcase} releaseUrl={null} sizeLabel="272 MB" canAutoInstall />
      </MantineProvider>,
    )
    expect(html).toContain(showcase.hero.en.headline)
    expect(html).toContain(showcase.highlights[1].en.headline)
    expect(html).toContain('Update now · 272 MB')
    expect(html).toContain(i18n.t('updateReminder.dialog.later'))
    expect(html).not.toContain('data-showcase-action')
    expect(html).not.toContain(showcase.hero.zh.headline)
  })

  it('在下载时保留主图与信任条，重启时只展示静态封面并执行任务保护', async () => {
    await i18n.changeLanguage('zh-CN')
    const showcase = releaseShowcaseSchema.parse({ ...sample, hero: { ...sample.hero, media: {
      kind: 'video', src: 'v0.25.1/demo.mp4', poster: 'v0.25.1/demo.webp', aspectRatio: '16/9', alt: sample.hero.media.alt,
    } } })
    const props = { showcase, releaseUrl: null, canAutoInstall: true, localMedia: true }
    const download = renderToStaticMarkup(<MantineProvider env="test"><UpdateDialogCard {...props} view="downloading" percent={36} /></MantineProvider>)
    expect(download).toContain('data-showcase-media="hero"')
    expect(download).toContain('data-update-progress="36"')
    expect(download).toContain(i18n.t('updateReminder.dialog.localData'))
    expect(download).not.toContain('data-showcase-action')
    const idle = renderToStaticMarkup(<UpdateDialogCard {...props} view="ready" />)
    expect(idle).toContain('data-showcase-media="teaser"')
    expect(idle).toContain('src="./docs/release-notes/v0.25.1/demo.webp"')
    expect(idle).toContain('aspect-[21/9]')
    expect(idle.split(showcase.hero.zh.headline)).toHaveLength(2)
    expect(idle).toContain('立即重启体验 v0.25.1')
    expect(idle).not.toContain('<video')
    for (const guard of [{ runningTasks: 1 }, { installBlocked: true }]) {
      const busy = renderToStaticMarkup(<UpdateDialogCard {...props} {...guard} view="ready" />)
      expect(busy).toContain('data-update-running')
      expect(busy).toContain(i18n.t('runtime.design.gotIt'))
      expect(busy).not.toContain('立即重启体验')
    }
  })

  it('install retry also respects live tasks', async () => {
    const html = renderToStaticMarkup(<UpdateDialogCard view="failed" showcase={legacy('0.25.0')} releaseUrl={null} canAutoInstall errorStage="install" runningTasks={2} />)
    expect(html).toContain('data-update-running="2"')
    expect(html).not.toContain(i18n.t('common.retry'))
  })

  it('胶囊保留角标、标题预览与收起态锚点', async () => {
    await i18n.changeLanguage('zh-CN')
    const pill = renderToStaticMarkup(<UpdatePillView phase="available" version="0.25.0" host="appbar" headline="一句标题" />)
    expect(pill).toContain('data-update-badge="available"')
    expect(pill).toContain('aria-label="新版本 0.25 · 一句标题"')
    expect(pill).toContain('title="新版本 0.25 · 一句标题"')
    expect(renderToStaticMarkup(<UpdatePillView phase="downloading" version="0.25.0" host="appbar" percent={56} compact />)).toContain('56%')
    expect(renderToStaticMarkup(<UpdatePillView phase="error" failedStage="install" version="0.25.0" host="appbar" />)).toContain('>上次没装上 · 点一下重试<')
  })
})
