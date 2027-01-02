import React, { type JSX } from 'react'

import { useTranslation } from 'react-i18next'
import { AnchoredPopover } from '../../design/AnchoredPopover'
import { cn } from '../../utils/cn'
import { AssetThumb } from './AssetTile'
import { CharacterReferenceNamesContext, ReferenceNamesContext } from './referenceNames'
import type { AssetKind, AssetRef } from './assetTypes'
import { ThingTag } from '../ai/pointer/ThingTag'
import type { PointedFacts } from '../../../electron/shared/pointedContext'
import { parseThingUrl } from '../../../electron/shared/thingLink'

// @ 内联媒体引用 chip 的 nodeview 组件:句中「16px 小图 + 名字」（B3：不写图1、图2）。
// 名字由宿主经 ReferenceNamesContext 给（画布生成框 / 分镜行）；没有登记的地方（Agent 消息、旧引用）仍回落到「图片N」。
// 单独成文件,让 AssetMentionNode 只导出 Tiptap Node(非组件)——避免 react-refresh/only-export-components 警告。
export default function AssetInlineReference(props: ReferenceProps): JSX.Element {
  // 指到的东西（画布的卡、圈的一处、时间轴一段）有自己的标签；别的照旧是素材。
  return parseThingUrl(props.url) ? <ThingTag url={props.url} was={props.was} /> : <MediaReference {...props} />
}

type ReferenceProps = { url: string; was?: PointedFacts; index?: number; kind?: 'image' | 'video' | 'audio'; children?: React.ReactNode }

function MediaReference({ url, index: suppliedIndex, kind: suppliedKind = 'image', children }: ReferenceProps): JSX.Element {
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
  const characterName = React.useContext(CharacterReferenceNamesContext)?.(url)
  const label = characterName || names?.[url] || (Number.isInteger(index) && index > 0 ? t(indexedKey, { index }) : t(fallbackKey))
  const asset: AssetRef = {
    id: url,
    kind,
    name: label,
    renderUrl: url,
    source: 'project',
    origin: { source: 'project', projectId: '', relativePath: '' },
  }
  const chipRef = React.useRef<HTMLSpanElement>(null)
  const [hoverPreview, setHoverPreview] = React.useState(false)
  const timerRef = React.useRef<number | null>(null)
  const onEnter = (event: React.MouseEvent<HTMLElement>): void => {
    // 头像里开出去的菜单挂在别处，鼠标进菜单不算又停到头像上。
    if (!event.currentTarget.contains(event.target as Node)) return
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setHoverPreview(true), 280)
  }
  const onLeave = (): void => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    setHoverPreview(false)
  }
  React.useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])
  return (
    <span
      ref={chipRef}
      data-storyboard-mention-chip="true"
      aria-label={label}
      className={cn('relative inline-flex align-[-4px] h-[22px] items-center gap-[4px] mx-[2px] pl-[3px] pr-[8px] rounded-pill bg-nomi-accent-soft cursor-pointer',
        // 前面的字就是它的名字（promptReferenceTag 标的 data-called）：只留头像。
        '[[data-called]_&]:mx-[3px] [[data-called]_&]:gap-0.5 [[data-called]_&]:rounded-nomi-sm [[data-called]_&]:p-0.5')}
      contentEditable={false}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onPointerDown={onLeave}
      onDoubleClick={() => window.dispatchEvent(new CustomEvent('nomi:asset-mention-preview', { detail: { url, kind, label } }))}
    >
      <span className={cn('relative w-4 h-4 overflow-hidden rounded-nomi-sm bg-nomi-ink-05 shrink-0 flex items-center justify-center [[data-called]_&]:size-[18px]')} aria-hidden>
        <AssetThumb asset={asset} face />
      </span>
      <span className={cn('text-caption font-medium leading-none text-nomi-ink whitespace-nowrap [[data-called]_&]:hidden')}>{label}</span>
      {children}
      {hoverPreview ? (
        // 挂到最外层：提示词框自己会滚，原地画的大图只露得出上半截。
        <AnchoredPopover anchorRef={chipRef} gap={6} passThrough>
          <span className="relative block w-40 overflow-hidden rounded-nomi-sm border border-nomi-line bg-nomi-paper p-1 shadow-nomi-md" data-storyboard-mention-preview="true">
            <AssetThumb asset={asset} />
          </span>
        </AnchoredPopover>
      ) : null}
    </span>
  )
}
