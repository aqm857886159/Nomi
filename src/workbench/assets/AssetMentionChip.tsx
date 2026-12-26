import React, { type JSX } from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useTranslation } from 'react-i18next'
import { ICON_TIERS, WorkbenchMenu } from '../../design'
import { useEditorValue } from '../common/useNomiRichTextEditor'
import AssetInlineReference from './AssetInlineReference'
import ReferenceFace from './ReferenceFace'
import { withoutImageSuffix } from './promptMentions'
import { swapReference } from './promptReferenceHistory'
import { referenceChoices, referenceTagState } from './referenceTagExtension'

/** 同一个名字有好几张图：点头像换一张，字里的头像、参考、线一起换，张数不变。 */
function SwapReference({ editor, url }: { editor: NodeViewProps['editor']; url: string }) {
  const { t } = useTranslation()
  const label = t('assetLibrary.referenceTag.swap')
  return <WorkbenchMenu ariaLabel={label} className="min-w-[180px]"
    // 整枚头像都点得到，箭头只是说「这里能换」。
    trigger={<button type="button" aria-label={label} title={label} data-board="tab.swap" className="flex h-full items-center border-0 bg-transparent p-0 text-nomi-ink-60 before:absolute before:inset-0">
      <IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
    </button>}
    items={() => {
      const choices = referenceChoices(editor, url)
      return [{
        kind: 'radio', id: 'reference-choices', value: choices.find((image) => image.url === url)?.key ?? '',
        onValueChange(key) {
          const image = choices.find((choice) => choice.key === key)
          const host = editor.storage.promptReferenceTag.host()
          if (!image || !host) return
          swapReference(editor, host, url, image)
          editor.commands.focus()
        },
        options: choices.map((image) => ({ id: image.key, value: image.key, label: withoutImageSuffix(image.title), icon: () => <ReferenceFace image={image} className="size-6" /> })),
      }]
    }} />
}

/** Tiptap atom and read-only Agent messages share the same inline thumbnail. */
export default function AssetMentionChip({ node, editor }: NodeViewProps): JSX.Element {
  const url = String(node.attrs.url || '')
  const swappable = useEditorValue(editor, (live) => referenceTagState(live.state).choices.has(url))
  return <NodeViewWrapper as="span" className="inline" data-asset-mention="" contentEditable={false}>
    <AssetInlineReference url={url} index={Number(node.attrs.index) || undefined}
      kind={node.attrs.kind === 'video' ? 'video' : node.attrs.kind === 'audio' ? 'audio' : 'image'}>
      {swappable ? <SwapReference editor={editor} url={url} /> : null}
    </AssetInlineReference>
  </NodeViewWrapper>
}
