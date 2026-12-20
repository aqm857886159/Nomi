import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlugConnected } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { AssetThumb } from './AssetTile'
import type { AssetKind, AssetRef } from './assetTypes'

// @ suggestion 下拉：列出可引用的媒体，按来源分组，打字即过滤。
// 键盘：↑↓ 移动、Enter 选、Esc 关（Esc 在扩展层处理）。
//
// 「当前参考」以外的两组选中后**会真的建立引用**（画布→建一条真边；素材库→落进上传参考槽），
// 不是只在文本里留一句话——右侧那个「连上」角标就是在提前说清这件事（见 nodes/mentionCandidates.ts）。

export type MentionSuggestionItem = {
  key: string
  url: string
  label: string
  kind?: 'image' | 'video' | 'audio'
  /** 落盘边界派生的预览（图片缩略 / 视频封面）；列表画它，不为一个 28px 的格子解码原图或抽帧。 */
  thumbnailUrl?: string
  group: 'current' | 'canvas' | 'library' | 'upload'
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

export const GROUP_LABEL_KEY: Record<MentionSuggestionItem['group'], string> = {
  current: 'assetLibrary.mentionGroupCurrent',
  canvas: 'assetLibrary.mentionGroupCanvas',
  library: 'assetLibrary.mentionGroupLibrary',
  upload: 'assetLibrary.mentionGroupUpload',
}

export function MentionContent({ item }: { item: MentionSuggestionItem }) {
  const { t } = useTranslation()
  return (
    <>
      <span className={cn('relative size-7 shrink-0 select-none overflow-hidden rounded-nomi-sm bg-nomi-ink-05 flex items-center justify-center')} aria-hidden>
        <AssetThumb asset={displayAsset(item.url, item.kind ?? 'image', item.label, item.thumbnailUrl)} playSize={12} />
      </span>
      <span className={cn('min-w-0 flex-1 truncate text-micro leading-none text-nomi-ink-80')}>{item.label}</span>
      {item.group === 'current' ? (
        <span className={cn('shrink-0 rounded-nomi-sm bg-nomi-accent-soft px-[5px] py-[2px] text-micro text-nomi-accent')}>
          {(item.kind ?? 'image') === 'image'
            ? t('assetLibrary.referenceImageIndexed', { index: (item.index ?? 0) + 1 })
            : item.kind === 'video'
              ? t('assetLibrary.referenceVideoIndexed', { index: (item.index ?? 0) + 1 })
              : t('assetLibrary.referenceAudioIndexed', { index: (item.index ?? 0) + 1 })}
        </span>
      ) : (
        <span className={cn('inline-flex shrink-0 items-center gap-[3px] rounded-nomi-sm bg-nomi-ink-05 px-[5px] py-[2px] text-micro text-nomi-ink-60')}>
          <IconPlugConnected size={11} stroke={1.8} aria-hidden />
          {t('assetLibrary.mentionWillConnect')}
        </span>
      )}
    </>
  )
}

export function MentionUpload({ upload }: { upload: MentionUploadControls }) {
  const { t } = useTranslation()
  return (
    <div className={cn('mt-[4px] border-t border-nomi-line pt-[5px]')}>
      <button
        type="button"
        onClick={upload.openFilePicker}
        className={cn('w-full rounded-nomi-sm border border-dashed border-nomi-ink-20 px-[6px] py-[5px] text-left text-micro text-nomi-ink-60 hover:border-nomi-ink-30 hover:text-nomi-accent')}
      >
        {upload.isDragging ? t('assetLibrary.mentionDropUpload') : t('assetLibrary.mentionUpload')}
      </button>
      <input ref={upload.inputRef} type="file" accept="image/*,video/*,audio/*" onChange={upload.onInputChange} className="sr-only" />
    </div>
  )
}
