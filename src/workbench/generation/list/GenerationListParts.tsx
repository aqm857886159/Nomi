import { generationFailureActions } from '../../observability/generationFailureActions'
import { selectIsNodeQueued, useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { isNodeGenerating } from '../../generationCanvas/store/runRecordHelpers'
// 生成页列表视图的共享零件：状态标签、网格卡片轻量媒体框、「未被引用的素材」条、列表同源新建/导入条与空态。
// 注意：节点真实正文与交互（可编辑富文本、真 `<audio>` 播放/进度与转写 SRT、内联操作条）统一在 `NodeStageSurface`，
// 绝不在本文件手写只读 4 行 TextPreview 或 48 根静态假竖条 AudioStrip（P1）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconFileText,
  IconPhoto,
  IconPlus,
  IconStack2,
  IconVideo,
  IconWaveSine,
} from '@tabler/icons-react'
import { DesignBadge, DesignEmptyState, ICON_TIERS, NomiLoadingMark, WORKBENCH_MENU_TRIGGER_OPEN_CLASS, WorkbenchButton, WorkbenchMenu, type WorkbenchMenuIcon, type WorkbenchMenuNode } from '../../../design'
import { cn } from '../../../utils/cn'
import {
  intentActionLabel,
  intentCardLabel,
  intentIcon,
  intentLabel,
  useCanvasAddIntentAction,
} from '../../generationCanvas/components/canvasAddIntentActions'
import {
  canvasMoreAddSections,
  canvasResidentAddIntents,
  type CanvasAddIntent,
} from '../../generationCanvas/components/canvasToolbarModel'
import { DeferredNodeImage, DeferredNodeVideo } from '../../generationCanvas/nodes/DeferredNodeMedia'
import { resolveLightweightNodePreview } from '../../generationCanvas/components/canvasNodeLevelOfDetail'
import { docToPlainText } from '../../generationCanvas/runner/textGenerationDocument'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode, GenerationNodeKind } from '../../generationCanvas/model/generationCanvasTypes'
import { useCanvasMenuPreferenceStore } from '../../generationCanvas/store/canvasMenuPreferenceStore'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { ShotRowStatus } from '../../creation/storyboard/exec/storyboardRowStatus'

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

function statusTone(status: ShotRowStatus): Tone {
  if (status === 'done' || status === 'locked') return 'success'
  if (status === 'generating') return 'info'
  if (status === 'failed' || status === 'missing-required') return 'danger'
  if (status === 'recoverable' || status === 'anchor-ignored') return 'warning'
  return 'neutral'
}

export function ListStatusTag({ status, queued = false }: { status: ShotRowStatus; queued?: boolean }): JSX.Element {
  const { t } = useTranslation()
  return (
    <DesignBadge size="xs" tone={queued ? 'info' : statusTone(status)} tt="none" fw={500} data-list-status={queued ? 'queued' : status}>
      {queued ? t('generationCommon.observability.progress.queued') : t(`shotTable.status.${status}`)}
    </DesignBadge>
  )
}

function EmptyMedia({ kind }: { kind: string }): JSX.Element {
  const Icon = kind === 'video' ? IconVideo : kind === 'audio' ? IconWaveSine : kind === 'text' ? IconFileText : IconPhoto
  return (
    <div className="grid size-full place-items-center text-nomi-ink-30" data-list-media-empty={kind}>
      <Icon size={ICON_TIERS.empty.size} stroke={ICON_TIERS.empty.stroke} aria-hidden />
    </div>
  )
}

/**
 * 网格卡片轻量画面（只服务 256×144 列表网格卡；大详情一律走同源 `NodeStageSurface`）：
 * 图 / 视频首帧走画布轻量加载队列；声音卡诚实展示配音/转写摘要芯片（不画假静态波形）；文本卡摘要在卡片本体。
 */
