import React, { type JSX, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMusic, IconPhoto, IconVideo, IconX } from '@tabler/icons-react'
import { quantizeShotSeconds } from '../../../../../electron/shared/canvas/shotTime'
import { WorkbenchButton, WorkbenchIconButton } from '../../../../design/actions'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { cn } from '../../../../utils/cn'
import { PointerFaceArt } from '../../../ai/pointer/NodePointer'
import { frameTone, usePointerModel, type PointerModel } from '../../../ai/pointer/nodePointerModel'
import { useGenerationQueueStore } from '../../runner/generationQueueStore'
import { GenerationWaitingSurface } from '../GenerationWaitingSurface'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodeSizing'
import { FilmFrame } from './FilmFrame'
import { LoopingClip, PlayMark } from './LoopingClip'
import { ReshootMenu } from './ReshootMenu'
import type { NamedReference, RemadeShot } from './remadeShots'
import { shotRuns, shotWords } from './remadeSummary'
import { markChange, splitSpokenLines, textWhenShot, type ChangedText, type ShotWording } from './remadeText'
import { frameInRow } from './shotTableRowMetrics'

/** 三列：镜 · 原片 · 新的这一镜。表窄了（节点拉窄、或窗口小）镜号和原片各让一点。 */
export const REMADE_COLUMNS = 'grid grid-cols-[36px_minmax(0,.78fr)_minmax(0,1fr)] [@container_(max-width:699px)]:grid-cols-[34px_minmax(0,.8fr)_minmax(0,1fr)]'

const REFERENCE_ICONS = { image: IconPhoto, video: IconVideo, audio: IconMusic } as const
/** 收着的一行最多画几张参考小图，多的写 +N（当前模型里参考最多的收 9 张，全画会把台词挤没）；展开了全画。 */
const VISIBLE_REFERENCES = 4

function ReferenceArt({ reference }: { reference: NamedReference }): JSX.Element {
  const Icon = REFERENCE_ICONS[reference.kind]
  return <span title={reference.name} className="grid size-[22px] shrink-0 place-items-center overflow-hidden rounded-nomi-sm bg-nomi-ink-05 text-caption text-nomi-ink-60 ring-1 ring-inset ring-nomi-line-soft">
    {reference.kind === 'image' && reference.url ? <img src={reference.url} alt="" className="size-full object-cover" />
      // 还没出图的人写名字头一个字，两个人分得清。
      : reference.name ? [...reference.name][0] : <Icon {...ICON_TIERS.corner} aria-hidden="true" />}
  </span>
}

function References({ references, named }: { references: readonly NamedReference[]; named?: boolean }): JSX.Element {
  if (named) return <span className="flex flex-wrap gap-2" data-testid="remade-shot-references">
    {references.map((reference, index) => <span key={`${index}:${reference.url ?? ''}`} className="flex items-center gap-1.5 text-caption text-nomi-ink-60">
      <ReferenceArt reference={reference} />{reference.name}
    </span>)}
  </span>
  const shown = references.length > VISIBLE_REFERENCES ? VISIBLE_REFERENCES - 1 : references.length
  return <span className="flex shrink-0 items-center gap-[3px]" data-testid="remade-shot-references">
    {references.slice(0, shown).map((reference, index) => <ReferenceArt key={`${index}:${reference.url ?? ''}`} reference={reference} />)}
    {references.length > shown && <span>+{references.length - shown}</span>}
  </span>
}

/** 标出改了的字：划掉的是原来的，托底的是新的。 */
function Changed({ parts }: { parts: ChangedText }): JSX.Element {
  return <>{parts.map((part, index) => part.kind === 'keep' ? <React.Fragment key={index}>{part.text}</React.Fragment>
    : part.kind === 'del' ? <del key={index} className="mr-[3px] text-nomi-ink-60">{part.text}</del>
      : <ins key={index} className="rounded-nomi-sm bg-nomi-ink-10 px-1 py-px text-nomi-ink no-underline">{part.text}</ins>)}</>
}

