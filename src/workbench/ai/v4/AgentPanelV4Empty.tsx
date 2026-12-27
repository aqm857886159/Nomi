// Agent 面板 v4 · 对话还空着的那一格（样子：用户 2026-12-27 定的「照着一条，拍你的」，和有片子时开新对话那一页）。
//
// 说什么由 `agentPanelV4EmptyState.ts` 定，这里只管长相和点了以后去哪：
//   · 点哪儿都只是把一句话填进输入框，最该换的那个词已经选上，打字就换掉——**不替他发送**。
//   · 纸人不在这儿画，它站在输入框上（AgentPanelV4Panel 的 panelGreeting），一屏只有一个。
//   · 画布还空着时主区正在教第一步，这边不抢着说第二遍，只留纸人。
//   · 没连模型：画面照旧，「改成我的」换成「连接 APIMart」。
// 首次「帮 Nomi 变好」询问卡（V4ConsentCard）答完就不再出现，放在最下面。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronRight, IconPlayerPause, IconPlayerPlayFilled } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { usePrefersReducedMotion } from '../../../design/motion'
import { mediaControl } from '../../../ui/app-shell/useUpdateLocale'
import { cn } from '../../../utils/cn'
import { storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { selectStableCanvasNodes } from '../../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { ResidentSurface } from '../resident/residentShellDisplay'
import { V4ConsentCard } from './AgentPanelV4Consent'
import { filmLineParts, FIRST_FILMS, NEXT_STEPS, nextSteps, projectGlance, type ProjectGlance, type ShotCell } from './agentPanelV4EmptyState'

/** 填进输入框的一句话；`select` = 顺手选上哪个词。 */
type OnStarter = (prompt: string, select?: string) => void

type EmptyProps = {
  surface: ResidentSurface
  onStarter: OnStarter
  /** 没连模型时顶掉「改成我的」和三条可选的那一块（连接 / 启用）。 */
  connect?: React.ReactNode
  /** 面板多宽多高：窄的字小一号，矮的画面先让。 */
  width: number
  height: number
}

export function V4EmptyState({ surface, onStarter, connect, width, height }: EmptyProps): JSX.Element {
  const canvasTeaches = useGenerationCanvasStore((state) => state.nodes.length === 0) && surface === 'generation'
  const glance = useProjectGlance()
  const tight = width < 330 || height < 640
  return (
    <div className="my-auto flex w-full flex-col gap-4 text-nomi-ink" data-v4-block="empty" data-v4-empty-surface={surface}>
      {canvasTeaches ? connect
        : nextSteps(glance.shots).length > 0
          ? <NewTalk glance={glance} narrow={width < 340} short={height < 640} connect={connect} onStarter={onStarter} />
          : <FirstTime tight={tight} short={height < 640} connect={connect} onStarter={onStarter} />}
      <V4ConsentCard />
    </div>
  )
}

function useProjectGlance(): ProjectGlance {
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const timeline = useWorkbenchStore((state) => state.timeline)
  return React.useMemo(
    // 连线只用来认「这张首帧是哪一镜的」，出图出视频都会换节点，跟着节点一起重读就够。
    () => projectGlance({ nodes, edges: useGenerationCanvasStore.getState().edges }, storyboardLabelSource(designs), activeStoryboardId, timeline),
    [nodes, designs, activeStoryboardId, timeline],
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
      <h2 className={cn('m-0 text-balance break-keep font-semibold leading-tight', tight ? 'text-h2' : 'text-h1')}>{t('agentPanelV4.firstFilmTitle')}</h2>
      <div className={cn('grid items-center text-left', short ? 'mt-2 grid-cols-[96px_minmax(0,1fr)] gap-4' : tight ? 'mt-4 grid-cols-[42%_minmax(0,1fr)] gap-3.5' : 'mt-5 grid-cols-[44%_minmax(0,1fr)] gap-[18px]')}>
        <FilmFrame key={film.id} film={film.film} still={film.still} />
        <div>
          <p className={cn('m-0 text-pretty font-medium leading-relaxed', tight ? 'text-title' : 'text-h2')}>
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
            <button
              key={option.id}
              type="button"
              aria-pressed={index === picked}
              onClick={() => setPicked(index)}
              className={cn('flex items-center rounded-nomi whitespace-nowrap text-body-sm text-nomi-ink-60 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
                tight ? 'gap-1.5 p-1 pr-2' : 'gap-2 p-1 pr-3', index === picked && 'bg-nomi-ink-05 font-semibold text-nomi-ink')}
              data-v4-first-film-pick={option.id}
            >
              <img src={option.still} alt="" className={cn('rounded-nomi-sm object-cover', tight ? 'size-7' : 'size-9')} />
              {t(option.name)}
            </button>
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

/** 新开一段对话，项目里已经有镜头：拍到哪了，接着做哪一步。 */
function NewTalk({ glance, narrow, short, connect, onStarter }: Pick<EmptyProps, 'onStarter' | 'connect'> & { glance: ProjectGlance; narrow: boolean; short: boolean }): JSX.Element {
  const { t } = useTranslation()
  const { shots, clips, seconds, storyboard } = glance
  const done = shots.filter((shot) => shot.done).length
  const missing = shots.filter((shot) => !shot.done)
  const count = (step: keyof typeof NEXT_STEPS): number => (step === 'finish' ? missing.length : done)
  const ask = (step: keyof typeof NEXT_STEPS): string => {
    // 差得不多就一镜一镜点名；多了、或者有认不出号的，只说几镜。
    const named = step === 'finish' && missing.length <= 6 && missing.every((shot) => shot.number)
    const sentence = step === 'finish' && !named
      ? t(NEXT_STEPS.finish.say, { count: missing.length })
      : t(NEXT_STEPS[step].ask, { count: count(step), numbers: missing.map((shot) => shot.number).join(t('agentPanelV4.listSeparator')) })
    return storyboard ? t('agentPanelV4.nextInStoryboard', { storyboard, sentence }) : sentence
  }
  const room = narrow ? 6 : 9
  const shown = shots.length > room ? shots.slice(0, room - 1) : shots
  return (
    <div className="text-left" data-v4-new-talk="">
      <div className="grid gap-[5px]" style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(shots.length, 6), room)}, minmax(0, 1fr))` }} aria-hidden="true">
        {shown.map((shot, index) => <ShotTile key={shot.number ?? `unnumbered-${index}`} shot={shot} />)}
        {shots.length > room ? <span className="grid aspect-[9/16] place-items-center rounded-nomi-sm bg-nomi-ink-05 text-caption font-semibold tabular-nums text-nomi-ink-60">+{shots.length - shown.length}</span> : null}
      </div>
      {storyboard ? <p className="m-0 mt-3 truncate text-body-sm text-nomi-ink-60">{storyboard}</p> : null}
      <h2 className={cn('m-0 text-balance break-keep font-semibold leading-tight', storyboard ? 'mt-0.5' : short ? 'mt-2.5' : 'mt-4', narrow ? 'text-title' : 'text-h2')}>
        {t(missing.length === 0 ? 'agentPanelV4.talkAllDone' : done === 0 ? 'agentPanelV4.talkNoneDone' : 'agentPanelV4.talkSomeDone', { count: done || shots.length, left: missing.length })}
      </h2>
      <p className="m-0 mt-1 text-body-sm text-nomi-ink-60">{clips ? t('agentPanelV4.talkTimeline', { count: clips, seconds }) : t('agentPanelV4.talkTimelineEmpty')}</p>
      {connect ? <div className="mt-3">{connect}</div> : (
        <div className={cn('border-0 border-t border-solid border-nomi-line-soft', short ? 'mt-2' : 'mt-3.5')}>
          {nextSteps(shots).map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => onStarter(ask(step))}
              className={cn('flex w-full items-center gap-2 border-0 border-b border-solid border-nomi-line-soft bg-transparent p-0 text-left text-body font-medium text-nomi-ink hover:text-nomi-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink', short ? 'h-9' : 'h-[42px]')}
              data-v4-starter={step}
            >
              <span className="min-w-0 flex-1 truncate">{t(NEXT_STEPS[step].say, { count: count(step) })}</span>
              <IconChevronRight size={16} stroke={1.6} className="shrink-0 text-nomi-ink-40" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** 一镜一格：拍好的放画面；只有首帧图的淡一层；什么都没有的虚线框里写镜号。 */
function ShotTile({ shot }: { shot: ShotCell }): JSX.Element {
  if (shot.image) return <img src={shot.image} alt="" className={cn('aspect-[9/16] w-full rounded-nomi-sm object-cover', !shot.done && 'opacity-50')} />
  return (
    <span className={cn('grid aspect-[9/16] place-items-center rounded-nomi-sm text-micro tabular-nums text-nomi-ink-60', shot.done ? 'bg-nomi-ink-05' : 'border border-dashed border-nomi-ink-30')}>
      {shot.number}
    </span>
  )
}
