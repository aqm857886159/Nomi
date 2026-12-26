import { type JSX, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import ReferenceFace from './ReferenceFace'
import type { PromptOffer } from './promptReferenceOffer'

/** 光标在框里才有键帽：不在框里，按 Tab 是去下一个控件。 */
function Key({ children }: { children: string }) {
  return <kbd className="hidden h-[17px] items-center rounded-nomi-sm border border-b-2 border-nomi-line bg-nomi-paper px-[5px] font-[inherit] text-micro font-semibold leading-none text-nomi-ink-60 [.ProseMirror-focused_&]:inline-flex">{children}</kbd>
}

/**
 * 写到名字后面跟出来的那颗标签：头像 + 「连上」+ 键帽。字不进文档，按 Tab 才写进去。
 * 读屏念的是 PromptReferenceStatus 那一句，这里整颗不念。
 */
export default function PromptReferenceTag({ offer, hidden, onTake }: { offer: PromptOffer; hidden: boolean; onTake: (all: boolean) => void }): JSX.Element {
  const { t } = useTranslation()
  const part = (name: string, all: boolean, className: string, children: ReactNode) => (
    <span data-reference-tag={name} data-board={all ? 'tab.all' : undefined} className={cn('inline-flex items-center gap-[5px] whitespace-nowrap', className)} onClick={() => onTake(all)}>{children}</span>
  )
  const picks = offer.kind === 'full' ? [] : offer.picks
  const faces = offer.kind === 'full' ? [offer.image] : (offer.kind === 'text' ? picks.slice(0, 3) : picks.slice(0, 1)).map((pick) => pick.image)
  const count = picks.length
  const pill = 'ml-1 h-6 rounded-nomi-sm bg-nomi-ink-05 pl-[3px] align-[-6px] text-nomi-ink-60'
  const word = offer.kind === 'full' ? t('assetLibrary.referenceTag.full', { count: offer.max })
    : offer.kind === 'text' && count > 1 ? t('assetLibrary.referenceTag.linkMany', { count })
      : offer.kind === 'name' && offer.replace ? offer.picks[0].image.name : t('assetLibrary.referenceTag.link')
  return (
    <span aria-hidden data-board="tab.tag" contentEditable={false} onMouseDown={(event) => event.preventDefault()}
      className={cn('select-none text-body-sm', offer.kind !== 'full' && 'cursor-pointer', hidden && 'hidden')}>
      {offer.kind === 'name' && offer.complete
        ? part('complete', false, 'align-baseline text-nomi-ink-40', <>
          {offer.complete}<span className="-ml-0.5 inline-flex rounded-nomi-sm bg-nomi-ink-10 p-0.5 opacity-[0.55]"><ReferenceFace image={offer.picks[0].image} /></span><Key>{t('assetLibrary.referenceTag.keyTab')}</Key>
        </>)
        : part(offer.kind, false, cn(pill, offer.kind === 'full' ? 'pr-2' : 'pr-1 hover:bg-nomi-ink-10'), <>
          <span className="inline-flex">{faces.map((image, index) => <ReferenceFace key={image.key || image.url} image={image} className={index ? '-ml-1.5 shadow-[0_0_0_1.5px_var(--nomi-ink-05)]' : ''} />)}</span>
          <b className="max-w-[168px] truncate font-medium">{word}</b>
          {offer.kind !== 'full' && <Key>{t('assetLibrary.referenceTag.keyTab')}</Key>}
        </>)}
      {offer.kind === 'name' && count > 1 && part('all', true, 'ml-2.5 text-nomi-ink-60', <>{t('assetLibrary.referenceTag.all', { count })}<Key>{t('assetLibrary.referenceTag.keyAll')}</Key></>)}
    </span>
  )
}