/** 这一镜走到哪了，用一句话说；没开拍（或拍好了）就没有。 */
function useStanding(shot: RemadeShot, face: PointerModel['face'], status: string | null): { text: string; tone: 'quiet' | 'danger'; detail?: string } | null {
  const { t } = useTranslation()
  // 他按了停、还没轮到就不发了的那几镜：排队的单子里记着，节点自己没动过。
  const cancelled = useGenerationQueueStore((state) => state.entries.reduce<string | undefined>((latest, entry) => entry.nodeId === shot.node.id ? entry.state : latest, undefined) === 'cancelled')
  const detail = status ? { detail: status } : {}
  if (face.kind === 'failed') return { text: status ?? '', tone: 'danger', ...detail }
  if (face.kind === 'generating') {
    if (face.feedback.phase === 'queued') return { text: t('shotTable.remade.queued'), tone: 'quiet', ...detail }
    const percent = face.feedback.percent
    return { text: percent === undefined ? t('shotTable.remade.making') : t('shotTable.remade.makingPercent', { percent: Math.round(percent) }), tone: 'quiet', ...detail }
  }
  if (face.kind === 'production' && face.state.phase === 'queued') return { text: t('shotTable.remade.queued'), tone: 'quiet' }
  if (face.kind === 'recoverable') return { text: status ?? '', tone: 'quiet', ...detail }
  if (face.kind === 'stopped' || (cancelled && shot.unshot)) return { text: t('shotTable.remade.notSent'), tone: 'quiet', ...detail }
  return null
}

const NEW_FRAME = { small: { thumbWidth: 64, thumbHeight: 50 }, large: { thumbWidth: 216, thumbHeight: 210 } } as const

export type RemadeRowProps = Readonly<{
  shot: RemadeShot
  /** 原片的地址与画面宽高比：指着一行时两边一起放。 */
  film?: Readonly<{ url: string; aspect: number }>
  open: boolean
  /** 已经有镜头开拍了：没拍的行也留出画面那一格，左右才对得齐。 */
  framed: boolean
  /** 说「没带产品图」还是「没带参考图」：别的镜带着他自己给的图，才说得出是产品图。 */
  bareText: string
  onToggle: (nodeId: string) => void
  onDrop?: (nodeId: string, dropped: boolean) => void
  onRetry?: (rowId: string) => void
}>

const quiet = (event: React.SyntheticEvent): void => event.stopPropagation()

/** 左边：它学的是原片哪几镜、那几镜在做什么。 */
function OriginalCell({ shot, film, playing, expanded, onRetry }: Pick<RemadeRowProps, 'shot' | 'film' | 'onRetry'> & { playing: boolean; expanded: boolean }): JSX.Element {
  const { t } = useTranslation()
  const first = shot.source[0]
  const last = shot.source[shot.source.length - 1]
  const range = first?.start != null && last?.end != null ? { start: first.start, end: last.end } : undefined
  const unread = shot.source.find((row) => row.visionFailed)
  const from = t('shotTable.remade.from', { count: shot.source.length, shots: shotRuns(shot.source).map((run) => run.from === run.to ? run.from : `${run.from}–${run.to}`).join(t('shotTable.remade.listJoiner')) })
  return <div className={cn('flex min-w-0 px-2', expanded ? 'flex-col items-start justify-center gap-2' : 'items-center gap-2.5')}>
    {first && <FilmFrame film={film} range={range} thumbnail={first.thumbnail} playing={playing} large={expanded} />}
    <span className="flex min-w-0 max-w-full flex-col gap-px">
      <span className="whitespace-nowrap text-caption leading-4 tabular-nums text-nomi-ink-60">{first ? [from, range && t('shotTable.timeRange', range)].filter(Boolean).join(' · ') : t('shotTable.remade.added')}</span>
      {first && <span className={cn('text-body-sm leading-[18px]', expanded ? 'line-clamp-4' : 'line-clamp-2', unread ? 'text-nomi-danger-ink' : 'text-nomi-ink-80')} title={unread?.failureReason}>
        {shotWords(shot.source) || (unread ? t('shotTable.unread') : '—')}</span>}
      {unread && onRetry && <WorkbenchButton size="xs" onClick={(event) => { quiet(event); onRetry(unread.id) }} className="mt-0.5 self-start">{t('shotTable.remade.readAgain')}</WorkbenchButton>}
    </span>
  </div>
}

