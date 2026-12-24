import React, { type JSX } from 'react'

import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../design/hoverCard'
import { NomiImage } from '../../design/media'
import { AssetThumb } from './AssetTile'
import { ReferenceNamesContext, ReferenceRowContext } from './referenceNames'
import type { AssetKind, AssetRef } from './assetTypes'

/** 悬停大图：图按原比例，最高 240px，窗口再矮也总有一侧放得下；图没了就说怎么办，只说这里真做得到的（发出去的消息改不了，不写）。 */
function ReferencePreview({ asset, removable }: { asset: AssetRef; removable: boolean }): JSX.Element {
  const { t } = useTranslation()
  const [gone, setGone] = React.useState(false)
  const inRow = React.useContext(ReferenceRowContext).includes(asset.renderUrl)
  if (asset.kind === 'video') {
    return <span className="relative block aspect-video w-full overflow-hidden rounded-nomi-sm bg-nomi-ink-05"><AssetThumb asset={asset} /></span>
  }
  return (
    <>
      <NomiImage eager src={asset.renderUrl} alt={asset.name} fallbackLabel={t('assetLibrary.expiredReference')} fallbackTitle=""
        onError={() => setGone(true)} className={cn('max-h-60 w-full rounded-nomi-sm object-contain', gone && 'h-24')} />
      {gone ? <p className="mt-2 leading-relaxed text-nomi-ink-60">{t('assetLibrary.expiredReferenceCause')}</p> : null}
      {gone && removable ? <p className="leading-relaxed text-nomi-ink">{t(inRow ? 'assetLibrary.expiredReferenceInRow' : 'assetLibrary.expiredReferenceBackspace')}</p> : null}
    </>
  )
}

// @ 内联媒体引用 chip 的 nodeview 组件:句中「16px 小图 + 名字」（B3：不写图1、图2）。
// 名字由宿主经 ReferenceNamesContext 给（画布生成框 / 分镜行）；没有登记的地方（Agent 消息、旧引用）仍回落到「图片N」。
// 单独成文件,让 AssetMentionNode 只导出 Tiptap Node(非组件)——避免 react-refresh/only-export-components 警告。
export default function AssetInlineReference({ url, index: suppliedIndex, kind: suppliedKind = 'image', removable = false }: {
  url: string; index?: number; kind?: 'image' | 'video' | 'audio'
  /** 在能改的输入框里。发出去的消息里不传。 */
  removable?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const index = Number(suppliedIndex)
  const kind: AssetKind = suppliedKind
  const indexedKey = kind === 'video'
    ? 'assetLibrary.referenceVideoIndexed'
    : kind === 'audio'
      ? 'assetLibrary.referenceAudioIndexed'
      : 'assetLibrary.referenceImageIndexed'
  const fallbackKey = kind === 'video'
    ? 'assetLibrary.referenceVideo'
    : kind === 'audio'
      ? 'assetLibrary.referenceAudio'
      : 'assetLibrary.referenceImage'
  const names = React.useContext(ReferenceNamesContext)
  const label = names?.[url] || (Number.isInteger(index) && index > 0 ? t(indexedKey, { index }) : t(fallbackKey))
  const asset: AssetRef = {
    id: url,
    kind,
    name: label,
    renderUrl: url,
    source: 'project',
    origin: { source: 'project', projectId: '', relativePath: '' },
  }
  const chip = (
    <span
      data-storyboard-mention-chip="true"
      aria-label={label}
      className={cn('inline-flex align-[-4px] h-[22px] items-center gap-[4px] mx-[2px] pl-[3px] pr-[8px] rounded-pill bg-nomi-accent-soft cursor-pointer')}
      contentEditable={false}
      onDoubleClick={() => window.dispatchEvent(new CustomEvent('nomi:asset-mention-preview', { detail: { url, kind, label } }))}
    >
      {/* contain-layout：小图格对外不交基线（CSS Containment 规定按格底合成），里面放图、失效占位还是音频波形，整枚都和文字同一行。 */}
      <span className={cn('relative w-4 h-4 overflow-hidden rounded-nomi-sm bg-nomi-ink-05 shrink-0 flex items-center justify-center contain-layout')} aria-hidden data-storyboard-mention-thumb="true">
        <AssetThumb asset={asset} playSize={8} expiredTitle="" />
      </span>
      <span className={cn('text-caption font-medium leading-none text-nomi-ink whitespace-nowrap')}>{label}</span>
    </span>
  )
  // 声音没有画面可看，不弹（和参考图小格同一条规矩）。先往下放：生成框的参考行在小块上面，卡片盖住它就点不到「×」了。
  if (kind === 'audio') return chip
  return (
    <HoverCard>
      <HoverCardTrigger asChild>{chip}</HoverCardTrigger>
      <HoverCardContent align="start" data-storyboard-mention-preview="true">
        <ReferencePreview asset={asset} removable={removable} />
      </HoverCardContent>
    </HoverCard>
  )
}
