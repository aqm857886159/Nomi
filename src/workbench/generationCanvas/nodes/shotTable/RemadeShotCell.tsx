import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMusic, IconPhoto, IconVideo, IconX } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../../design/actions'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { buildVideoPlaybackUrl } from '../../../../media/videoPlaybackUrl'
import { cn } from '../../../../utils/cn'
import { PointerFaceArt } from '../../../ai/pointer/NodePointer'
import { frameTone, usePointerModel } from '../../../ai/pointer/nodePointerModel'
import type { CarriedReference } from '../../model/referenceInputSlots'
import { formatSeconds, readDurationSeconds } from '../../../generation/list/generationListMediaFacts'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodeSizing'
import type { RemadeShot } from './remadeShots'

/** 一段片子静音循环播；给了 range 只播那一段（原片里的这一镜）。只在这一行被指着时挂上，表里同时最多两段。 */
export function LoopingClip({ url, range }: { url: string; range?: { start: number; end: number } }): JSX.Element {
  const start = range?.start ?? 0
  const rewind = (video: HTMLVideoElement): void => { video.currentTime = start; void video.play().catch(() => undefined) }
  return <video src={buildVideoPlaybackUrl(url)} muted autoPlay playsInline className="absolute inset-0 size-full object-cover"
    onLoadedMetadata={event => rewind(event.currentTarget)} onEnded={event => rewind(event.currentTarget)}
    onTimeUpdate={event => { if (range && event.currentTarget.currentTime >= range.end) rewind(event.currentTarget) }} />
}

const REFERENCE_ICONS = { image: IconPhoto, video: IconVideo, audio: IconMusic } as const
/** 一格里最多画几张参考小图，多的写 +N（当前模型里参考最多的收 9 张，全画会把提示词挤没）。 */
const VISIBLE_REFERENCES = 4

function References({ references }: { references: readonly CarriedReference[] }): JSX.Element {
  return <span className="flex shrink-0 items-center gap-1" data-testid="remade-shot-references">
    {references.slice(0, VISIBLE_REFERENCES).map((reference, index) => {
      const Icon = REFERENCE_ICONS[reference.kind]
      return <span key={`${index}:${reference.url ?? ''}`} className="grid size-5 place-items-center overflow-hidden rounded-nomi-sm bg-nomi-ink-05 text-nomi-ink-40 ring-1 ring-inset ring-nomi-line">
        {reference.kind === 'image' && reference.url ? <img src={reference.url} alt="" className="size-full object-cover" /> : <Icon {...ICON_TIERS.corner} aria-hidden="true" />}
      </span>
    })}
    {references.length > VISIBLE_REFERENCES && <span className="text-micro text-nomi-ink-60">+{references.length - VISIBLE_REFERENCES}</span>}
  </span>
}

/** 新的这一镜：画面、它叫什么 / 多长 / 走到哪了、提示词、带着哪几张参考；点了去画布上那个节点改。 */
export function RemadeShotCell({ shot, frame, playing, onDrop }: {
  shot: RemadeShot
  frame: { width: number; height: number }
  playing: boolean
  onDrop?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const model = usePointerModel({ nodeId: shot.node.id })
  const failed = model.face.kind === 'failed'
  const inFlight = failed || model.face.kind === 'generating' || model.face.kind === 'recoverable' || model.face.kind === 'stopped' || model.face.kind === 'production'
  const seconds = readDurationSeconds(shot.node)
  const clip = shot.node.result?.type === 'video' ? shot.node.result.url : undefined
  return <div className="group flex min-w-0 items-center gap-1">
    <WorkbenchButton variant="text" data-testid="remade-shot" onClick={() => window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId: shot.node.id } }))}
      aria-label={t('shotTable.remade.open', { name: model.name })} className="min-w-0 flex-1 items-start justify-start gap-2.5 rounded-nomi-sm text-left font-normal text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink-40">
      <span style={frame} className={cn('relative shrink-0 overflow-hidden rounded-nomi-sm ring-1 ring-inset ring-nomi-line', frameTone(model.face))}>
        <PointerFaceArt model={model} size="thumb" located={false} />
        {playing && clip && <LoopingClip url={clip} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex h-5 min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-medium">{model.title || model.name}</span>
          {seconds !== null && <span className="shrink-0 font-mono text-micro text-nomi-ink-60">{formatSeconds(seconds)}</span>}
          {inFlight && model.status && <span className={cn('min-w-0 truncate text-micro', failed ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} title={model.status}>{model.status}</span>}
          <span className="flex-1" />
          {shot.bare ? <span className="shrink-0 text-micro text-nomi-danger-ink">{t('shotTable.remade.bare')}</span> : shot.references.length > 0 && <References references={shot.references} />}
        </span>
        <span className="line-clamp-3 whitespace-normal text-caption text-nomi-ink-80" title={shot.node.prompt}>{shot.node.prompt || '—'}</span>
      </span>
    </WorkbenchButton>
    {onDrop && <WorkbenchIconButton size="sm" iconTier="corner" icon={<IconX />} label={t('shotTable.remade.drop')} onClick={onDrop} className="shrink-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" />}
  </div>
}
