import { selectIsNodeQueued, useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
// 生成页列表的一张卡（样张板 List，2026-10-08 22:40Z 拍板）：
//   - 定宽 256；画面铺满、不套框，下面一行「镜号 · 时长 ··· 模型」，再下面是提示词（最多两行）；
//   - 还没生成的镜头是「草稿卡」：画面区放提示词文字，不画空图框；生成中 / 失败由画面区自己说话；
//   - 画幅与这份分镜的默认不同才在画面右上角标出来；卡与卡之间没有链接图标，参考关系 = 卡上的参考小图。
// 卡只读画布 store 里的那个节点（投影见 generationListModel.ts）；点开 = 大详情，改东西只在那里。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconCode,
  IconCube,
  IconDownload,
  IconExternalLink,
  IconMovie,
  IconPencil,
  IconPhoto,
  IconRefresh,
  IconScissors,
  IconStack2,
  IconTable,
  IconWorld,
  IconFileText,
} from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton } from '../../../design'
import { reportCanvasFeedback } from '../../generationCanvas/components/canvasFeedback'
import { canRetryNode } from '../../generationCanvas/components/groupGenerate'
import { confirmAndRunNode } from '../../generationCanvas/runner/generationRunController'
import { guardConfirmButtonKey } from '../../generationCanvas/spend/confirmEnter'
import { classifyGenerationError } from '../../observability/classifyError'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import { isProjectImportCancellation, withProjectAction } from '../../project/projectCanvasReadSurface'
import { cn } from '../../../utils/cn'
import { parsePromptSegments, promptReferenceForUrl } from '../../assets/promptMentions'
import { resolveLightweightNodePreview } from '../../generationCanvas/components/canvasNodeLevelOfDetail'
import { currentReferenceMedia } from '../../generationCanvas/nodes/mentionCandidates'
import { sameFlatRecords, useContentStable, useComposerGraph } from '../../generationCanvas/nodes/composerGraphSnapshot'
import { getGenerationNodeExecutionKind, getGenerationNodeLabel } from '../../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { NodeBelowFailureStrip } from '../../generationCanvas/nodes/NodeBelowFailureStrip'
import { ListCardMedia, ListStatusTag } from './GenerationListParts'
import { formatSeconds, readAspect, readDurationSeconds } from './generationListMediaFacts'
import { CARD_MEDIA_HEIGHT } from './generationListSource'
import { shotLabel, type GenerationListCard } from './generationListModel'

const CARD_ACTION_CLASS = 'absolute inset-0 size-full rounded-panel focus-visible:ring-2 focus-visible:ring-nomi-ink enabled:active:scale-100'

function retryNode(nodeId: string): void {
  const projectId = withProjectAction(project => project.binding.projectId) ?? ''
  void confirmAndRunNode(nodeId, { initiator: 'user' }).catch((error: unknown) => {
    if (isProjectImportCancellation(error)) return
    reportCanvasFeedback(classifyGenerationError(describeOpaqueFailure(error)).reason, 'error', {
      projectId, identity: `node:${nodeId}`, reason: 'retry-failed', nodeIds: [nodeId],
    })
  })
}

/** 卡上的参考小图（取代卡间的链接图标）：最多 3 张，其余 +N。 */
function ReferenceThumbs({ nodeIds, size = 20 }: { nodeIds: readonly string[]; size?: number }): JSX.Element | null {
  const { t } = useTranslation()
  const references = useGenerationCanvasStore((state) => nodeIds.map((id) => selectCanvasNodeById(state, id)).filter(Boolean) as GenerationCanvasNode[])
  if (!references.length) return null
  const shown = references.slice(0, 3)
  return (
    <span className="inline-flex shrink-0 items-center -space-x-1" data-list-reference-thumbs>
      {shown.map((node) => {
        const preview = resolveLightweightNodePreview(node)
        const title = node.title || t('generationList.untitled')
        return preview?.kind === 'image'
          ? <img key={node.id} src={preview.src} alt={title} title={title} className="rounded-nomi-sm object-cover ring-2 ring-nomi-paper" style={{ width: size, height: size }} />
          : <span key={node.id} title={title} className="grid place-items-center rounded-nomi-sm bg-nomi-ink-05 text-nomi-ink-40 ring-2 ring-nomi-paper" style={{ width: size, height: size }}><IconPhoto size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden /></span>
      })}
      {references.length > shown.length ? <span className="pl-2 text-micro text-nomi-ink-40">+{references.length - shown.length}</span> : null}
    </span>
  )
}

/**
 * 卡上的提示词：静态文字 + 参考 chip（缩略图 + 「图 N」，编号与画布 / 大详情同一张表 currentReferenceMedia）。
 * 不起编辑器：一屏十几张卡各起一个 tiptap 实例是第一次切到列表慢的主要自有成本之一，卡上只读，用不着。
 */
