import { userFailureText } from '../observability/userText'
import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconPencil, IconPlayerPlayFilled, IconRoute, IconStar, IconStarFilled, IconUpload, IconX } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import {
  DecisionBar,
  DesignEmptyState,
  DesignModal,
  DesignSearchInput,
  WorkbenchButton,
  WorkbenchIconButton,
} from '../../design'
import { LibraryFilterReset } from './LibraryDiscoveryToolbar'
import { notify } from '../../ui/notificationPolicy'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { rewriteCanvasWorkflowTemplateAssetUrls, type CanvasWorkflowTemplate } from '../generationCanvas/plugins/canvasWorkflowTemplates'
import { isProjectExecutionContextCurrent, withProjectAction } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { materializeProjectFile } from '../assets/assetLibraryMaterialize'
import {
  applyStarterFlowToCanvas,
  deriveUserWorkflowPreviewStrip,
  parseImportedWorkflowJson,
  STARTER_WORKFLOW_FLOWS,
  type StarterWorkflowSpec,
  type WorkflowPreviewStrip,
  type WorkflowPreviewThumb,
} from './libraryStarterFlows'
import {
  deleteWorkflowLibraryEntry,
  markWorkflowLibraryEntryUsed,
  readWorkflowLibrary,
  saveWorkflowToLibrary,
  searchWorkflowLibrary,
  updateWorkflowLibraryEntry,
  WORKFLOW_LIBRARY_UPDATED_EVENT,
  type WorkflowLibraryEntry,
} from './workflowLibrary'
import { resolveNodeVisualSize } from '../generationCanvas/nodes/nodeSizing'

type WorkflowLibraryContentProps = {
  projectId: string | null
  compact?: boolean
  showHeader?: boolean
  /** 宿主抽屉标题行插槽（用于放置右上导入流程图标）。 */
  toolbarHost?: HTMLElement | null
}

type WorkflowFilter = 'all' | 'recent' | 'favorites'

const FILTERS: WorkflowFilter[] = ['all', 'recent', 'favorites']

function insertionPosition(): { x: number; y: number } {
  const nodes = useGenerationCanvasStore.getState().nodes
  if (!nodes.length) return { x: 120, y: 120 }
  const right = Math.max(...nodes.map((node) => node.position.x + resolveNodeVisualSize(node).width))
  const top = Math.min(...nodes.map((node) => node.position.y))
  return { x: Math.round(right + 80), y: Math.max(80, Math.round(top)) }
}

/**
 * 工作流模板里的素材落进目标项目：逐文件走素材库材料化的同一个判定（本项目原样、别的项目复制、
 * 缺复制通道或复制品不对算失败），这里只把复制品地址换进模板。
 */
async function materializeWorkflowAssets(
  template: CanvasWorkflowTemplate,
  targetProjectId: string,
): Promise<{ template: CanvasWorkflowTemplate; failed: number }> {
  const assets = template.assets || []
  if (!assets.length) return { template, failed: 0 }
  const urlBySource = new Map<string, string>()
  let failed = 0
  // 串行：同名文件并发复制会在目标桶里抢同一个去重文件名。
  for (const asset of assets) {
    const placed = await materializeProjectFile({ projectId: asset.sourceProjectId, relativePath: asset.relativePath }, targetProjectId)
    if (placed.kind === 'copied') urlBySource.set(asset.sourceUrl, placed.url)
    else if (placed.kind === 'failed') failed += 1
  }
  return { template: rewriteCanvasWorkflowTemplateAssetUrls(template, urlBySource), failed }
}

function formatSavedSubtitle(
  entry: WorkflowLibraryEntry,
  t: (key: string, options?: Record<string, unknown>) => string,
  fallback: string,
): string {
  const timestamp = entry.updatedAt || entry.createdAt
  if (!timestamp || !Number.isFinite(timestamp)) return fallback
  const days = Math.floor((Date.now() - timestamp) / 86_400_000)
  if (days <= 0) return t('libraries.workflow.savedToday')
  if (days === 1) return t('libraries.workflow.savedYesterday')
  if (days < 30) return t('libraries.workflow.savedDaysAgo', { count: days })
  return fallback
}

