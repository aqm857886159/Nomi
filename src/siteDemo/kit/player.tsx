// 演示播放器：所有演示共用。顶栏（说明 + 当前一拍的字幕 + 暂停 / 继续 / 重播）、演示光标、访客动手前的遮罩、
// 「要桌面端才能做」的按钮说明框、与外层页面的消息。每个演示只交一份脚本（DemoScript），不碰这里。
import React, { type JSX } from 'react'
import { IconMovie, IconPlayerPause, IconPlayerPlayFilled, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { TranslationKey } from '../../i18n/translationKey'
import i18n from '../../i18n'
import { logRendererError } from '../../desktop/rendererLog'
import { ConfirmDialogHost, WorkbenchButton, confirmDialog } from '../../design'
import { NOMI_OVERLAY_Z_INDEX } from '../../design/overlayLayers'
import { DEMO_SHIELD_ATTR, handOver, hitAt, pauseTrack, playTrack, pressAt, resumeTrack, useDemoTrack, type DemoBeat } from './demoTrack'
import { GenerationViewSwitcher } from '../../workbench/generation/list/GenerationViewSwitcher'
import { resetStage, seedDemoProject, stageReady, wait } from './stage'
import { DemoStage } from './DemoStage'

/** 卖点演示：讲「为什么用 Nomi」，短、开头抓人、结尾落在价值上；功能演示：讲「这个功能怎么用」。 */
export type DemoKind = 'selling' | 'feature'
/**
 * 一条演示 = 一份脚本。文案全在 i18n 词典 `siteDemo.*` 下，脚本里只放整键（类型挡住拼错的键）：
 * 说明、结束语、各拍字幕；其余是拍子本身——点哪里、停多久、点完怎么核对。
 */
export type DemoScript = {
  id: string
  kind: DemoKind
  labelKey: TranslationKey
  outroKey: TranslationKey
  beats: (t: TFunction) => DemoBeat[]
}

/**
 * 要桌面端（主进程、模型、密钥、本机文件）才能做的按钮：演示里点了不能悄悄没反应。在捕获阶段先接住，弹应用自己的
 * 确认框说清楚，并给出下载入口（外层页面收到消息后走它自己的下载按钮）。按界面名字认，名字来自同一份词典。
 * 清单由走查（scratch sweep：逐个点舞台上每个按钮，记下没反应的）得出；新增「没反应」的按钮先进这里。
 */
type DesktopOnlyWhy = 'spend' | 'local' | 'elsewhere'
const DESKTOP_ONLY: Array<{ by: 'aria' | 'text'; key: string; why: DesktopOnlyWhy } | { by: 'selector'; selector: string; why: DesktopOnlyWhy }> = [
  { by: 'aria', key: 'generationCommon.composer.generateAsset', why: 'spend' },
  { by: 'aria', key: 'generationCommon.composer.regenerate', why: 'spend' },
  { by: 'text', key: 'generationList.generateAll', why: 'spend' },
  { by: 'aria', key: 'generationList.generateAll', why: 'spend' },
  { by: 'aria', key: 'generationCommon.translator.aria', why: 'local' },
  { by: 'text', key: 'generationCommon.optimizer.optimizePrompt', why: 'local' },
  { by: 'aria', key: 'generationCommon.imageToolbar.removeBackground', why: 'local' },
  { by: 'aria', key: 'generationCommon.clipNode.export', why: 'local' },
  { by: 'aria', key: 'canvas.importFileAction', why: 'local' },
  { by: 'text', key: 'canvas.importFileAction', why: 'local' },
  { by: 'text', key: 'canvas.importFile', why: 'local' },
  // 列表「新建」菜单里的导入：文字后面跟着说明（图 · 视频 · 音频），按它自己的意图标记认。
  { by: 'selector', selector: '[data-add-intent="import-file"]', why: 'local' },
  // 列表分组「更多操作 → 打开方案」：去分镜方案页，演示里只有生成页这一面。
  { by: 'text', key: 'generationList.openPlan', why: 'elsewhere' },
]
function desktopOnlyAction(target: EventTarget | null): { why: DesktopOnlyWhy } | null {
  const button = target instanceof Element ? target.closest('button,[role=menuitem]') : null
  if (!button) return null
  const aria = button.getAttribute('aria-label')
  const text = button.textContent?.trim()
  return DESKTOP_ONLY.find((item) => (item.by === 'selector' ? button.matches(item.selector) : i18n.t(item.key) === (item.by === 'aria' ? aria : text))) ?? null
}

function Cursor(): JSX.Element | null {
  const cursor = useDemoTrack((state) => state.cursor)
  if (!cursor.visible) return null
  return (
    <div aria-hidden style={{ position: 'fixed', left: cursor.x, top: cursor.y, pointerEvents: 'none', zIndex: NOMI_OVERLAY_Z_INDEX.feedback }}>
      <div style={{ position: 'absolute', left: -22, top: -22, width: 44, height: 44, borderRadius: 999, background: 'rgba(37,99,235,.16)', border: '2px solid rgba(37,99,235,.5)', transform: `scale(${cursor.pressing ? 0.7 : 1})`, transition: 'transform 120ms' }} />
      <svg width="30" height="30" viewBox="0 0 24 24" style={{ position: 'absolute', left: -4, top: -3, filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' }}>
        <path d="M5 3l14 8-6.5 1.5L9 19z" fill="#111" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

/** 访客动手之前盖在舞台上的透明层：滚轮和竖向滑动照常滚外层页面，第一下点击穿过去落到底下真正的控件上，同时交出控制权。 */
function Shield({ outro }: { outro: string }): JSX.Element | null {
  const status = useDemoTrack((state) => state.status)
  if (status === 'handed-over') return null
  const passThrough = (event: React.MouseEvent): void => {
    const point = { x: event.clientX, y: event.clientY }
    handOver(outro)
    const hit = hitAt(point)
    if (hit) pressAt(hit, point)
  }
  return <div {...{ [DEMO_SHIELD_ATTR]: '' }} onClick={passThrough} className="absolute inset-0 z-[90] cursor-pointer touch-pan-y" />
}

/**
 * filmLabel：嵌在首页宣传片位时，页面把「看完整宣传片」那句文案传进来（文案只有页面那一份）。演示挂好后宣传片位
 * 正中的播放键会让开，这颗按钮就是宽屏上看整片的入口：点了告诉页面打开它自己的播放器。
 */
export function DemoPlayer({ script, autoplay, filmLabel }: { script: DemoScript; autoplay: boolean; filmLabel?: string }): JSX.Element {
  const { t } = useTranslation()
  const outro = t(script.outroKey)
  const beats = React.useMemo(() => script.beats(t), [script, t])
  const start = React.useCallback(async () => { await resetStage(); await playTrack(beats, outro) }, [beats, outro])
  const [ready, setReady] = React.useState(false)
  const [settled, setSettled] = React.useState(false)
  const { status, caption, played } = useDemoTrack()

  React.useEffect(() => {
    void seedDemoProject().then(() => setReady(true), (error) => logRendererError('site-demo.seed-failed', error))
  }, [])

  React.useEffect(() => {
    if (!ready) return undefined
    let cancelled = false
    void (async () => {
      for (let tries = 0; tries < 100 && !stageReady(); tries += 1) await wait(100)
      if (!stageReady()) throw new Error('demo: stage never became ready')
      await wait(400)
      await resetStage()
      if (cancelled) return
      setSettled(true)
      // 直接打开演示页（不在官网 iframe 里）时焦点停在页面本身，画布会把第一下 Tab 当「打开加节点菜单」：
      // 让演示自己的播放键先接住焦点，Tab 从这里走。嵌在官网里不动焦点——那会把焦点从外层页面抢进来。
      if (window.parent === window) document.querySelector<HTMLElement>('[data-demo-control]')?.focus({ preventScroll: true })
      window.parent?.postMessage({ type: 'nomi-demo', event: 'ready', demo: script.id }, '*')
      if (autoplay) void playTrack(beats, outro)
    })()
    // 外层页面：滚出视口就暂停，回来再继续（只续「滚出去」造成的暂停，不替访客续他自己按的暂停）。
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin || event.data?.type !== 'nomi-demo') return
      if (event.data.cmd === 'pause') pauseTrack('offscreen')
      if (event.data.cmd === 'resume') resumeTrack('offscreen')
    }
    window.addEventListener('message', onMessage)
    return () => {
      cancelled = true
      window.removeEventListener('message', onMessage)
    }
  }, [ready, beats, outro, t, autoplay, script.id])

  // 接手与「只在桌面版做」都挂在演示根元素上（React 捕获阶段），不挂 window：
  // 只有焦点或指针在演示里才算数，外层页面按空格 / PageDown 翻页不会打断演示；
  // 菜单、弹层是 portal，但 React 事件沿组件树冒泡，照样经过这里。真事件才算（轨迹派发的合成事件 isTrusted=false）。
  const isVisitor = (event: React.SyntheticEvent): boolean => event.nativeEvent.isTrusted && !(event.target instanceof Element && event.target.closest('[data-demo-control], [data-demo-shield]'))
  const takeOverByKey = (event: React.KeyboardEvent): void => {
    // Tab 只是在控件之间走，不算接手：键盘访客要先走到「暂停演示」，路上不能把演示交掉。
    if (event.key === 'Tab' || !isVisitor(event)) return
    handOver(outro)
  }
  const takeOverByPointer = (event: React.PointerEvent): void => {
    // 遮罩外面的真点击（顶栏里应用自己的「画布 ↔ 列表」切换等）同样算接手：轨迹不能在访客改过的画面上接着跑。
    if (isVisitor(event)) handOver(outro)
  }
  const guardDesktopOnly = (event: React.MouseEvent): void => {
    const why = desktopOnlyAction(event.target)?.why
    if (!why) return
    event.preventDefault()
    event.stopPropagation()
    const message = { spend: t('siteDemo.player.desktopOnlySpend'), local: t('siteDemo.player.desktopOnlyLocal'), elsewhere: t('siteDemo.player.desktopOnlyElsewhere') }[why]
    void confirmDialog({ title: t('siteDemo.player.desktopOnlyTitle'), message, confirmLabel: t('siteDemo.player.download'), cancelLabel: t('siteDemo.player.keepExploring'), tone: 'info' })
      .then((download) => { if (download) window.parent?.postMessage({ type: 'nomi-demo', event: 'download' }, '*') })
  }

  const action = status === 'playing'
    ? { label: t('siteDemo.player.pause'), icon: <IconPlayerPause aria-hidden />, run: () => pauseTrack('visitor') }
    : status === 'paused'
      ? { label: t('siteDemo.player.resume'), icon: <IconPlayerPlayFilled aria-hidden />, run: () => resumeTrack('visitor') }
      : { label: played ? t('siteDemo.player.replay') : t('siteDemo.player.start'), icon: played ? <IconRefresh aria-hidden /> : <IconPlayerPlayFilled aria-hidden />, run: () => void start() }

  return (
    <div className="flex h-full w-full flex-col bg-workbench-surface" data-demo={script.id} data-demo-kind={script.kind} onKeyDownCapture={takeOverByKey} onPointerDownCapture={takeOverByPointer} onClickCapture={guardDesktopOnly}>
      {/* 演示自己的顶栏排在最前：从外层页面 Tab 进来，先是「画布 ↔ 列表」切换，下一下就是「暂停演示」（WCAG 2.2.2）。 */}
      <div data-demo-chrome data-board="site-demo.bar" className="flex h-12 shrink-0 items-center gap-4 border-b border-workbench-border-soft px-4">
        {/* 应用顶栏里「画布 ↔ 列表」的那个切换（生产组件），在应用里也紧挨着生成页标题。 */}
        {ready ? <GenerationViewSwitcher /> : null}
        <span className="min-w-0 shrink truncate text-caption text-nomi-ink-60">{t(script.labelKey)}</span>
        <span role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-center text-title font-medium text-nomi-ink">{caption ?? ''}</span>
        <WorkbenchButton data-demo-control size="sm" onClick={action.run}>{action.icon}{action.label}</WorkbenchButton>
        {filmLabel ? <WorkbenchButton data-demo-control size="sm" onClick={() => window.parent?.postMessage({ type: 'nomi-demo', event: 'film' }, '*')}><IconMovie aria-hidden />{filmLabel}</WorkbenchButton> : null}
      </div>
      <div className="relative min-h-0 flex-1 transition-opacity duration-nomi-spatial" style={{ opacity: settled ? 1 : 0 }}>
        {ready ? <DemoStage /> : null}
        {settled ? <Shield outro={outro} /> : null}
      </div>
      <ConfirmDialogHost />
      <Cursor />
    </div>
  )
}
