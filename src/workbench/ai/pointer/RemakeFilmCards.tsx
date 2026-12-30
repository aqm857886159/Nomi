// 照一条片子拍自己的：对话里的两张大卡。一镜单独拍好了，当场放给他看（重拍过就新旧两条摆一起让他挑）；片子剪好了，给他导出和去改的门。
// 样子照 2026-12-27 用户点过头的那套图（先拍一镜 / 新旧两条你挑 / 片子好了）。事实全现读画布和时间轴（`remakeFilmFacts`）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconUpload } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { buildVideoPlaybackUrl } from '../../../media/videoPlaybackUrl'
import { AssetPreviewDialog } from '../../assets/AssetPreviewDialog'
import { canvasNodeToAssetRefs, type AssetRef } from '../../assets/assetTypes'
import { formatClock } from '../../generation/list/generationListMediaFacts'
import { useModelLabels } from '../../generation/list/generationListModelLabels'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasVideoPosterOf } from '../../generationCanvas/nodes/canvasImageSource'
import { LoopingClip, PlayMark } from '../../generationCanvas/nodes/shotTable/LoopingClip'
import { frameInRow } from '../../generationCanvas/nodes/shotTable/shotTableRowMetrics'
import { settledPrice } from '../../generationCanvas/spend/filmCost'
import { priceInWords } from '../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { useNodesPricePreview } from '../../generationCanvas/spend/useNodePricePreview'
import { reconcilePrimaryChange } from '../../generationCanvas/store/canvasTimelineBridge'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { canExportPreviewTimeline, isPreviewExportBusy, requestExportWhenPreviewOpens, usePreviewExportState } from '../../preview/previewExportRequest'
import { selectViewedAspect } from '../../timeline/composition'
import { computeTimelineDuration } from '../../timeline/timelineMath'
import type { TimelineState } from '../../timeline/timelineTypes'
import { focusPreviewTimeline } from '../../timeline/timelineShortcuts'
import { toggleTimelinePlayback } from '../../timeline/useTimelinePlaybackClock'
import { useWorkbenchStore } from '../../workbenchStore'
import { memoSignature, type CanvasTables, type SignatureMemo } from '../v4/useAgentPanelSpendCard'
import { nodePointerSummaryFacts } from './nodePointerFace'
import { aspectFromText } from './nodePointerModel'
import { isFinishedTake, nodeWhenTaken, selectFinishedFilm, selectTakeShot, takeChoice, type FinishedFilm, type TakeShot } from './remakeFilmFacts'

const TAKE_FRAME = { thumbWidth: 160, thumbHeight: 178 }
const FILM_FRAME = { thumbWidth: 180, thumbHeight: 231 }

/** 画面放一行左边：横的片子在最窄的面板里最多占一半，右边的按钮才放得下。 */
function besideText(metrics: typeof FILM_FRAME, aspect: number | undefined): React.CSSProperties {
  const { width, height } = frameInRow(metrics, aspect)
  return { width, maxWidth: '50%', aspectRatio: width / height }
}

/** 一条片子的画面：指着静音播，点一下做事（放大带声音看 / 去预览页看整条）。 */
function FilmFrame({ take, label, onOpen, className, style, children }: {
  take: Pick<GenerationNodeResult, 'type' | 'url' | 'thumbnailUrl'>
  label: string
  onOpen: () => void
  className?: string
  style?: React.CSSProperties
  children?: React.ReactNode
}): JSX.Element {
  const [over, setOver] = React.useState(false)
  const poster = canvasVideoPosterOf(take)
  return (
    <div onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}
      style={style} className={cn('relative shrink-0 overflow-hidden rounded-nomi bg-nomi-ink-10', className)}>
      {poster ? <img src={poster} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
        : <video src={buildVideoPlaybackUrl(take.url!)} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" />}
      {over ? <LoopingClip url={take.url!} /> : <PlayMark large onPicture />}
      {children}
      <WorkbenchButton variant="text" aria-label={label} title={label} onClick={onOpen} className="absolute inset-0 size-full rounded-nomi" />
    </div>
  )
}

/** 他挑过「用新的」的那几条：新的本来就是节点现在这一版，画布上没有东西可改，只记住别再问。 */
const kept = new Set<string>()