function StripThumb({ thumb }: { thumb: WorkflowPreviewThumb }): JSX.Element {
  const [failed, setFailed] = React.useState(false)
  if (failed) {
    return <span className="block h-[50px] w-[40px] shrink-0 rounded-nomi-sm bg-nomi-ink-05 ring-1 ring-inset ring-nomi-line-soft" aria-hidden="true" />
  }
  return (
    <span className="relative block h-[50px] w-[40px] shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05 ring-1 ring-inset ring-nomi-line-soft">
      <img
        src={thumb.src}
        alt=""
        loading="lazy"
        decoding="async"
        className="block size-full object-cover"
        onError={() => setFailed(true)}
      />
      {thumb.playBadge ? (
        <span className="pointer-events-none absolute inset-0 grid place-items-center bg-black/20 text-nomi-media-ink" aria-hidden="true">
          <IconPlayerPlayFilled size={13} />
        </span>
      ) : null}
    </span>
  )
}

function WorkflowBeforeAfterStrip({ strip }: { strip: WorkflowPreviewStrip }): JSX.Element {
  return (
    <div className="flex items-center gap-1.5 overflow-hidden" data-workflow-preview-strip>
      <div className="flex items-center gap-1">
        {strip.inputs.map((thumb, index) => <StripThumb key={`in-${index}-${thumb.src}`} thumb={thumb} />)}
      </div>
      {strip.outputs.length > 0 ? (
        <>
          <IconArrowRight size={13} stroke={1.7} className="shrink-0 text-nomi-ink-40" aria-hidden="true" />
          <div className="flex items-center gap-1">
            {strip.outputs.map((thumb, index) => <StripThumb key={`out-${index}-${thumb.src}`} thumb={thumb} />)}
          </div>
        </>
      ) : null}
    </div>
  )
}

function WorkflowFallbackGraph({ entry }: { entry: WorkflowLibraryEntry }): JSX.Element {
  const nodes = (entry.template.nodes ?? []).slice(0, 4)
  const points = nodes.map((_, index) => ({ x: 12 + (index % 2) * 26, y: 12 + Math.floor(index / 2) * 20 }))
  return (
    <div className="grid h-[50px] w-16 shrink-0 place-items-center rounded-nomi-sm border border-nomi-line-soft bg-nomi-accent-soft text-nomi-accent" aria-hidden="true">
      <svg viewBox="0 0 64 44" className="h-9 w-14" fill="none">
        {points.slice(1).map((point, index) => <path key={`edge-${index}`} d={`M${points[index]?.x || 0} ${points[index]?.y || 0} L${point.x} ${point.y}`} stroke="currentColor" strokeWidth="1.5" opacity=".55" />)}
        {points.map((point, index) => <rect key={`node-${index}`} x={point.x - 5} y={point.y - 4} width="10" height="8" rx="2" fill="currentColor" opacity={index === 0 ? 0.9 : 0.65} />)}
      </svg>
    </div>
  )
}

