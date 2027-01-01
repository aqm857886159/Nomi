import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { CanvasConnectShot } from '../../../ui/onboarding/apimartCanvasConnectShot'
import { FIRST_SHOT_SECONDS, useFirstShotPrice } from './firstShotPrice'

const SIZE = {
  card: { Line: 'h3', line: 'text-title', rule: 'mt-1.5 text-body-sm text-nomi-ink-60', chat: 'block' },
  page: { Line: 'h2', line: 'text-h1 leading-[34px]', rule: 'mt-3.5 text-body leading-[22px] text-nomi-ink-80', chat: 'inline-block' },
} as const

/** 「这一段：几秒，约多少钱」加扣钱的规矩。对话里那张卡和开户页说的是同一句；`asked`：他说过想要哪个画面。 */
export function FirstShotOffer({ asked, size, canvasShot }: { asked: boolean; size: keyof typeof SIZE; canvasShot?: CanvasConnectShot }): JSX.Element {
  const { t } = useTranslation()
  const price = useFirstShotPrice(canvasShot?.price, canvasShot?.defaultModel)
  const seconds = canvasShot ? canvasShot.seconds : FIRST_SHOT_SECONDS
  const { Line, line, rule, chat } = SIZE[size]
  let cost: string
  if (canvasShot?.kind === 'image') {
    cost = price ? t('firstFilm.newShot.asked.imageCost', { price }) : t('firstFilm.newShot.asked.image')
  } else if (seconds === undefined) {
    cost = t('firstFilm.newShot.asked.shot')
  } else if (asked || canvasShot) {
    cost = price ? t('firstFilm.newShot.asked.cost', { seconds, price }) : t('firstFilm.newShot.asked.costUnread', { seconds })
  } else {
    cost = price ? t('firstFilm.newShot.any.cost', { seconds, price }) : t('firstFilm.newShot.any.costUnread', { seconds })
  }
  return (
    <>
      <Line className={`m-0 font-semibold text-nomi-ink ${line}`}>{cost}</Line>
      {canvasShot?.prompt && (
        <p data-apimart-prompt className="m-0 mt-2 line-clamp-3 whitespace-pre-wrap text-body leading-[22px] text-nomi-ink [overflow-wrap:anywhere]">
          {canvasShot.prompt}
        </p>
      )}
      <p className={`m-0 ${rule}`}>
        {t('firstFilm.newShot.costRule')}
        <span className={chat}>{t('firstFilm.newShot.chatRule')}</span>
      </p>
    </>
  )
}
