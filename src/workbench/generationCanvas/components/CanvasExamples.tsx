import { useLayoutEffect, useMemo, useRef, type JSX, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design/actions'
import { NOMI_DURATION_MS, NOMI_EASE_VARS, usePrefersReducedMotion } from '../../../design/motion'
import { cn } from '../../../utils/cn'
import { IconUpload } from '../../../vendor/tablerIcons'
import { StarterCards } from '../../common/StarterCards'
import { useGenerationPageLayerActive } from '../../generation/pageLayerContext'
import { userFailureText } from '../../observability/userText'
import foam from '../../ai/v4/assets/first-ad.webp'
import movie from '../../ai/v4/assets/first-ad.mp4'
import timer from '../../creation/assets/timer.jpg'
import egg from '../../creation/assets/egg.jpg'
import reading from '../assets/timer-reading.jpg'
import call from '../assets/call.jpg'
import count from '../assets/count.jpg'
import wait from '../assets/wait.jpg'
import person from '../assets/person.jpg'
import cutout from '../assets/person-cutout.png'
import stage from '../assets/director-stage.jpg'
import { CANVAS_EXAMPLES } from './canvasExamplesModel'
import { isProjectImportCancellation, withProjectAction } from '../../project/projectCanvasReadSurface'
import { applyCanvasExample, canvasStillEmpty } from './applyCanvasExample'
import { prepareCanvasExample, type CanvasExampleImportProgress } from './canvasExampleAssets'
import type { CanvasExample } from './canvasExamplesModel'
import { reportCanvasFeedback } from './canvasFeedback'

const frame = 'relative block min-w-0 overflow-hidden rounded-nomi bg-nomi-paper shadow-nomi-lg [@container_(max-width:480px)]:rounded-field'
const badge = 'absolute left-1 top-1 grid size-[18px] place-items-center rounded-nomi-sm bg-black/70 text-micro text-nomi-media-ink [@container_(max-width:480px)]:hidden'
const picture = (src: string, extra?: string) => <img src={src} alt="" draggable={false} className={cn('block size-full object-cover', extra)} />

const joinShots = [timer, egg, foam, person]

// StarterCards 负责第一次挂载与悬停重播。单次挂载最多演一次，切走、删除或更改动态偏好时同步取消。
function scenes(still: boolean) {
  function play(frames: Keyframe[], duration: number, delay = 500, easing: string = NOMI_EASE_VARS['--nomi-ease-out']): RefCallback<HTMLSpanElement> | undefined {
    if (still) return undefined
    return element => {
      const animation = element?.animate?.(frames, { duration, delay, easing, fill: 'backwards' })
      return () => animation?.cancel()
    }
  }
  const sweep = play([{ left: '6%' }, { left: '94%' }], joinShots.length * NOMI_DURATION_MS.spatial, 0, 'linear')
  const appear = (delay: number) => play([{ opacity: 0, transform: 'translateX(-10px) scale(.96)' }, { opacity: 1, transform: 'none' }], 450, delay)
  return {
    move: (
      <span className="flex size-full items-center justify-center">
        <span className={cn(frame, 'aspect-[3/4] h-[82%]')}>{picture(foam)}</span>
        <span className="h-px w-[15%] shrink-0 bg-nomi-ink-40" />
        <span ref={appear(600)} className={cn(frame, 'aspect-[3/4] h-[82%]')}>
          {still ? picture(foam) : <video src={movie} poster={foam} muted playsInline autoPlay className="block size-full object-cover" />}
          <b className={badge}>▶</b>
        </span>
      </span>
    ),
    same: (
      <span className="flex size-full items-center px-[7%]">
        <span className={cn(frame, 'h-[76%] w-[36%]')}>{picture(person, 'object-[50%_20%]')}</span>
        <svg viewBox="0 0 60 120" fill="none" preserveAspectRatio="none" className="h-[78%] min-w-0 flex-1 stroke-current text-nomi-ink-40">
          <path d="M0 60C34 60 26 20 60 20M0 60H60M0 60C34 60 26 100 60 100" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="grid h-[88%] w-[34%] grid-rows-3 gap-1">
          {[egg, wait, count].map((src, i) => (
            <span key={src} ref={appear(500 + i * 250)} className={cn(frame, 'min-h-0')}>{picture(src, 'object-[50%_30%]')}</span>
          ))}
        </span>
      </span>
    ),
    fix: (
      <>
        {picture(person, 'object-[50%_24%]')}
        <span ref={play([{ clipPath: 'inset(0 0 0 100%)' }, { clipPath: 'inset(0 0 0 50%)' }], 1400)}
          className="absolute inset-0 bg-[repeating-conic-gradient(var(--nomi-ink-10)_0_25%,var(--nomi-paper)_0_50%)] [background-size:16px_16px] [clip-path:inset(0_0_0_50%)]">
          {picture(cutout, 'object-[50%_24%]')}
        </span>
        <span ref={play([{ left: '100%' }, { left: '50%' }], 1400)} className="absolute inset-y-0 left-1/2 w-0.5 bg-nomi-media-ink shadow-nomi-lg" />
      </>
    ),
    stage3d: (
      <>
        {picture(stage)}
        <span ref={play([{ inset: '4% 26% 4% 12%' }, { inset: '12% 35% 6% 31%' }], 1600)}
          className="absolute inset-[12%_35%_6%_31%] border-2 border-nomi-media-ink shadow-[0_0_0_400px_oklch(from_var(--nomi-scrim)_l_c_h_/_0.34)]" />
      </>
    ),
    cuts: (
      <span ref={play([{ gap: '0px' }, { gap: '5px' }], 700, 700)} className="flex size-full items-center gap-[5px] px-[5%]">
        {[timer, egg, reading, call, count].map((src, i) => (
          <span key={src} className={cn(frame, 'h-[64%] flex-1')}>{picture(src)}<b className={badge}>{i + 1}</b></span>
        ))}
      </span>
    ),
    join: (
      <>
        <span className="absolute inset-x-[6%] top-[20%] grid h-[36%] grid-cols-[1.5fr_1fr_1.3fr_1.7fr] gap-[3px]">
          {joinShots.map(src => <span key={src} className={frame}>{picture(src)}</span>)}
        </span>
        <span className="absolute inset-x-[6%] top-[62%] flex h-1/5 items-center gap-0.5 overflow-hidden rounded-nomi-sm bg-nomi-paper px-1 shadow-nomi-lg">
          {Array.from({ length: 46 }, (_, i) => (
            <span key={i} className={cn('min-w-0 flex-1 rounded-pill bg-nomi-accent opacity-60', ['h-1/4', 'h-3/4', 'h-1/2', 'h-5/6', 'h-1/3', 'h-2/3', 'h-1/2'][i % 7])} />
          ))}
        </span>
        <span ref={sweep} className="absolute inset-y-[12%] left-[58%] w-0.5 rounded-pill bg-nomi-ink before:absolute before:-left-1 before:size-2.5 before:rounded-field before:bg-nomi-ink" />
      </>
    ),
  }
}

type Props = {
  getInsertionPosition: () => { x: number; y: number }
  onFitAfterPlacement?: () => void
  onImport: () => void
}

export function CanvasExamples({ getInsertionPosition, onFitAfterPlacement, onImport }: Props): JSX.Element {
  const { t } = useTranslation()
  const reduced = usePrefersReducedMotion()
  const canvasActive = useGenerationPageLayerActive()
  const still = reduced || !canvasActive
  const scene = useMemo(() => scenes(still), [still])
  const active = useRef(false)
  const pending = useRef(false)
  const imported = useRef<CanvasExampleImportProgress>({ owner: null, assets: new Map() })
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const choose = (id: CanvasExample) => {
    const ready = () => active.current && canvasStillEmpty()
    if (pending.current || !ready()) return
    const failed = (projectId: string, error?: unknown) => reportCanvasFeedback(
      userFailureText('generationCommon.canvas.examples.unavailable', error, null), 'error',
      { projectId, identity: 'canvas-example', reason: 'sample-import' },
    )
    void withProjectAction(async project => {
      pending.current = true
      try {
        const example = await prepareCanvasExample(id, project, ready, t, imported.current)
        project.assertCurrent()
        if (!example || !ready()) return
        if (id === 'move' || id === 'same' || id === 'sample') onFitAfterPlacement?.()
        applyCanvasExample(example, getInsertionPosition())
        imported.current.assets.clear()
      } catch (error) {
        if (ready() && !project.signal.aborted && !isProjectImportCancellation(error)) failed(project.binding.projectId, error)
      } finally {
        pending.current = false
      }
    }, async () => failed(''))
  }
  return (
    <div className="size-full" data-canvas-examples>
      <div className="flex h-[calc(100%-68px)] items-center justify-center [@container_(max-width:820px)]:h-[calc(100%-120px)]">
        <StarterCards variant="canvas" title={t('generationCommon.canvas.examples.title')} examples={CANVAS_EXAMPLES.map(id => ({
          id, title: t(`generationCommon.canvas.examples.${id}.title`), detail: t(`generationCommon.canvas.examples.${id}.detail`),
          scene: scene[id], onChoose: () => choose(id),
        }))}>
          <span className="flex gap-2.5">
            <WorkbenchButton data-example="sample" className="pointer-events-auto h-10 rounded-pill px-5 text-body [@container_(max-width:480px)]:hidden" onClick={() => choose('sample')}>
              {t('generationCommon.canvas.examples.sample')}
            </WorkbenchButton>
            <WorkbenchButton data-example="import" variant="primary" className="pointer-events-auto h-10 rounded-pill px-5 text-body" onClick={onImport}>
              <IconUpload />{t('generationCommon.canvas.examples.import')}
            </WorkbenchButton>
          </span>
        </StarterCards>
      </div>
    </div>
  )
}
