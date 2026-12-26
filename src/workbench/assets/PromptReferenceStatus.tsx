import React, { type JSX } from 'react'
import type { Editor } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { useEditorValue } from '../common/useNomiRichTextEditor'
import type { PromptReferenceHost } from './promptReferenceHistory'
import { referenceTagState, refreshReferenceTag } from './referenceTagExtension'

/** 标签的另一半：读屏念的那一句；参考在别处变了，叫标签重看一眼。 */
export default function PromptReferenceStatus({ editor, references, media }: { editor: Editor; references: PromptReferenceHost; media: unknown }): JSX.Element {
  const { t } = useTranslation()
  React.useEffect(() => {
    if (!editor.isDestroyed) editor.view.dispatch(refreshReferenceTag(editor.state.tr))
  }, [editor, references, media])
  const said = useEditorValue(editor, ({ state, isFocused }) => {
    const { offer, hidden, linked } = referenceTagState(state)
    const list = (names: readonly string[]) => names.join(t('assetLibrary.referenceTag.separator'))
    if (linked.length) return t('assetLibrary.referenceTag.sayLinked', { names: list(linked) })
    if (!offer || hidden || !isFocused) return ''
    if (offer.kind === 'full') return t('assetLibrary.referenceTag.sayFull', { count: offer.max })
    return t('assetLibrary.referenceTag.sayLink', { names: list((offer.kind === 'text' ? offer.picks : offer.picks.slice(0, 1)).map((pick) => pick.image.name)) })
  })
  return <span role="status" className="sr-only">{said}</span>
}