function CardPrompt({ node, lines }: { node: GenerationCanvasNode; lines: 2 | 3 }): JSX.Element | null {
  const { t } = useTranslation()
  // 只订这张卡读得到的那一小片图（与画布生成框同一个依赖面），内容没变就沿用同一个数组；不在选择器里 JSON.stringify。
  const graph = useComposerGraph(node.id)
  const references = useContentStable(
    React.useMemo(() => currentReferenceMedia(node, graph.nodes, graph.edges), [node, graph]),
    sameFlatRecords,
  )
  const prompt = node.prompt ?? ''
  if (!prompt.trim()) return <p className="m-0 text-caption text-nomi-ink-40">{t('generationList.promptEmpty')}</p>
  const segments = parsePromptSegments(prompt)
  return (
    <p className={cn('m-0 min-w-0 text-body-sm leading-relaxed text-nomi-ink-80', lines === 2 ? 'line-clamp-2' : 'line-clamp-3')} data-card-prompt>
      {segments.map((segment, index) => {
        if (segment.type === 'text') return <React.Fragment key={index}>{segment.value}</React.Fragment>
        const reference = promptReferenceForUrl(segment.url, references)
        const labelKey = reference?.kind === 'video' ? 'assetLibrary.referenceVideoIndexed' : reference?.kind === 'audio' ? 'assetLibrary.referenceAudioIndexed' : 'assetLibrary.referenceImageIndexed'
        return (
          <span key={index} className="mx-0.5 inline-flex h-[18px] items-center gap-1 rounded-nomi-sm bg-nomi-ink-05 px-1 align-[-4px] text-micro text-nomi-ink-80" data-card-prompt-chip>
            {reference?.kind === 'image' || !reference ? <img src={segment.url} alt="" className="size-3.5 rounded-nomi-sm object-cover" /> : null}
            {reference ? t(labelKey, { index: reference.index }) : t('assetLibrary.referenceImage')}
          </span>
        )
      })}
    </p>
  )
}

const TOOL_ICON: Record<string, typeof IconStack2> = {
  clip: IconScissors, director: IconMovie, model3d: IconCube, panorama: IconWorld, whiteboard: IconPencil,
  output: IconDownload, 'agent-artifact': IconCode, shot_table: IconTable, shot: IconFileText,
}

/** 在画布上编辑的工具节点：紧凑卡，点了回画布。 */
function ToolCard({ card, node, onOpenInCanvas }: { card: GenerationListCard; node: GenerationCanvasNode | undefined; onOpenInCanvas: () => void }): JSX.Element {
  const { t } = useTranslation()
  const kindLabel = node ? getGenerationNodeLabel(node.kind) : ''
  const Icon = (node && TOOL_ICON[node.kind]) || IconStack2
  return (
    <article
      data-list-card={card.key}
      data-list-card-kind={node?.kind ?? 'tool'}
      data-list-tool-card
      className="relative flex w-[min(256px,100%)] min-w-0 items-center gap-3 self-start rounded-panel border border-nomi-line bg-nomi-paper p-2.5 transition-colors hover:border-nomi-ink-30"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-nomi-sm bg-nomi-ink text-nomi-paper">
        <Icon size={ICON_TIERS.bar.size} stroke={ICON_TIERS.bar.stroke} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-caption font-semibold text-nomi-ink">{card.title || kindLabel}</div>
        <div className="truncate text-micro text-nomi-ink-60">{kindLabel}</div>
      </div>
      <IconExternalLink size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden />
      <WorkbenchButton
        variant="text" aria-label={t('generationList.openInCanvas')}
        className={CARD_ACTION_CLASS}
        onClick={onOpenInCanvas}
      />
    </article>
  )
}

/** 这张卡是不是「还没生成」的草稿：空闲、没有结果的图 / 视频镜头——画面区放文字。 */
function isDraftNode(node: GenerationCanvasNode | undefined, queued: boolean): boolean {
  if (queued || !node || node.result?.url || (node.status && node.status !== 'idle')) return false
  const execution = getGenerationNodeExecutionKind(node.kind)
  return execution === 'image' || execution === 'video'
}

