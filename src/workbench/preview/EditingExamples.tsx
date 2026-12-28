import { useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type JSX, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design/actions'
import { NOMI_EASE_VARS, usePrefersReducedMotion } from '../../design/motion'
import { cn } from '../../utils/cn'
import { IconUpload } from '../../vendor/tablerIcons'
import { StarterCards, StarterStage } from '../common/StarterCards'
import { isProjectImportCancellation, withProjectAction } from '../project/projectCanvasReadSurface'
import foam from '../ai/v4/assets/first-ad.webp'
import egg from '../creation/assets/egg.jpg'
import timer from '../creation/assets/timer.jpg'
import { applyEditingExample, importUserFilesToEditingTimeline, timelineStillEmpty } from './applyEditingExample'
import { EDITING_EXAMPLES, type EditingExample } from './editingExamplesModel'

const frame = 'relative block min-w-0 overflow-hidden rounded-nomi-sm bg-nomi-paper shadow-nomi-lg'
const picture = (src: string, extra?: string) => <img src={src} alt="" draggable={false} className={cn('block size-full object-cover', extra)} />

function scenes(reduced: boolean, captionSample: string, applyAllLabel: string) {
  function play(frames: Keyframe[], duration: number, delay = 450): RefCallback<HTMLSpanElement> | undefined {
    if (reduced) return undefined
    return (element) => {
      const animation = element?.animate?.(frames, { duration, delay, easing: NOMI_EASE_VARS['--nomi-ease-out'], fill: 'backwards' })
      return () => animation?.cancel()
    }
  }
  return {
    cut: (
      <>
        <span className="absolute inset-x-[6%] top-[18%] grid h-[40%] grid-cols-[1.2fr_1fr_1.4fr] gap-1">
          {[timer, egg, foam].map((src, index) => (
            <span
              key={src}
              ref={play([{ opacity: 0, transform: 'translateX(-8px) scale(.96)' }, { opacity: 1, transform: 'none' }], 420, 260 + index * 200)}
              className={frame}
            >
              {picture(src)}
            </span>
          ))}
        </span>
        <span className="absolute inset-x-[6%] top-[64%] flex h-[18%] items-center gap-0.5 overflow-hidden rounded-nomi-sm bg-nomi-paper px-1.5 shadow-nomi-lg">
          {Array.from({ length: 34 }, (_, index) => (
            <span
              key={index}
              className={cn(
                'min-w-0 flex-1 rounded-pill bg-nomi-accent opacity-60',
                ['h-1/4', 'h-3/4', 'h-1/2', 'h-5/6', 'h-1/3', 'h-2/3', 'h-1/2'][index % 7],
              )}
            />
          ))}
        </span>
        <span
          ref={play([{ left: '8%' }, { left: '88%' }], 3200, 0)}
          className="absolute inset-y-[12%] left-[44%] w-0.5 rounded-pill bg-nomi-ink before:absolute before:-left-1 before:size-2.5 before:rounded-field before:bg-nomi-ink"
        />
      </>
    ),
    captions: (
      <>
        {picture(foam)}
        <span className="absolute inset-x-[8%] bottom-[12%] flex flex-col items-center gap-1.5">
          <span
            ref={play([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 450, 400)}
            className="max-w-full truncate rounded-nomi-sm bg-black/75 px-2.5 py-1 text-caption font-semibold text-nomi-media-ink shadow-nomi-lg"
          >
            {captionSample}
          </span>
          <span className="flex gap-1 [@container_(max-width:480px)]:hidden">
            <span className="rounded-pill bg-nomi-paper/90 px-2 py-0.5 text-micro font-medium text-nomi-ink shadow-sm">{applyAllLabel}</span>
          </span>
        </span>
      </>
    ),
    aspects: (
      <span className="flex size-full items-center justify-center gap-[8%] px-[8%]">
        <span className={cn(frame, 'aspect-[9/16] h-[80%]')}>
          {picture(foam)}
          <b className="absolute bottom-1 left-1 rounded-field bg-black/70 px-1 text-micro font-semibold leading-4 text-nomi-media-ink [@container_(max-width:480px)]:hidden">9:16</b>
        </span>
        <span
          ref={play([{ opacity: 0, transform: 'translateX(-8px) scale(.96)' }, { opacity: 1, transform: 'none' }], 480, 500)}
          className={cn(frame, 'aspect-[16/9] w-[54%]')}
        >
          {picture(timer)}
          <b className="absolute bottom-1 left-1 rounded-field bg-black/70 px-1 text-micro font-semibold leading-4 text-nomi-media-ink [@container_(max-width:480px)]:hidden">16:9</b>
        </span>
      </span>
    ),
  }
}

export function EditingExamples(): JSX.Element {
  const { t } = useTranslation()
  const reduced = usePrefersReducedMotion()
  const captionSample = t('timelinePreview.examples.captions.firstLine')
  const applyAllLabel = t('timelinePreview.textStyle.all')
  const scene = useMemo(() => scenes(reduced, captionSample, applyAllLabel), [reduced, captionSample, applyAllLabel])
  const [notice, setNotice] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const pending = useRef(false)

  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const choose = (id: EditingExample) => {
    const ready = () => active.current && timelineStillEmpty()
    if (pending.current || !ready()) return
    setNotice('')
    void withProjectAction(async (project) => {
      pending.current = true
      try {
        const applied = await applyEditingExample(id, project, ready, t)
        if (!applied && active.current && !project.signal.aborted) setNotice(t('timelinePreview.examples.unavailable'))
      } catch (error) {
        if (active.current && !project.signal.aborted && !isProjectImportCancellation(error)) {
          setNotice(t('timelinePreview.examples.unavailable'))
        }
      } finally {
        pending.current = false
      }
    }, async () => {
      if (active.current) setNotice(t('timelinePreview.examples.unavailable'))
    })
  }

  const handleImportChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (selected.length === 0) return
    setNotice('')
    void importUserFilesToEditingTimeline(selected)
      .then((added) => {
        if (added === 0 && active.current) setNotice(t('timelinePreview.examples.unavailable'))
      })
      .catch(() => {
        if (active.current) setNotice(t('timelinePreview.examples.unavailable'))
      })
  }

  return (
    <StarterStage surface="preview" className="z-[5]" data-editing-examples="true">
      <div className="pointer-events-auto flex size-full items-center justify-center overflow-y-auto bg-nomi-paper py-6">
        <StarterCards
          variant="editing"
          title={t('timelinePreview.examples.title')}
          examples={EDITING_EXAMPLES.map((id) => ({
            id,
            title: t(`timelinePreview.examples.${id}.title`),
            detail: t(`timelinePreview.examples.${id}.detail`),
            scene: scene[id],
            onChoose: () => choose(id),
          }))}
        >
          <span className="flex items-center gap-2.5">
            <WorkbenchButton
              data-example="sample"
              className="pointer-events-auto h-10 rounded-pill px-5 text-body [@container_(max-width:480px)]:hidden"
              onClick={() => choose('sample')}
            >
              {t('timelinePreview.examples.sample')}
            </WorkbenchButton>
            <WorkbenchButton
              data-example="import"
              variant="primary"
              className="pointer-events-auto h-10 rounded-pill px-5 text-body"
              onClick={() => fileInputRef.current?.click()}
            >
              <IconUpload />
              {t('timelinePreview.examples.import')}
            </WorkbenchButton>
          </span>
          {notice ? <p role="status" className="m-0 text-caption text-nomi-danger">{notice}</p> : null}
        </StarterCards>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*"
          className="hidden"
          onChange={handleImportChange}
        />
      </div>
    </StarterStage>
  )
}
