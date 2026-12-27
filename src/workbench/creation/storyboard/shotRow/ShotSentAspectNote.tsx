import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'

/** 说的画幅这个模型没有：在这一行上说一句会出什么（`sent` 来自 `storyboardSentAspect`）。照原样出就什么都不说。 */
export default function ShotSentAspectNote({ said, sent }: { said: string; sent: string | null }): JSX.Element | null {
  const { t } = useTranslation()
  if (sent === said) return null
  return (
    <span className="text-micro text-nomi-ink-40" data-storyboard-sent-aspect={sent ?? 'model'}>
      {sent ? t('storyboardEditor.aspectScope.sentOther', { said, sent }) : t('storyboardEditor.aspectScope.sentUnknown', { said })}
    </span>
  )
}