export function ListCardMedia({
  node,
  height,
  kind,
  fit = 'cover',
  reserveRetry,
  width,
}: {
  node: GenerationCanvasNode | undefined
  height: number | string
  kind: string
  reserveRetry?: boolean
  fit?: 'cover' | 'contain'
  width?: number
}): JSX.Element {
  const { t } = useTranslation()
  const preview = node ? resolveLightweightNodePreview(node) : null
  const execution = node ? getGenerationNodeExecutionKind(node.kind) : undefined
  const queued = useGenerationQueueStore((state) => Boolean(node && selectIsNodeQueued(state, node.id)))
  const running = isNodeGenerating(node?.status, queued)
  const failed = node?.status === 'error'
  const fitClass = fit === 'cover' ? 'object-cover' : 'object-contain'
  const framed = !preview || fit === 'contain'
  const placeholder = execution === 'text' || execution === 'audio' ? null : running ? 'running' : failed ? 'failed' : null
  const transcriptText = node?.result?.type === 'text' ? (node.result.text || '').trim() : ''
  const textSummary = node && (node.kind === 'text' || execution === 'text')
    ? (docToPlainText(node.contentJson) || node.result?.text || '').trim()
    : ''

  return (
    <div
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-panel',
        framed && (placeholder === 'failed' ? 'bg-nomi-danger-soft' : 'bg-nomi-ink-05'),
      )}
      style={{ height, width }}
      data-list-media-kind={kind}
    >
      {node?.kind === 'text' || execution === 'text' ? (
        <div className="flex size-full flex-col gap-2 p-3.5 text-left" data-list-media="text-summary">
          <p className={cn('m-0 line-clamp-3 whitespace-pre-line text-body-sm leading-relaxed', textSummary ? 'text-nomi-ink-80' : 'text-nomi-ink-40')}>
            {textSummary || t('generationList.textEmpty')}
          </p>
          <span className="mt-auto inline-flex items-center gap-1 text-micro text-nomi-ink-40">
            <IconFileText size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
            {t('generationCommon.textDocument.label')}
          </span>
        </div>
      ) : node && execution === 'audio' ? (
        transcriptText ? (
          <div className="flex size-full flex-col gap-2 p-3.5 text-left" data-list-media="audio-transcript">
            <p className="m-0 flex-1 line-clamp-3 text-body-sm leading-relaxed text-nomi-ink-80">{transcriptText}</p>
            <span className="inline-flex items-center gap-1 text-micro text-nomi-accent">
              <IconFileText size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
              {t('generationCommon.audio.generateSubtitle')}
            </span>
          </div>
        ) : node.result?.url ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 px-4 text-center" data-list-media="audio-ready">
            <span className="grid size-10 place-items-center rounded-full bg-nomi-ink text-nomi-paper">
              <IconWaveSine size={ICON_TIERS.bar.size} stroke={ICON_TIERS.bar.stroke} aria-hidden />
            </span>
            <span className="max-w-full truncate text-caption text-nomi-ink-60">{node.title || t('generationCommon.audio.title')}</span>
          </div>
        ) : (
          <EmptyMedia kind="audio" />
        )
      ) : preview?.kind === 'image' ? (
        <DeferredNodeImage src={preview.src} alt="" className={cn('absolute inset-0 size-full', fitClass)} />
      ) : preview?.kind === 'video' ? (
        <DeferredNodeVideo src={preview.src} className={cn('absolute inset-0 size-full', fitClass)} crossOrigin="use-credentials" muted playsInline preload="metadata" controls={false} />
      ) : placeholder ? null : (
        <EmptyMedia kind={execution ?? kind} />
      )}
      {placeholder === 'running' ? (
        <span className={cn('absolute inset-0 z-[1] grid place-items-center text-nomi-ink-60', preview && 'bg-nomi-paper/50')} data-list-media-running>
          {queued ? t('generationCommon.observability.progress.queued') : <NomiLoadingMark size={ICON_TIERS.empty.size} label={t('generationList.generating')} />}
        </span>
      ) : null}
      {placeholder === 'failed' ? (
        <span className={cn('absolute inset-0 z-[1] flex flex-col items-center justify-center gap-1.5 px-4 text-center text-nomi-danger', preview && 'bg-nomi-paper/90', reserveRetry && 'pb-8')} data-list-media-failed>
          <IconAlertTriangle size={ICON_TIERS.empty.size} stroke={ICON_TIERS.empty.stroke} aria-hidden />
          {node?.error ? <span className="line-clamp-2 text-caption">{generationFailureActions(node.error, node.runs?.[0]).reason}</span> : null}
        </span>
      ) : null}
    </div>
  )
}