/** 新的这一镜的画面：拍好的指着就放，在拍的转着。 */
function NewPicture({ shot, model, busy, statusLabel, playing, expanded }: { shot: RemadeShot; model: PointerModel; busy: boolean; statusLabel?: string; playing: boolean; expanded: boolean }): JSX.Element {
  const result = shot.node.result
  return <span style={frameInRow(expanded ? NEW_FRAME.large : NEW_FRAME.small, model.aspect)} data-testid="remade-shot-frame"
    className={cn('relative shrink-0 overflow-hidden rounded-nomi-sm ring-1 ring-inset ring-nomi-line-soft', result?.url || busy ? frameTone(model.face) : 'bg-nomi-ink-05')}>
    {busy ? <GenerationWaitingSurface previewLabel="" percent={model.face.kind === 'generating' ? model.face.feedback.percent : undefined} statusLabel={statusLabel} />
      : result?.url && <>
        <PointerFaceArt model={model} size="thumb" located={false} />
        {playing && result.type === 'video' ? <LoopingClip url={result.url} /> : <PlayMark large={expanded} onPicture />}
      </>}
  </span>
}

/** 新的这一镜说什么、拍什么；改过的字标出来。 */
function NewWords({ shot, expanded }: { shot: RemadeShot; expanded: boolean }): JSX.Element {
  const { t } = useTranslation()
  const { now, before } = React.useMemo(() => {
    const old = textWhenShot(shot)
    return { now: splitSpokenLines(shot.text, shot.cast), before: old === undefined ? undefined : splitSpokenLines(old, shot.cast) }
  }, [shot])
  const said = (line: ShotWording['lines'][number]): string => line.who ? t('shotTable.remade.says', { who: line.who, words: line.words }) : line.words
  const joined = (wording: ShotWording): string => wording.lines.map(said).join(' / ')
  const spoken = (): ReactNode => {
    if (before) return <Changed parts={markChange(joined(before), joined(now))} />
    return expanded ? now.lines.map((line, index) => <span key={index} className="block">{said(line)}</span>) : joined(now)
  }
  const quietLook = expanded ? 'line-clamp-[9]' : now.lines.length ? 'line-clamp-1' : 'line-clamp-3'
  return <>
    {now.lines.length > 0 && <span className={cn('text-body-sm leading-[18px]', shot.dropped ? 'text-nomi-ink-40' : 'text-nomi-ink', expanded ? 'line-clamp-[9]' : 'line-clamp-2')}>{spoken()}</span>}
    {(now.look || !now.lines.length) && <span className={cn('text-caption leading-[17px]', shot.dropped ? 'text-nomi-ink-40' : 'text-nomi-ink-60', quietLook)} title={expanded ? undefined : now.look}>
      {before && now.look ? <Changed parts={markChange(before.look, now.look)} /> : now.look || '—'}</span>}
  </>
}

