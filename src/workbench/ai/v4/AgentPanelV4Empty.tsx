// Agent 面板 v4 · 对话还空着的那一格（样子：用户 2026-12-27 定的「照着一条，拍你的」）。项目里已经有镜头时这里什么都不放，
// 下一步只由输入框上那张卡说（AgentPanelV4NextStep）。
//
// 说什么由 `agentPanelV4EmptyState.ts` 定，这里只管长相和点了以后去哪：
//   · 点哪儿都只是把一句话填进输入框，最该换的那个词已经选上，打字就换掉——**不替他发送**。
//   · 纸人不在这儿画，它站在输入框上（AgentPanelV4Panel 的 panelGreeting），一屏只有一个。
//   · 画布还空着时主区正在教第一步，这边不抢着说第二遍，只留纸人。
//   · 没连模型：画面照旧，「改成你的」换成「连接模型」。
// 首次「帮 Nomi 变好」询问卡（V4ConsentCard）答完就不再出现，放在最下面。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPause, IconPlayerPlayFilled } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { usePrefersReducedMotion } from '../../../design/motion'
import { mediaControl } from '../../../ui/app-shell/useUpdateLocale'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { ResidentSurface } from '../resident/residentShellDisplay'
import { V4ConsentCard } from './AgentPanelV4Consent'
import { filmLineParts, FIRST_FILMS } from './agentPanelV4EmptyState'
import { useProjectStep } from './useProjectStep'

/** 填进输入框的一句话；`select` = 顺手选上哪个词。 */
type OnStarter = (prompt: string, select?: string) => void

type EmptyProps = {
  surface: ResidentSurface
  onStarter: OnStarter
  /** 没连模型时顶掉「改成你的」和三条可选的那一块（连接 / 启用）。 */
  connect?: React.ReactNode
  /** 面板多宽多高：窄的字小一号，矮的画面先让。 */
  width: number
  height: number
  /** 输入框上方有下一步卡：告知卡要露全才显示。 */
  wholeConsent?: boolean
}

export function V4EmptyState({ surface, onStarter, connect, width, height, wholeConsent }: EmptyProps): JSX.Element {
  const canvasTeaches = useGenerationCanvasStore((state) => state.nodes.length === 0) && surface === 'generation'
  const { glance } = useProjectStep({ images: 0, script: false })
  const tight = width < 330 || height < 640
  return (
    <div className="my-auto flex w-full flex-col gap-4 text-nomi-ink" data-v4-block="empty" data-v4-empty-surface={surface}>
      {canvasTeaches || glance.shots.length > 0 ? connect
        : <FirstTime tight={tight} short={height < 640} connect={connect} onStarter={onStarter} />}
      <V4ConsentCard wholeOnly={wholeConsent} />
    </div>
  )
}

/** 第一次：左边一条真片子在动，右边是拍它要说的那句话。 */
function FirstTime({ tight, short, connect, onStarter }: Pick<EmptyProps, 'onStarter' | 'connect'> & { tight: boolean; short: boolean }): JSX.Element {
  const { t } = useTranslation()
  const [picked, setPicked] = React.useState(0)
  const film = FIRST_FILMS[picked]
  const parts = filmLineParts(t(film.line))
  const use = (word?: string): void => onStarter(parts.map((part) => part.text).join(''), word ?? parts.find((part) => part.swap)?.text)
  return (
    <div className="text-center" data-v4-first-film={film.id}>
      <h2 className={cn('m-0 break-keep font-semibold leading-tight', tight ? 'text-h2' : 'text-h1')}>{t('agentPanelV4.firstFilmTitle')}</h2>
      <div className={cn('grid items-center text-left', short ? 'mt-2 grid-cols-[96px_minmax(0,1fr)] gap-4' : tight ? 'mt-4 grid-cols-[42%_minmax(0,1fr)] gap-3.5' : 'mt-5 grid-cols-[44%_minmax(0,1fr)] gap-[18px]')}>
        <FilmFrame key={film.id} film={film.film} still={film.still} />
        <div>
          <p className={cn('m-0 font-medium leading-relaxed', tight ? 'text-title' : 'text-h2')}>
            {parts.map((part) => (part.swap
              ? <u key={part.text} className="cursor-text font-semibold decoration-nomi-accent decoration-2 underline-offset-4" onClick={() => use(part.text)}>{part.text}</u>
              : <React.Fragment key={part.text}>{part.text}</React.Fragment>))}
          </p>
          {connect ? null : (
            <WorkbenchButton variant="primary" className={cn('mt-4 rounded-full', tight ? 'mt-3 px-3' : 'h-9 px-[18px] text-body')} onClick={() => use()} data-v4-starter={film.id}>
              {t('agentPanelV4.firstFilmUse')}
            </WorkbenchButton>
          )}
        </div>
      </div>
      {connect ? <div className="mx-auto mt-[18px] max-w-[320px]">{connect}</div> : (
        <div className={cn('flex justify-center', tight ? 'mt-3 gap-0.5' : 'mt-[18px] gap-2')} role="group" aria-label={t('agentPanelV4.firstFilmTitle')}>
          {FIRST_FILMS.map((option, index) => (
            <WorkbenchButton
              key={option.id}
              variant="text"
              aria-pressed={index === picked}
              onClick={() => setPicked(index)}
              className={cn('rounded-nomi font-normal', tight ? 'gap-1.5 p-1 pr-2' : 'gap-2 p-1 pr-3', index === picked && 'bg-nomi-ink-05 font-semibold text-nomi-ink')}
              data-v4-first-film-pick={option.id}
            >
              <img src={option.still} alt="" className={cn('rounded-nomi-sm object-cover', tight ? 'size-7' : 'size-9')} />
              {t(option.name)}
            </WorkbenchButton>
          ))}
        </div>
      )}
    </div>
  )
}

/** 放两遍就停在最后一帧，鼠标移上来再放；系统里关了动态的只给静帧，点一下才放。 */
function FilmFrame({ film, still }: { film: string; still: string }): JSX.Element {
  const { t } = useTranslation()
  const reduced = usePrefersReducedMotion()
  const video = React.useRef<HTMLVideoElement>(null)
  const again = React.useRef(1)
  const [playing, setPlaying] = React.useState(false)
  const play = (): void => { again.current = 1; void video.current?.play().catch(() => undefined) }
  return (
    <div className="relative aspect-[9/16] overflow-hidden rounded-nomi-lg bg-nomi-ink-10 shadow-nomi-md" onPointerEnter={() => { if (!reduced && !playing) play() }}>
      <video
        ref={video} src={film} poster={still} muted playsInline autoPlay={!reduced} preload={reduced ? 'none' : 'auto'} aria-hidden="true"
        className="absolute inset-0 size-full object-cover"
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { if (again.current > 0) { again.current -= 1; void video.current?.play().catch(() => undefined) } }}
      />
      <WorkbenchIconButton
        size="sm"
        label={t(playing ? 'agentPanelV4.firstFilmPause' : 'agentPanelV4.firstFilmPlay')}
        icon={playing ? <IconPlayerPause /> : <IconPlayerPlayFilled />}
        className={cn(mediaControl, 'absolute bottom-2 right-2')}
        onClick={() => (playing ? video.current?.pause() : play())}
      />
    </div>
  )
}
