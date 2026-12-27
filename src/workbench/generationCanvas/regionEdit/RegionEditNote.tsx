import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconInfoCircle } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design'

/** 花钱之前要知道的那一句：框外也可能微变；这会儿做不了就换成为什么。写字框和对话栏那一格同一行。 */
export function RegionEditNote({ blocked }: { blocked?: string | undefined }): JSX.Element {
  const { t } = useTranslation()
  return (
    <p className="m-0 flex min-w-0 items-start gap-1 text-micro leading-snug text-nomi-ink-60" data-region-note={blocked ? 'blocked' : 'may-shift'}>
      <IconInfoCircle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-px shrink-0" aria-hidden />
      <span className="min-w-0">{blocked ?? t('generationCommon.regionEdit.outsideMayShift')}</span>
    </p>
  )
}
