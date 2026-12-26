import { Fragment, type JSX, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import ReferenceFace from './ReferenceFace'
import type { PromptOffer, WordsOffer } from './promptReferenceOffer'

/** 光标在框里才有键帽：不在框里，按 Tab 是去下一个控件。 */
function Key({ children }: { children: string }) {
  return <kbd className="hidden h-[17px] items-center rounded-nomi-sm border border-b-2 border-nomi-line bg-nomi-paper px-[5px] font-[inherit] text-micro font-semibold leading-none text-nomi-ink-60 [.ProseMirror-focused_&]:inline-flex">{children}</kbd>
}

/** 还没收下的名字后面，那枚灰着的头像。 */
const fadedFace = 'inline-flex rounded-nomi-sm bg-nomi-ink-10 p-0.5 opacity-[0.55]'

/** 灰着接在后面的字，里面写到的名字带着头像。点字是要在这儿写，点键帽才是收下。 */
function Words({ offer: { text, picks }, onFocus, onTake }: { offer: WordsOffer; onFocus: () => void; onTake: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <span data-board="tab.words" className="cursor-text whitespace-pre-wrap text-nomi-ink-40" onClick={onFocus}>
      {picks.map(({ image, at }, index) => <Fragment key={image.key || image.url}>
        {text.slice(picks[index - 1]?.at ?? 0, at)}<span className={cn(fadedFace, 'mx-[3px] align-[-4px]')}><ReferenceFace image={image} /></span>
      </Fragment>)}
      {text.slice(picks.at(-1)?.at ?? 0)}
      <span data-reference-tag="words" className="ml-1.5 cursor-pointer align-[1px]" onClick={(event) => { event.stopPropagation(); onTake() }}><Key>{t('assetLibrary.referenceTag.keyTab')}</Key></span>
    </span>
  )
}

/**
 * 写到名字后面跟出来的那颗标签：头像 + 「连上」+ 键帽。字不进文档，按 Tab 才写进去。
 * 读屏念的是 PromptReferenceStatus 那一句，这里整颗不念。
 */
export default function PromptReferenceTag({ offer, hidden, onFocus, onTake }: { offer: PromptOffer; hidden: boolean; onFocus: () => void; onTake: (all: boolean) => void }): JSX.Element {
  const { t } = useTranslation()
  const shell = { 'aria-hidden': true, contentEditable: false, onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() } as const
  if (offer.kind === 'words') return <span {...shell} className={cn('select-none', hidden && 'hidden')}><Words offer={offer} onFocus={onFocus} onTake={() => onTake(false)} /></span>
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
    <span {...shell} data-board="tab.tag" className={cn('select-none text-body-sm', offer.kind !== 'full' && 'cursor-pointer', hidden && 'hidden')}>
      {offer.kind === 'name' && offer.complete
        ? part('complete', false, 'align-baseline text-nomi-ink-40', <>
          {offer.complete}<span className={cn('-ml-0.5', fadedFace)}><ReferenceFace image={offer.picks[0].image} /></span><Key>{t('assetLibrary.referenceTag.keyTab')}</Key>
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
