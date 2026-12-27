import React, { type JSX } from 'react'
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