function StarterWorkflowCard({
  starter,
  disabled,
  onSelect,
}: {
  starter: StarterWorkflowSpec
  disabled: boolean
  onSelect: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const title = t(starter.titleKey)
  const subtitle = t(starter.subtitleKey)
  return (
    <article
      data-workflow-card={starter.id}
      data-starter-flow={starter.id}
      data-board="flows-drawer.starter-card"
      className="rounded-nomi border border-nomi-line-soft bg-nomi-paper transition-colors hover:border-nomi-ink-40"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className="flex w-full cursor-pointer flex-col gap-2 rounded-nomi border-0 bg-transparent p-3 text-left text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink disabled:cursor-wait disabled:opacity-60"
      >
        <WorkflowBeforeAfterStrip strip={starter.strip} />
        <div className="min-w-0">
          <h3 className="m-0 truncate text-body-sm font-semibold text-nomi-ink" title={title}>{title}</h3>
          <p className="m-0 mt-0.5 truncate text-caption text-nomi-ink-60" title={subtitle}>{subtitle}</p>
        </div>
      </button>
    </article>
  )
}

function WorkflowCard({
  entry,
  onCopy,
  disabled,
  onToggleFavorite,
  onEdit,
  onDelete,
}: {
  entry: WorkflowLibraryEntry
  onCopy: () => void
  disabled: boolean
  onToggleFavorite: () => void
  onEdit: () => void
  onDelete: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const source = t('libraries.workflow.source', { name: entry.sourceProjectName || t('libraries.workflow.unknownSource') })
  const subtitle = formatSavedSubtitle(entry, t, source)
  const strip = React.useMemo(() => deriveUserWorkflowPreviewStrip(entry.template), [entry.template])
  const hasImages = strip.inputs.length > 0 || strip.outputs.length > 0
  return (
    <article
      data-workflow-card={entry.id}
      data-board="flows-drawer.user-card"
      className="group relative rounded-nomi border border-nomi-line-soft bg-nomi-paper transition-colors hover:border-nomi-ink-40"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onCopy}
        className="flex w-full cursor-pointer flex-col gap-2 rounded-nomi border-0 bg-transparent p-3 text-left text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink disabled:cursor-wait disabled:opacity-60"
      >
        {hasImages ? <WorkflowBeforeAfterStrip strip={strip} /> : <WorkflowFallbackGraph entry={entry} />}
        <div className="min-w-0 pr-16">
          <h3 className="m-0 truncate text-body-sm font-semibold text-nomi-ink" title={entry.name}>{entry.name}</h3>
          <span className="mt-0.5 block truncate text-caption text-nomi-ink-60" title={source}>{subtitle}</span>
        </div>
      </button>
      <div className="absolute bottom-2.5 right-2 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <WorkbenchIconButton
          size="sm"
          className={cn('size-6 shrink-0', entry.favorite && 'text-nomi-accent')}
          icon={entry.favorite ? <IconStarFilled /> : <IconStar />}
          label={entry.favorite ? t('libraries.workflow.unfavorite') : t('libraries.workflow.favorite')}
          onClick={onToggleFavorite}
        />
        <WorkbenchIconButton
          size="sm"
          className="size-6 shrink-0"
          icon={<IconPencil />}
          label={t('libraries.workflow.edit')}
          onClick={onEdit}
        />
        <WorkbenchButton
          variant="text"
          size="xs"
          iconTier="corner"
          className="size-6 shrink-0"
          aria-label={t('libraries.workflow.deleteAria', { name: entry.name })}
          onClick={onDelete}
        >
          <IconX aria-hidden="true" />
        </WorkbenchButton>
      </div>
    </article>
  )
}

function WorkflowEditDialog({
  entry,
  onClose,
}: {
  entry: WorkflowLibraryEntry
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [name, setName] = React.useState(entry.name)
  const [description, setDescription] = React.useState(entry.description)
  const [tags, setTags] = React.useState(entry.tags.join(', '))
  const [error, setError] = React.useState<string | null>(null)

  const save = () => {
    const nextName = name.trim()
    if (!nextName) {
      setError(t('libraries.workflow.invalidName'))
      return
    }
    updateWorkflowLibraryEntry(entry.id, {
      name: nextName,
      description,
      tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    })
    onClose()
  }

  const inputClass = cn(
    'w-full rounded-nomi-sm border border-nomi-line bg-nomi-paper px-3 py-2 text-body-sm text-nomi-ink',
    'placeholder:text-nomi-ink-40 focus:border-nomi-ink-40 focus:outline-none',
  )

  return (
    <DesignModal opened onClose={onClose} title={t('libraries.workflow.editTitle')} centered size="md">
      <div className="grid gap-3">
        <input
          className={inputClass}
          value={name}
          maxLength={80}
          placeholder={t('libraries.workflow.namePlaceholder')}
          aria-label={t('libraries.workflow.namePlaceholder')}
          onChange={(event) => { setName(event.target.value); setError(null) }}
        />
        <textarea
          className={cn(inputClass, 'min-h-20 resize-y leading-relaxed')}
          value={description}
          maxLength={240}
          placeholder={t('libraries.workflow.descriptionPlaceholder')}
          aria-label={t('libraries.workflow.descriptionPlaceholder')}
          onChange={(event) => setDescription(event.target.value)}
        />
        <input
          className={inputClass}
          value={tags}
          maxLength={160}
          placeholder={t('libraries.workflow.tagsPlaceholder')}
          aria-label={t('libraries.workflow.tagsPlaceholder')}
          onChange={(event) => setTags(event.target.value)}
        />
        {error ? <p className="m-0 text-micro text-nomi-danger">{error}</p> : null}
        <DecisionBar
          className="pt-1"
          cancelLabel={t('libraries.workflow.cancel')}
          onCancel={onClose}
          primaryLabel={t('libraries.workflow.save')}
          onPrimary={save}
        />
      </div>
    </DesignModal>
  )
}

export function WorkflowLibraryContent({ projectId, compact = false, showHeader = true, toolbarHost = null }: WorkflowLibraryContentProps): JSX.Element {
  const { t } = useTranslation()
  const [entries, setEntries] = React.useState<WorkflowLibraryEntry[]>(() => readWorkflowLibrary())
  const [query, setQuery] = React.useState('')
  const [filter, setFilter] = React.useState<WorkflowFilter>('all')
  const [editingEntry, setEditingEntry] = React.useState<WorkflowLibraryEntry | null>(null)
  const [copyingId, setCopyingId] = React.useState<string | null>(null)
  const [feedback, setFeedback] = React.useState<{ projectId: string | null | undefined; message: string } | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const report = React.useCallback(
    (entryId: string, message: string) => notify({
      identity: `workflow:${projectId}:${entryId}`,
      reason: 'copy',
      level: 'inline',
      message,
      present: (value) => setFeedback({ projectId, message: value }),
    }),
    [projectId],
  )

  const refresh = React.useCallback(() => {
    const next = readWorkflowLibrary()
    setEntries(next)
    if (compact && !next.length) {
      setQuery('')
      setFilter('all')
    }
  }, [compact])
  React.useEffect(() => {
    window.addEventListener(WORKFLOW_LIBRARY_UPDATED_EVENT, refresh)
    return () => window.removeEventListener(WORKFLOW_LIBRARY_UPDATED_EVENT, refresh)
  }, [refresh])

  const hasMine = entries.length > 0
  const showSearchAndFilters = !compact || hasMine
  const trimmedQuery = showSearchAndFilters ? query.trim().toLocaleLowerCase() : ''
  const visibleEntries = React.useMemo(
    () => searchWorkflowLibrary(entries, { query, filter }),
    [entries, filter, query],
  )
  const visibleStarters = React.useMemo(() => {
    if (filter !== 'all') return []
    if (!trimmedQuery) return STARTER_WORKFLOW_FLOWS
    return STARTER_WORKFLOW_FLOWS.filter((starter) => (
      `${t(starter.titleKey)}\n${t(starter.subtitleKey)}`.toLocaleLowerCase().includes(trimmedQuery)
    ))
  }, [filter, trimmedQuery, t])

  const copyToCanvas = React.useCallback(async (entry: WorkflowLibraryEntry) => {
    // 复制动作起点签发原项目：素材物化进它，画布实例化前复验（换项目 = 取消，不落进新项目）。
    const project = withProjectAction((issued) => issued)
    if (!projectId || !project || project.binding.projectId !== projectId) {
      report(entry.id, t('libraries.workflow.unavailable'))
      return
    }
    if (copyingId) return
    setFeedback(null)
    setCopyingId(entry.id)
    try {
      const materialized = await materializeWorkflowAssets(entry.template, projectId)
      if (!isProjectExecutionContextCurrent(project)) return
      const created = useGenerationCanvasStore.getState().instantiateWorkflowTemplateSnapshot(materialized.template, insertionPosition())
      if (!created.length) return
      const workbench = useWorkbenchStore.getState()
      if (workbench.workspaceMode !== 'generation') workbench.setWorkspaceMode('generation')
      markWorkflowLibraryEntryUsed(entry.id)
      if (materialized.failed) report(entry.id, t('libraries.workflow.assetCopyFailed'))
    } catch (error) {
      if (!isProjectExecutionContextCurrent(project)) return
      report(entry.id, userFailureText('libraries.workflow.addFailed', error))
    } finally {
      setCopyingId(null)
    }
  }, [copyingId, projectId, report, t])

  const applyStarter = React.useCallback(async (starter: StarterWorkflowSpec) => {
    const project = withProjectAction((issued) => issued)
    if (!projectId || !project || project.binding.projectId !== projectId) {
      report(starter.id, t('libraries.workflow.unavailable'))
      return
    }
    if (copyingId) return
    setFeedback(null)
    setCopyingId(starter.id)
    try {
      await applyStarterFlowToCanvas(starter.id, project, insertionPosition(), t)
    } catch (error) {
      if (!isProjectExecutionContextCurrent(project)) return
      report(starter.id, userFailureText('libraries.workflow.addFailed', error))
    } finally {
      setCopyingId(null)
    }
  }, [copyingId, projectId, report, t])

  const handleImportFile = React.useCallback(async (file: File) => {
    setFeedback(null)
    try {
      const parsed = parseImportedWorkflowJson(await file.text())
      if (!parsed.ok) {
        report('import', t('libraries.workflow.importInvalid'))
        return
      }
      const saved = saveWorkflowToLibrary({
        template: parsed.template,
        name: parsed.name,
        description: parsed.description,
        tags: parsed.tags,
      })
      if (!saved) {
        report('import', t('libraries.workflow.importInvalid'))
        return
      }
      setQuery('')
      setFilter('all')
    } catch {
      report('import', t('libraries.workflow.importInvalid'))
    }
  }, [report, t])

  const toggleFavorite = React.useCallback((entry: WorkflowLibraryEntry) => {
    updateWorkflowLibraryEntry(entry.id, { favorite: !entry.favorite })
  }, [])

  const remove = React.useCallback((entry: WorkflowLibraryEntry) => {
    deleteWorkflowLibraryEntry(entry.id)
  }, [])

  const importButton = (
    <WorkbenchIconButton
      size="sm"
      icon={<IconUpload />}
      label={t('libraries.workflow.importAria')}
      onClick={() => fileInputRef.current?.click()}
      data-workflow-import
    />
  )

  const showSectionHeadings = hasMine
  const nothingMatched = showSearchAndFilters && visibleEntries.length === 0 && visibleStarters.length === 0

  return (
    <div
      className={cn('flex min-h-0 flex-1 flex-col', compact ? 'text-body-sm' : 'text-body')}
      data-board={compact ? 'flows-drawer.panel' : undefined}
    >
      {toolbarHost ? createPortal(importButton, toolbarHost) : null}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void handleImportFile(file)
          event.target.value = ''
        }}
      />
      {showHeader ? (
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-nomi-line-soft px-3">
          <h2 className="m-0 min-w-0 flex-1 truncate text-body-sm font-bold">{t('libraries.workflow.title')}</h2>
          {!toolbarHost ? importButton : null}
        </header>
      ) : null}
      {showSearchAndFilters ? (
        <div className={cn('grid gap-2', compact ? 'px-3 pb-2.5 pt-1' : 'px-5 py-4')}>
          <DesignSearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('libraries.workflow.searchPlaceholder')}
            ariaLabel={t('libraries.workflow.searchAria')}
          />
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={t('libraries.workflow.title')}>
            {FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={filter === value}
                className={cn(
                  'rounded-nomi-sm border-0 px-2 py-1 text-caption transition-colors',
                  filter === value ? 'bg-nomi-ink text-nomi-paper' : 'bg-transparent text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink',
                )}
                onClick={() => setFilter(value)}
              >
                {t(`libraries.workflow.${value}`)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {feedback?.projectId === projectId && feedback.message ? <p role="alert" className="m-0 px-3 py-1 text-caption text-nomi-danger">{feedback.message}</p> : null}
      <div className={cn('min-h-0 flex-1 overflow-y-auto', compact ? 'px-3 pb-3 pt-1' : 'px-5 pb-5')}>
        {!projectId ? (
          <DesignEmptyState density="inline" icon={<IconRoute size={28} className="text-nomi-ink-30" />} title={t('libraries.workflow.unavailable')} />
        ) : nothingMatched ? (
          <DesignEmptyState
            density="inline"
            icon={<IconRoute size={28} className="text-nomi-ink-30" />}
            title={t('libraries.workflow.noMatch')}
            action={<LibraryFilterReset setQuery={setQuery} resetFilters={() => setFilter('all')} />}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {visibleEntries.length > 0 ? (
              <section className="grid gap-2.5" data-workflow-section="mine">
                {showSectionHeadings ? <h3 className="m-0 px-0.5 text-caption font-semibold text-nomi-ink">{t('libraries.workflow.mineSection')}</h3> : null}
                {visibleEntries.map((entry) => (
                  <WorkflowCard
                    key={entry.id}
                    entry={entry}
                    onCopy={() => { void copyToCanvas(entry) }}
                    disabled={Boolean(copyingId)}
                    onToggleFavorite={() => toggleFavorite(entry)}
                    onEdit={() => setEditingEntry(entry)}
                    onDelete={() => remove(entry)}
                  />
                ))}
              </section>
            ) : null}
            {visibleStarters.length > 0 ? (
              <section className="grid gap-2.5" data-workflow-section="starters">
                {showSectionHeadings ? <h3 className="m-0 px-0.5 text-caption font-semibold text-nomi-ink">{t('libraries.workflow.readyMadeSection')}</h3> : null}
                {visibleStarters.map((starter) => (
                  <StarterWorkflowCard
                    key={starter.id}
                    starter={starter}
                    disabled={Boolean(copyingId)}
                    onSelect={() => { void applyStarter(starter) }}
                  />
                ))}
              </section>
            ) : null}
          </div>
        )}
      </div>
      {editingEntry ? <WorkflowEditDialog entry={editingEntry} onClose={() => setEditingEntry(null)} /> : null}
    </div>
  )
}
