import { type JSX } from 'react'
import { IconFileText } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design/iconTiers'
import ReferenceFace from '../../assets/ReferenceFace'
import type { V4Chip } from './agentPanelV4Types'

/** 附件认人的那一格：图片、视频、声音放它自己的小图，文档放文件图标。输入框里和发出去以后是同一格。 */
export function AttachmentFace({ chip }: { chip: V4Chip }): JSX.Element {
  if (!chip.reference) return <IconFileText {...ICON_TIERS.corner} className="shrink-0" aria-hidden="true" data-v4-chip-icon="file" />
  const { url, kind } = chip.reference
  return <ReferenceFace image={{ key: url, title: chip.label, url, kind }} className="inline-flex items-center justify-center" />
}