/** 没有任何卡引用的素材：收在未分组末尾一条，上传的东西不会凭空消失。 */
export function UnreferencedAssetStrip({ nodeIds, onOpen }: { nodeIds: readonly string[]; onOpen: (nodeId: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const assets = useGenerationCanvasStore((state) =>
    nodeIds.map((id) => selectCanvasNodeById(state, id)).filter(Boolean) as GenerationCanvasNode[],
  )
  if (!assets.length) return null
  return (
    <div className="mt-1 rounded-panel border border-dashed border-nomi-line px-3 py-2" data-list-unreferenced-assets>
      <div className="mb-1.5 text-micro font-medium text-nomi-ink-60">{t('generationList.unreferencedAssets')} · {assets.length}</div>
      <div className="flex flex-wrap gap-2">
        {assets.map((node) => {
          const preview = resolveLightweightNodePreview(node)
          return (
            <WorkbenchButton
              key={node.id}
              size="sm"
              onClick={() => onOpen(node.id)}
              className="h-auto max-w-[12rem] gap-1.5 rounded-nomi-sm border-nomi-line bg-nomi-paper p-1 pr-2 text-caption font-normal text-nomi-ink-80 hover:border-nomi-ink-30"
              data-list-unreferenced-asset={node.id}
            >
              {preview?.kind === 'image'
                ? <img src={preview.src} alt="" className="size-7 shrink-0 rounded-nomi-sm object-cover" />
                : <IconPhoto className="mx-1.5 text-nomi-ink-40" />}
              <span className="truncate">{node.title || t('generationList.untitled')}</span>
            </WorkbenchButton>
          )
        })}
      </div>
    </div>
  )
}

const DEFAULT_INSERTION_ORIGIN = (): { x: number; y: number } => ({ x: 120, y: 120 })

/**
 * 列表视图直接新建节点 / 导入素材（B1 拍板）：复用画布 `canvasToolbarModel` 同一张意图表与 `useCanvasAddIntentAction`，零并行创建逻辑。
 * - 有卡片：首个分区标题行右侧**一颗**「+ 新建」菜单钮（`ListCreateMenuButton`）；菜单由真触发钮点开，默认左缘与按钮左缘对齐
 *   （`align="start"`、自然内容宽度、默认 `gap=6`），与全站 `WorkbenchMenu` 几何一致；
 * - 空列表：居中起步卡（`ListCreateBar`）。
 */
function useListCreateIntents(onCreatedNode?: (created: { id: string; kind: GenerationNodeKind }) => void) {
  const activeCategoryId = useWorkbenchStore((state) => state.activeCategoryId) || 'shots'
  const preference = useCanvasMenuPreferenceStore((state) => state.preference)
  const addIntent = useCanvasAddIntentAction({ getInsertionPosition: DEFAULT_INSERTION_ORIGIN, categoryId: activeCategoryId, onCreatedNode })
  const resident = canvasResidentAddIntents(preference)
  return {
    addIntent,
    preference,
    // 「剪辑」是画布工具节点，列表里只能落一张指路卡，所以和更多工具一起放进「在画布里编辑」。
    generate: resident.filter((intent) => intent.kind !== null && intent.id !== 'clip'),
    importIntent: resident.find((intent) => intent.kind === null),
    clip: resident.find((intent) => intent.id === 'clip'),
  }
}

export function ListCreateMenuButton({
  align = 'start',
  onCreatedNode,
}: {
  /** 分镜/分组首行有右侧「生成全部」兜位时走默认 `start` 左缘对齐；仅「未分组」首行贴右缘时传 `end` 防撞屏边。 */
  align?: 'start' | 'end'
  onCreatedNode?: (created: { id: string; kind: GenerationNodeKind }) => void
}): JSX.Element {
  const { t } = useTranslation()
  const { addIntent, preference, generate, importIntent, clip } = useListCreateIntents(onCreatedNode)

  const items = React.useMemo<WorkbenchMenuNode[]>(() => {
    const action = (intent: CanvasAddIntent, extra: { trailing?: string } = {}): WorkbenchMenuNode => ({
      id: `list-create-${intent.id}`,
      label: intentLabel(intent, t),
      icon: intentIcon(intent) as unknown as WorkbenchMenuIcon,
      dataAttributes: { 'data-add-intent': intent.id },
      // 导入走文件选择器：必须在同一个用户手势里同步 .click()，所以这里不让菜单抢先关闭。
      ...(intent.kind === null ? { closeOnSelect: false } : {}),
      ...extra,
      onSelect: () => addIntent.run(intent),
    })
    const canvasTools = [...(clip ? [clip] : []), ...canvasMoreAddSections(preference).flatMap((section) => section.intents)]
    return [
      ...generate.map((intent) => action(intent)),
      ...(importIntent ? [{ kind: 'separator' as const, id: 'list-create-sep-import' }, action(importIntent, { trailing: t('generationList.createMenu.importHint') })] : []),
      ...(canvasTools.length
        ? [
            { kind: 'separator' as const, id: 'list-create-sep-canvas' },
            { kind: 'group' as const, id: 'list-create-canvas', label: t('generationList.createMenu.canvasGroup'), items: canvasTools.map((intent) => action(intent)) },
          ]
        : []),
    ]
  }, [addIntent, clip, generate, importIntent, preference, t])

  return (
    <>
      {addIntent.pickerInput}
      <WorkbenchMenu
        trigger={(
          <WorkbenchButton
            size="sm"
            variant="default"
            chevron
            data-list-create-bar="menu"
            data-list-create-align={align}
            data-board="list.create-menu"
            className={WORKBENCH_MENU_TRIGGER_OPEN_CLASS}
          >
            <IconPlus aria-hidden />
            {t('generationList.create')}
          </WorkbenchButton>
        )}
        align={align}
        items={items}
        ariaLabel={t('generationList.createBarAria')}
      />
    </>
  )
}

function ListCreateBar({
  onCreatedNode,
}: {
  onCreatedNode?: (created: { id: string; kind: GenerationNodeKind }) => void
}): JSX.Element {
  const { t } = useTranslation()
  const { addIntent, generate, importIntent } = useListCreateIntents(onCreatedNode)
  const tileClass = 'h-16 w-[68px] flex-col gap-1.5 rounded-nomi px-0 text-caption font-normal text-nomi-ink-80 [&>svg]:size-5'
  return (
    <div className="flex max-w-[34rem] flex-wrap items-center justify-center gap-2" role="toolbar" aria-label={t('generationList.createBarAria')} data-list-create-bar="empty" data-board="list.create-menu">
      {addIntent.pickerInput}
      {[...generate, ...(importIntent ? [importIntent] : [])].map((intent) => {
        const Icon = intentIcon(intent)
        return (
          <WorkbenchButton
            key={intent.id}
            data-add-intent={intent.id}
            className={tileClass}
            aria-label={intentActionLabel(intent, t)}
            onClick={() => addIntent.run(intent)}
          >
            <Icon />
            <span>{intentCardLabel(intent, t)}</span>
          </WorkbenchButton>
        )
      })}
    </div>
  )
}

export function GenerationListEmpty({
  onBackToCanvas,
  onCreatedNode,
}: {
  onBackToCanvas: () => void
  onCreatedNode?: (created: { id: string; kind: GenerationNodeKind }) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid h-full min-h-[320px] place-items-center" data-list-empty>
      <DesignEmptyState
        density="inline"
        icon={<span className="grid size-12 place-items-center rounded-full bg-nomi-ink-05 text-nomi-ink-60"><IconStack2 size={ICON_TIERS.empty.size} stroke={ICON_TIERS.empty.stroke} aria-hidden /></span>}
        title={t('generationList.empty')}
        action={(
          <div className="grid justify-items-center gap-3">
            <ListCreateBar onCreatedNode={onCreatedNode} />
            <WorkbenchButton size="sm" variant="default" onClick={onBackToCanvas}>{t('generationList.backToCanvas')}</WorkbenchButton>
          </div>
        )}
      />
    </div>
  )
}