/** 右边：新的这一镜。 */
function NewCell({ shot, playing, expanded, framed, bareText, onDrop, onMoreModels }: Pick<RemadeRowProps, 'shot' | 'framed' | 'bareText' | 'onDrop'> & { playing: boolean; expanded: boolean; onMoreModels: () => void }): JSX.Element {
  const { t } = useTranslation()
  const model = usePointerModel({ nodeId: shot.node.id })
  const standing = useStanding(shot, model.face, model.status)
  const nodeId = shot.node.id
  const filmed = shot.node.result?.url !== undefined
  const failed = model.face.kind === 'failed'
  const busy = model.face.kind === 'generating' || (model.face.kind === 'production' && model.face.state.phase === 'queued')
  const seconds = shot.duration === undefined ? null : quantizeShotSeconds(shot.duration)
  const reshoot = (filmed || failed) && !busy && <ReshootMenu node={shot.node} number={shot.number} bare={!expanded} onMoreModels={onMoreModels} />
  const status = standing && <span title={standing.detail} className={cn('max-w-[10rem] truncate', standing.tone === 'danger' && 'text-nomi-danger-ink')}>{standing.text}</span>
  const note = shot.bare && <span className="text-nomi-danger-ink">{bareText}</span>
  return <div className="flex min-w-0 items-center gap-2.5 self-stretch border-l border-nomi-line-soft px-2">
    {(filmed || busy || failed || framed) && <NewPicture shot={shot} model={model} busy={busy} statusLabel={standing?.text} playing={playing} expanded={expanded} />}
    {expanded
      ? <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex items-center gap-2 text-caption leading-4 tabular-nums text-nomi-ink-60">{seconds !== null && t('shotTable.remade.seconds', { seconds })}{status}{note}</span>
        <NewWords shot={shot} expanded />
        {shot.references.length > 0 && <References references={shot.references} named />}
        {reshoot && <span className="flex">{reshoot}</span>}
      </span>
      : <>{reshoot}<span className="flex min-w-0 flex-1 flex-col gap-px"><NewWords shot={shot} expanded={false} /></span></>}
    {!expanded && !shot.dropped && <span className="flex shrink-0 flex-col items-end gap-1 text-caption leading-4 tabular-nums text-nomi-ink-60">
      {seconds !== null && <span>{t('shotTable.duration', { duration: seconds })}</span>}
      {status || note || !filmed && shot.references.length > 0 && <References references={shot.references} />}
    </span>}
    {onDrop && shot.dropped && <span className="flex shrink-0 items-center gap-2 text-caption text-nomi-ink-60">{t('shotTable.remade.dropped')}
      <WorkbenchButton size="sm" data-testid="remade-bring-back" onDoubleClick={quiet} onClick={(event) => { quiet(event); onDrop(nodeId, false) }} className="h-7 font-normal text-nomi-ink-60">{t('shotTable.remade.bringBack')}</WorkbenchButton></span>}
    {onDrop && !shot.dropped && shot.unshot && !busy && <WorkbenchIconButton size="sm" iconTier="corner" icon={<IconX />} label={t('shotTable.remade.drop')} onDoubleClick={quiet} onClick={(event) => { quiet(event); onDrop(nodeId, true) }} className={cn('-mr-1 size-6 shrink-0', expanded && 'mt-2 self-start')} />}
  </div>
}

/** 一行 = 新片的一镜：左边它学的那几镜，右边它自己。点一下就地展开，双击去画布上那张卡。 */
export const RemadeRow = React.memo(function RemadeRow({ shot, film, open, framed, bareText, onToggle, onDrop, onRetry }: RemadeRowProps): JSX.Element {
  const { t } = useTranslation()
  const [playing, setPlaying] = React.useState(false)
  const nodeId = shot.node.id
  const expanded = open && !shot.dropped
  const goToCard = (): void => { window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId } })) }
  // 键盘走镜号那颗按钮：它自己不挂点击，回车触发的点击冒泡到这一行，和鼠标点一行是同一件事。
  return <div role="row" data-remade-row={nodeId} data-open={expanded || undefined} data-dropped={shot.dropped || undefined}
    className={cn(REMADE_COLUMNS, 'items-center border-t border-nomi-line-soft', shot.dropped ? '' : 'cursor-pointer hover:bg-nomi-ink-05', expanded ? 'min-h-[234px] bg-nomi-ink-05 [@container_(max-width:699px)]:min-h-[236px]' : 'min-h-[62px]')}
    onPointerEnter={() => setPlaying(true)} onPointerLeave={() => setPlaying(false)}
    onClick={(event) => { if (event.detail <= 1 && !shot.dropped) onToggle(nodeId) }}
    onDoubleClick={(event) => { quiet(event); goToCard() }}>
    <WorkbenchButton variant="text" aria-expanded={expanded} disabled={shot.dropped} title={t('shotTable.remade.openCard')} aria-label={t('shotTable.remade.shotNumber', { shot: shot.number })}
      className="h-full justify-end px-2 text-caption font-normal tabular-nums disabled:cursor-default disabled:opacity-100">{String(shot.number).padStart(2, '0')}</WorkbenchButton>
    <OriginalCell shot={shot} film={film} playing={playing} expanded={expanded} onRetry={onRetry} />
    <NewCell shot={shot} playing={playing} expanded={expanded} framed={framed} bareText={bareText} onDrop={onDrop} onMoreModels={goToCard} />
  </div>
})
