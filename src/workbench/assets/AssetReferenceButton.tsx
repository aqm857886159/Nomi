import React, { type JSX } from 'react'
import { FileButton } from '@mantine/core'
import { acceptAttrForSurface } from '../../../electron/shared/contracts/mediaImportPolicy'
import { useTranslation } from 'react-i18next'
import { IconPointer } from '../../vendor/tablerIcons'
import { ICON_TIERS } from '../../design'

/** 助手输入框里的「从画布点选」（和附件、模型同一排，28px）。画布卡加参考只有参考那一排的「+」。 */
export default function AssetReferenceButton({ onClick, disabled, title }: {
  onClick: () => void; disabled?: boolean; title?: string; iconOnly?: true
}): JSX.Element {
  const { t } = useTranslation()
  const label = t('assetLibrary.addReference')
  return <span className="inline-flex shrink-0 items-center gap-1">
    <button type="button" data-reference-entry="true" disabled={disabled} onClick={onClick} title={title ?? label}
      aria-label={label}
      className="grid size-7 shrink-0 place-items-center rounded-nomi-sm text-nomi-ink-80 hover:bg-nomi-ink-05 disabled:cursor-not-allowed disabled:opacity-50">
      <IconPointer size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
    </button>
  </span>
}

const COMPOSER_ATTACHMENT_ACCEPT = acceptAttrForSurface('agent-composer')

/** 助手可以一次附上多份文件。分镜的 @ 入口一次只替换一份媒体引用。 */
export function AssetFileButton({ attachment, onFiles, children }: {
  attachment?: boolean
  onFiles?: (files: File[]) => void
  children: (open?: () => void) => JSX.Element
}): JSX.Element {
  const reset = React.useRef<() => void>(null)
  if (!onFiles) return children()
  return (
    <FileButton multiple={!!attachment} resetRef={reset}
      accept={attachment ? COMPOSER_ATTACHMENT_ACCEPT : 'image/*,video/*,audio/*'}
      onChange={(picked) => {
        reset.current?.()
        if (picked) onFiles(Array.isArray(picked) ? picked : [picked])
      }}
    >
      {({ onClick }) => children(onClick)}
    </FileButton>
  )
}