/** 下面两张卡各跟着画布变的那一份，压成一个字符串给订阅比对：表没换就不重算。 */
function takeSignature(state: CanvasTables, nodeId: string, memo: { current: SignatureMemo | null }): string {
  return memoSignature(state, nodeId, memo, () => JSON.stringify(selectTakeShot(nodeId, state.nodes, state.edges)))
}
function filmSignature(state: CanvasTables, tracks: TimelineState['tracks'], memo: { current: SignatureMemo | null }): string {
  return memoSignature(state, '', memo, () => JSON.stringify(selectFinishedFilm(state.nodes, state.edges, { tracks })))
}

/** 刚拍好的那一镜。重拍过、他还没挑，就新旧两条摆在一起。 */
export function RemakeTakeCard({ nodeId }: { nodeId: string }): JSX.Element | null {
  const node = useGenerationCanvasStore((state) => selectCanvasNodeById(state, nodeId))
  const memo = React.useRef<SignatureMemo | null>(null)
  const shotKey = useGenerationCanvasStore((state) => takeSignature(state, nodeId, memo))
  const shot = React.useMemo(() => JSON.parse(shotKey) as TakeShot | null, [shotKey])
  return isFinishedTake(node) && shot ? <FinishedTake node={node} shot={shot} /> : null
}

