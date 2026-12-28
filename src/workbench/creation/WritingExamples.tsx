import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design/actions'
import { usePrefersReducedMotion } from '../../design/motion'
import { cn } from '../../utils/cn'
import { StarterCards, StarterStage } from '../common/StarterCards'
import { WRITING_EXAMPLES, type WritingExample } from './writingExamplesModel'
import film from '../ai/v4/assets/first-ad.mp4'
import foam from '../ai/v4/assets/first-ad.webp'
import timer from './assets/timer.jpg'
import egg from './assets/egg.jpg'

const reveal = 'motion-safe:animate-nomi-panel-pop [animation-duration:var(--nomi-duration-spatial)] [animation-fill-mode:backwards]'
const steps = [
  [timer, '[animation-delay:400ms]'],
  [egg, '[animation-delay:800ms]'],
  [foam, '[animation-delay:1200ms]'],
] as const

function ShotStrip(): JSX.Element {
  return (
    <span className="flex h-full items-center gap-[3%] px-[6.5%]">
      {steps.map(([src, delay], index) => (
        <span key={src} className={cn('relative aspect-[73/212] min-w-0 flex-1 overflow-hidden rounded-nomi shadow-nomi-lg [@container_(max-width:480px)]:rounded-field', reveal, delay)}>
          <img className="h-full w-full object-cover" src={src} draggable={false} alt="" />
          <b className="absolute left-2 top-2 min-w-[22px] rounded-nomi-sm bg-black/70 text-center text-caption font-semibold leading-[22px] text-nomi-media-ink [@container_(max-width:480px)]:hidden">{index + 1}</b>
        </span>
      ))}
    </span>
  )
}

function RewritePreview(): JSX.Element {
  const { t } = useTranslation()
  return (
    <span className="absolute inset-x-[6.5%] inset-y-[9.5%] flex flex-col overflow-hidden rounded-nomi bg-nomi-paper p-4 text-body font-normal leading-[23px] shadow-nomi-lg [@container_(max-width:700px)]:p-3 [@container_(max-width:700px)]:text-body-sm [@container_(max-width:700px)]:leading-5 [@container_(max-width:480px)]:inset-2">
      <del className="text-nomi-ink-40 decoration-nomi-ink-30 [@container_(max-width:700px)]:line-clamp-3 [@container_(max-width:480px)]:hidden">
        {t('creationAi.editor.examples.longLine')}
      </del>
      <ins className={cn('mt-2 -mx-4 border-l-[3px] border-nomi-accent px-4 font-semibold text-nomi-ink no-underline [@container_(max-width:700px)]:-mx-3 [@container_(max-width:700px)]:px-3 [@container_(max-width:480px)]:hidden', reveal, '[animation-delay:1200ms]')}>
        {t('creationAi.editor.examples.shortLine')}
      </ins>
      <span className="hidden h-1.5 rounded-pill bg-nomi-ink-20 [@container_(max-width:480px)]:block" />
      <span className={cn('mt-2 hidden h-1.5 w-3/5 rounded-pill bg-nomi-ink [@container_(max-width:480px)]:block', reveal, '[animation-delay:1200ms]')} />
      <span className="mt-auto flex justify-between gap-1 pt-1 text-body-sm font-medium leading-[26px] [@container_(max-width:480px)]:hidden">
        <span className="rounded-nomi-sm bg-nomi-ink px-2 text-nomi-paper">{t('creationAi.rewrite.preset.shorter')}</span>
        <span className="rounded-nomi-sm bg-nomi-accent px-2 text-nomi-media-ink">{t('creationAi.rewrite.accept')}</span>
      </span>
    </span>
  )
}

export function WritingExamples({ onChoose }: { onChoose: (id: WritingExample) => void }): JSX.Element {
  const { t } = useTranslation()
  const reduced = usePrefersReducedMotion()
  const scene = {
    split: <ShotStrip />,
    make: reduced
      ? <img className="h-full w-full object-cover" src={foam} alt="" draggable={false} />
      : <video className="h-full w-full object-cover" src={film} poster={foam} muted playsInline autoPlay loop />,
    edit: <RewritePreview />,
  }
  return (
    <StarterStage surface="creation" data-board="u3.creation.empty-starter">
      <div className="w-full cursor-default pb-10 pt-[98px] [@container_(min-width:481px)_and_(max-width:700px)]:pt-[84px] [@container_(max-width:480px)]:pt-20 [@container_(max-width:480px)]:pb-6">
        <StarterCards title={t('creationAi.editor.examples.title')} examples={WRITING_EXAMPLES.map(id => ({
          id, title: t(`creationAi.editor.examples.${id}.title`), detail: t(`creationAi.editor.examples.${id}.detail`),
          scene: scene[id], onChoose: () => onChoose(id),
        }))}>
          <WorkbenchButton variant="primary" data-example="sample" className="pointer-events-auto h-10 rounded-pill px-5 text-body" onClick={() => onChoose('sample')}>
            {t('creationAi.editor.examples.sample')}
          </WorkbenchButton>
        </StarterCards>
      </div>
    </StarterStage>
  )
}
