import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconFocus2, IconUpload } from '@tabler/icons-react'
import { WorkbenchButton, ICON_TIERS } from '../../design'
import { cn } from '../../utils/cn'
import { AssetThumb } from './AssetTile'
import type { AssetKind, AssetRef } from './assetTypes'
import type { VisualAnchorKind } from '../../../electron/shared/visualAnchorKind'

// @ suggestion 下拉：列出可引用的媒体，按来源分组，打字即过滤。
// 键盘：↑↓ 移动、Enter 选、Esc 关（Esc 在扩展层处理）。
export type MentionSuggestionItem = {
  key: string
  url: string
  /** 仅供列表和搜索的镜名。落引用、跨项目复制仍用 label。 */
  displayLabel?: string
  label: string
  kind?: 'image' | 'video' | 'audio'
  /** 落盘边界派生的预览（图片缩略 / 视频封面）；列表画它，不为一个 28px 的格子解码原图或抽帧。 */
  thumbnailUrl?: string
  group: 'current' | 'canvas' | 'library' | 'upload'
  sourceNodeId?: string
  /** 角色 / 场景 / 道具卡：名字后面写一句它是什么。 */
  role?: VisualAnchorKind
  index?: number
  /** 分镜候选可把 canvas owner 的结果单独标成「某镜结果」，不复制 group 语义。 */
  groupLabelKey?: string
}

export type MentionUploadControls = { openFilePicker: () => void; inputRef: React.RefObject<HTMLInputElement | null>; onInputChange: (event: React.ChangeEvent<HTMLInputElement>) => void; isDragging: boolean }

function displayAsset(url: string, kind: AssetKind, name: string, thumbnailUrl?: string): AssetRef {
  return {
    id: url,
    kind,
    name,
    renderUrl: url,
    ...(thumbnailUrl ? { thumbUrl: thumbnailUrl } : {}),
    source: 'project',
    origin: { source: 'project', projectId: '', relativePath: '' },
  }
}

export const mentionLabel = (item: MentionSuggestionItem) => item.displayLabel ?? item.label

export function MentionContent({ item }: { item: MentionSuggestionItem }) {
  const { t } = useTranslation()
  const label = mentionLabel(item)
  return (
    <>
      <span className={cn('relative size-7 shrink-0 select-none overflow-hidden rounded-nomi-sm bg-nomi-ink-05 flex items-center justify-center')} aria-hidden>
        <AssetThumb asset={displayAsset(item.url, item.kind ?? 'image', label, item.thumbnailUrl)} playSize={12} face />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate text-micro leading-none text-nomi-ink-80">{label}</span>
        {item.role && item.group !== 'current' ? (
          <span data-board="tab.role" className="shrink-0 text-micro leading-none text-nomi-ink-60">
            {t(`storyboardEditor.anchor.kind.${item.role}`)}
          </span>
        ) : null}
      </span>
      {item.group === 'current' ? (
        <span className={cn('shrink-0 rounded-nomi-sm bg-nomi-accent-soft px-[5px] py-[2px] text-micro text-nomi-accent')}>
          {(item.kind ?? 'image') === 'image'
            ? t('assetLibrary.referenceImageIndexed', { index: (item.index ?? 0) + 1 })
            : item.kind === 'video'
              ? t('assetLibrary.referenceVideoIndexed', { index: (item.index ?? 0) + 1 })
              : t('assetLibrary.referenceAudioIndexed', { index: (item.index ?? 0) + 1 })}
        </span>
      ) : null}
    </>
  )
}

export type CanvasMentionActions = {
  pick: () => void
  upload: () => void
}

export function CanvasMentionFooter({ actions }: { actions: CanvasMentionActions }) {
  const { t } = useTranslation()
  const items = [
    { id: 'pick', icon: IconFocus2, label: t('assetLibrary.mentionPickCanvas'), select: actions.pick },
    { id: 'upload', icon: IconUpload, label: t('assetLibrary.mentionUpload'), select: actions.upload },
  ]
  return (
    <div data-board="mention.actions" className="mt-1 flex shrink-0 gap-1 border-t border-nomi-line pt-1">
      {items.map(({ id, icon: Icon, label, select }) => (
        <WorkbenchButton key={id} size="sm" className="min-w-0 flex-1 gap-1 text-micro" onClick={select}>
          <Icon {...ICON_TIERS.tool} />{label}
        </WorkbenchButton>
      ))}
    </div>
  )
}

export function MentionUpload({ upload }: { upload: MentionUploadControls }) {
  const { t } = useTranslation()
  return (
    <div className={cn('mt-[4px] border-t border-nomi-line pt-[5px]')}>
      <WorkbenchButton
        size="sm"
        onClick={upload.openFilePicker}
        className={cn('w-full rounded-nomi-sm border border-dashed border-nomi-ink-20 px-[6px] py-[5px] text-left text-micro text-nomi-ink-60 hover:border-nomi-ink-30 hover:text-nomi-accent')}
      >
        {upload.isDragging ? t('assetLibrary.mentionDropUpload') : t('assetLibrary.mentionUpload')}
      </WorkbenchButton>
      <input ref={upload.inputRef} type="file" accept="image/*,video/*,audio/*" onChange={upload.onInputChange} className="sr-only" />
    </div>
  )
}
