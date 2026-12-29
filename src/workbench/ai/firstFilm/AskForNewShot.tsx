import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design'
import { openApimartConnect } from '../../../ui/onboarding/apimartConnectRoute'
import { useFirstFilmProgress } from '../../onboarding/firstFilmProgress'
import { editableWords } from '../../onboarding/firstFilmWords'
import { useWorkbenchStore } from '../../workbenchStore'
import type { HeldAgentSentence } from '../projectAgentDraftRecovery'
import { asksForShot } from './shotAwaitingModel'
import { FirstShotOffer } from './FirstShotOffer'

const WORDS_HINT = { blank: 'firstFilm.newShot.wordsBlank', ending: 'firstFilm.newShot.wordsEnding', any: 'firstFilm.newShot.wordsAny' } as const

/** 他要的这一段大约多少，去哪连。 */
function FirstShotCost(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="rounded-nomi border border-nomi-line p-4" data-first-shot-cost>
      <FirstShotOffer asked size="card" />
      <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-caption text-nomi-ink-60">{t('firstFilm.newShot.prepaid')}</span>
        <span className="flex grow items-center justify-end">
          <WorkbenchButton variant="primary" onClick={() => openApimartConnect()} data-first-shot-connect>
            {t('firstFilm.newShot.connect')}
          </WorkbenchButton>
        </span>
      </div>
    </div>
  )
}

/** 随包片子那段对话的末尾：他还没说话，递一句「让 Nomi 替你拍」；说了、还没连模型，先指他自己就能改的，再说多少钱。 */
export function AskForNewShot({ held, onAsk, onWantShot }: {
  held: readonly HeldAgentSentence[]
  onAsk: () => void
  onWantShot: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const words = useWorkbenchStore((state) => editableWords(state.timeline))
  const wantsShot = useWorkbenchStore((state) => asksForShot(held, state.timeline))
  // 片子存成视频以后，下一步才是拍新的：这颗按钮这时才变黑。
  const exported = useFirstFilmProgress((state) => state.exported)
  const last = held.at(-1)
  if (!last) {
    return (
      <div className="flex items-center gap-3 rounded-nomi border border-nomi-line p-3.5" data-first-film-ask>
        <p className="m-0 min-w-0 flex-1 whitespace-pre-line text-body text-nomi-ink">{t('firstFilm.newShot.offer')}</p>
        <WorkbenchButton variant={exported ? 'primary' : 'default'} className="rounded-full" onClick={onAsk} data-first-film-ask-open>{t('firstFilm.newShot.say')}</WorkbenchButton>
      </div>
    )
  }
  // 片子里一句字都没有时，没有「你自己就能改」可指。
  const pointsAtWords = words !== null && last.awaitingModel !== 'new-shot'
  return (
    <div className="flex flex-col gap-3.5 text-body-sm text-nomi-ink">
      {pointsAtWords ? (
        <div className="flex flex-col items-start gap-2" data-first-film-words={words}>
          <p className="m-0">{t(WORDS_HINT[words])}</p>
          {wantsShot ? null : <WorkbenchButton className="rounded-full" onClick={onWantShot} data-first-film-want-shot>{t('firstFilm.newShot.wantShot')}</WorkbenchButton>}
        </div>
      ) : null}
      {wantsShot ? (
        <>
          <div className="flex flex-col gap-1" data-first-film-held>
            <p className="m-0">{t('firstFilm.newShot.kept')}</p>
            {held.some((sentence) => sentence.attachments.some((item) => item.kind === 'image')) ? <p className="m-0">{t('firstFilm.newShot.smallPrint')}</p> : null}
          </div>
          <FirstShotCost />
        </>
      ) : null}
    </div>
  )
}