function FinishedTake({ node, shot }: { node: GenerationCanvasNode & { result: GenerationNodeResult }; shot: TakeShot }): JSX.Element {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const nameOf = useModelLabels()
  const tracks = useWorkbenchStore((state) => state.timeline.tracks)
  const say = useWorkbenchStore((state) => state.remakeLauncher)
  const price = useNodesPricePreview(React.useMemo(() => [node.id], [node.id])).items?.[0]
  const [, redraw] = React.useReducer((count: number) => count + 1, 0)
  const [opened, setOpened] = React.useState<AssetRef | null>(null)
  const choice = takeChoice(node, { tracks })
  const nowId = resultIdentity(choice.now)
  const before = choice.inFilm || !kept.has(nowId) ? choice.before : undefined
  const open = (take: GenerationNodeResult) => setOpened(canvasNodeToAssetRefs(node).find((asset) => asset.ownerResultId === resultIdentity(take)) ?? null)

  const facts = nodePointerSummaryFacts(nodeWhenTaken(node, choice.now), nameOf(nodeWhenTaken(node, choice.now)))
  const settled = price && settledPrice(choice.now, price.price)
  const paid = settled && priceInWords([{ vendorKey: price.vendorKey, price: settled }], i18n.language, unit, t)
  const name = t('shotTable.remade.shotNumber', { shot: shot.number })
  const aspect = aspectFromText(facts.aspect)
  const playLabel = t('shotTable.remade.playShot', { shot: shot.number })

  // 他挑完，还有镜没拍就替他接着说一句；都拍了的，助手剪的时候自己会看现在用的是哪一条。
  const goOn = (text: string): void => { if (!choice.inFilm && shot.left > 0) say?.({ text, options: { displayText: text } }) }
  const useNew = (): void => {
    if (choice.inFilm) reconcilePrimaryChange(node.id, choice.now, { selected: undefined })
    else { kept.add(nowId); redraw() }
    goOn(t('shotTable.remade.useNewThenRest', { shot: shot.number }))
  }
  const keepOld = (): void => {
    if (before) useGenerationCanvasStore.getState().setNodeMainResult(node.id, resultIdentity(before))
    goOn(t('shotTable.remade.keepOldThenRest', { shot: shot.number }))
  }

  return (
    <div className="px-2" data-v4-block="remake-take" data-node-id={node.id} data-picking={before ? 'true' : undefined}>
      {before ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            {([[before, choice.inFilm ? t('shotTable.remade.inFilmNow') : t('shotTable.remade.firstTake')], [choice.now, paid ? t('shotTable.remade.newTakePaid', { price: paid }) : t('shotTable.remade.newTake')]] as const).map(([take, caption]) => (
              <figure key={resultIdentity(take)} className="m-0 min-w-0">
                <FilmFrame take={take} label={`${name} · ${caption}`} onOpen={() => open(take)} className="w-full" style={{ aspectRatio: aspect }} />
                <figcaption className="mt-1.5 text-caption leading-[18px] text-nomi-ink-60">{caption}</figcaption>
              </figure>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <WorkbenchButton onClick={keepOld}>{t('shotTable.remade.keepOld')}</WorkbenchButton>
            <WorkbenchButton variant="primary" onClick={useNew}>{choice.inFilm ? t('shotTable.remade.putInFilm') : t('shotTable.remade.useNew')}</WorkbenchButton>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <FilmFrame take={choice.now} label={playLabel} onOpen={() => open(choice.now)} style={besideText(TAKE_FRAME, aspect)} />
          <div className="min-w-0 text-body-sm text-nomi-ink">
            <b className="font-medium">{[name, facts.durationSec ? t('shotTable.remade.seconds', { seconds: Math.round(facts.durationSec * 10) / 10 }) : ''].filter(Boolean).join(' · ')}</b>
            <p className="my-[3px] line-clamp-5 [overflow-wrap:anywhere]">{shot.words.map((words) => t('shotTable.remade.quoted', { words })).join(' / ') || shot.look}</p>
            <small className="block text-caption text-nomi-ink-60">
              {shot.underway ? t('shotTable.remade.takeReady') : [[facts.model, facts.resolution].filter(Boolean).join(' '), paid ? t('shotTable.remade.paid', { price: paid }) : ''].filter(Boolean).join(t('shotTable.remade.clauseJoiner'))}
            </small>
          </div>
        </div>
      )}
      {opened ? <AssetPreviewDialog asset={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  )
}

/** 片子剪好了。没起过名字的项目不拿「未命名项目」当片名。 */
export function RemakeFilmCard({ filmName }: { filmName?: string }): JSX.Element | null {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const tracks = timeline.tracks
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 时间轴换了就要重算，记忆本身不读它。
  const memo = React.useMemo<{ current: SignatureMemo | null }>(() => ({ current: null }), [tracks])
  const filmKey = useGenerationCanvasStore((state) => filmSignature(state, tracks, memo))
  const film = React.useMemo(() => JSON.parse(filmKey) as FinishedFilm | null, [filmKey])
  const aspect = useWorkbenchStore(selectViewedAspect)
  const exporting = isPreviewExportBusy(usePreviewExportState().status)
  if (!film) return null
  const openPreview = (): void => useWorkbenchStore.getState().setWorkspaceMode('preview')
  const play = (): void => {
    openPreview()
    const store = useWorkbenchStore.getState()
    store.setTimelinePlayhead(0)
    if (!store.timelinePlaying) toggleTimelinePlayback()
  }
  const name = filmName?.trim() && !filmName.startsWith(t('runtime.project.untitled')) ? filmName.trim() : t('shotTable.remade.newFilm')
  return (
    <div className="flex items-center gap-3 px-2" data-v4-block="remake-film">
      <FilmFrame take={film.cover} label={t('shotTable.remade.playFilm')} onOpen={play} style={besideText(FILM_FRAME, aspectFromText(aspect))}>
        <span className="absolute bottom-[5px] right-[7px] text-caption tabular-nums text-nomi-media-ink [text-shadow:0_0_3px_var(--nomi-scrim)]">{formatClock(computeTimelineDuration(timeline) / timeline.fps)}</span>
      </FilmFrame>
      <div className="flex min-w-0 flex-col items-start gap-2 text-body-sm text-nomi-ink">
        <b className="line-clamp-2 font-medium [overflow-wrap:anywhere]" title={name}>{name}</b>
        <span className="text-caption text-nomi-ink-60">{t('shotTable.remade.filmFacts', { count: film.shots, aspect })}</span>
        <WorkbenchButton variant="primary" disabled={exporting || !canExportPreviewTimeline(timeline)} onClick={() => { openPreview(); requestExportWhenPreviewOpens([aspect]) }}>
          <IconUpload aria-hidden="true" />{t('shotTable.remade.exportFilm')}
        </WorkbenchButton>
        <WorkbenchButton onClick={() => { openPreview(); focusPreviewTimeline() }}>{t('shotTable.remade.openInEdit')}</WorkbenchButton>
      </div>
    </div>
  )
}