export function GenerationListCardView({
  card,
  defaultAspect,
  modelLabel,
  onSelect,
  onOpenInCanvas,
  flash = false,
}: {
  card: GenerationListCard
  /** 刚新建 / 导入落下的卡：画面外圈亮一下，告诉创作者「它在这儿」。 */
  flash?: boolean
  /** 这份分镜的默认画幅；卡的画幅与它不同才标角标。 */
  defaultAspect: string | null
  modelLabel: (node: GenerationCanvasNode | undefined) => string
  onSelect: () => void
  onOpenInCanvas: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const node = useGenerationCanvasStore((state) => selectCanvasNodeById(state, card.nodeId))
  const queued = useGenerationQueueStore((state) => selectIsNodeQueued(state, card.nodeId))
  if (card.variant === 'tool') return <ToolCard card={card} node={node} onOpenInCanvas={onOpenInCanvas} />
  const kind = node?.kind ?? 'video'
  const aspect = readAspect(node)
  const odd = aspect && defaultAspect && aspect !== defaultAspect ? aspect : null
  const draft = isDraftNode(node, queued)
  const model = modelLabel(node)
  const duration = node && (getGenerationNodeExecutionKind(node.kind) === 'video' || getGenerationNodeExecutionKind(node.kind) === 'audio') ? readDurationSeconds(node) : null
  const showStatus = queued || card.status && !draft && card.status !== 'done' && card.status !== 'locked'
  const textual = kind === 'text'
  const hasPreview = Boolean(node && resolveLightweightNodePreview(node))
  const retry = Boolean(node && !queued && !hasPreview && canRetryNode(node))
  const showBelowFailure = Boolean(node && !queued && hasPreview && (node.status === 'error' || node.status === 'recoverable'))
  return (
    <article
      data-list-card={card.key}
      data-list-card-kind={draft ? 'draft' : kind}
      className="group relative w-[min(256px,100%)] min-w-0 text-left"
    >
      <WorkbenchButton
        variant="text" data-list-open-detail
        aria-label={`${t('generationList.openDetail')} · ${shotLabel(t, card)}`}
        className={cn(CARD_ACTION_CLASS, 'z-[3]')}
        onClick={onSelect}
      />
      {retry && node ? (
        <WorkbenchButton
          variant="danger" size="xs" iconTier="corner" data-list-retry
          className="absolute left-1/2 z-[4] -translate-x-1/2 gap-1 rounded-nomi-sm text-caption"
          style={{ top: CARD_MEDIA_HEIGHT - 38 }}
          onKeyDown={guardConfirmButtonKey}
          onClick={() => retryNode(node.id)}
        >
          <IconRefresh aria-hidden /> {t('generationCommon.observability.action.retry.main')}
        </WorkbenchButton>
      ) : null}
      <div className={cn('relative rounded-panel transition-shadow group-hover:ring-1 group-hover:ring-nomi-ink-20', flash && 'ring-2 ring-nomi-ink')} data-list-card-flash={flash || undefined}>
        {draft ? (
          <div className="flex flex-col overflow-hidden rounded-panel bg-nomi-ink-05 px-4 py-3.5 ring-1 ring-inset ring-nomi-line-soft" style={{ height: CARD_MEDIA_HEIGHT }} data-list-draft-card>
            {node ? <CardPrompt node={node} lines={3} /> : null}
            <span className="mt-auto text-caption text-nomi-ink-40">{t('generationList.notGenerated')}</span>
          </div>
        ) : (
          <>
            <ListCardMedia node={node} height={CARD_MEDIA_HEIGHT} reserveRetry={retry} kind={kind} fit={odd ? 'contain' : 'cover'} />
            {odd ? <span className="absolute right-1.5 top-1.5 z-[2] rounded-nomi-sm bg-nomi-ink/60 px-1.5 py-0.5 text-micro font-medium tabular-nums text-nomi-paper" data-list-odd-aspect>{odd}</span> : null}
          </>
        )}
      </div>
      <div className="mt-2.5 flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 truncate text-body-sm font-semibold tabular-nums text-nomi-ink">{shotLabel(t, card)}</span>
        {duration ? <span className="shrink-0 text-caption tabular-nums text-nomi-ink-40" data-list-duration>{formatSeconds(duration)}</span> : null}
        {showStatus ? <span className="shrink-0 self-center"><ListStatusTag status={card.status!} queued={queued} /></span> : null}
        <span className="min-w-0 flex-1" aria-hidden />
        {model ? <span className="min-w-0 truncate text-caption text-nomi-ink-40" data-list-card-model>{model}</span> : null}
      </div>
      {showBelowFailure && node ? (
        <div className="relative z-[4]" onClick={(event) => event.stopPropagation()}>
          <NodeBelowFailureStrip node={node} inFlow />
        </div>
      ) : null}
      {!draft && !textual && node ? <div className="mt-1"><CardPrompt node={node} lines={2} /></div> : null}
      {card.referenceNodeIds.length ? <div className="mt-1.5"><ReferenceThumbs nodeIds={card.referenceNodeIds} /></div> : null}
    </article>
  )
}
