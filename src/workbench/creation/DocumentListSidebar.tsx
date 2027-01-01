import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconCopy,
  IconMovie,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react'
import { confirmDialog, WORKBENCH_MENU_TRIGGER_OPEN_CLASS, WorkbenchContextMenu, WorkbenchIconButton, type WorkbenchMenuNode } from '../../design'
import { showUndoToast } from '../../utils/showUndoToast'
import { cn } from '../../utils/cn'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { stopUnsentShotsOf } from '../generationCanvas/runner/stopRemovedCards'
import { useWorkbenchStore } from '../workbenchStore'
import type { StoryboardDesign, WorkbenchDocument } from '../workbenchTypes'
import {
  deriveDesignShotPreview,
  deriveDocumentExcerpt,
  deriveStoryboardRowStatus,
  isDocsDrawerBlankProject,
  isUntouchedStarterStoryboard,
  resolveDocsDrawerActiveStoryboardId,
  visibleDocStoryboardDesigns,
} from './creationDocsDrawerModel'
import { requestCreationEditorFocus } from './creationEditorFocus'
import { isImeComposing, isShortcutTextTarget } from '../../design/textEntry'

type EditingTarget = { kind: 'document' | 'storyboard'; id: string } | null

/** 资源右键菜单的皮肤（文稿卡与分镜方案行共用；行本身是触发器，菜单开着时行带打开态）。 */
const RESOURCE_MENU_SKIN = {
  className: 'min-w-[176px] rounded-nomi-sm py-1 px-0 gap-0',
  itemClassName: 'min-h-0 rounded-none px-2.5 py-1.5 text-nomi-ink-80',
  separatorClassName: 'my-0.5 mx-0',
} as const

/**
 * 行内动作：≤3 个就直接摆图标（带 hover 名字），不藏进「⋯」（设计系统 §1.8 规则 2 补充）。
 * 文稿卡平时保持静谧（仅悬停/聚焦露出），与图 12 一致；右键菜单保留原项，两处走同一组处理函数。
 */
function RowActions({
  kind,
  id,
  active,
  placement = 'center',
  deleteDisabledReason,
  starterStoryboardId,
  onAddStoryboard,
  onRename,
  onDuplicate,
  onDelete,
  hoverGroup,
}: {
  kind: 'document' | 'storyboard'
  id: string
  active: boolean
  placement?: 'center' | 'top'
  deleteDisabledReason?: string
  starterStoryboardId?: string
  onAddStoryboard?: () => void
  onRename: () => void
  onDuplicate?: () => void
  onDelete: () => void
  hoverGroup: string
}): JSX.Element {
  const { t } = useTranslation()
  const stop = (event: React.SyntheticEvent) => event.stopPropagation()
  return (
    <div
      className={cn(
        'absolute z-[1] flex items-center rounded-nomi-sm bg-[inherit] opacity-0',
        placement === 'top' ? 'right-2 top-2' : 'right-1 top-1/2 -translate-y-1/2',
        hoverGroup,
        active && 'opacity-100',
      )}
      data-resource-actions={kind}
      onPointerDown={stop}
    >
      {onAddStoryboard ? (
        <WorkbenchIconButton
          size="sm"
          className="size-6"
          icon={<IconMovie />}
          label={t('creationAi.documentList.newStoryboard')}
          data-add-storyboard={id}
          data-starter-storyboard-id={starterStoryboardId}
          data-resource-action="new-storyboard"
          data-resource-target={id}
          onClick={(event) => { event.stopPropagation(); onAddStoryboard() }}
        />
      ) : null}
      <WorkbenchIconButton
        size="sm"
        className="size-6"
        icon={<IconPencil />}
        label={t('creationAi.documentList.rename')}
        data-resource-action="rename"
        data-resource-target={id}
        onClick={(event) => { event.stopPropagation(); onRename() }}
      />
      {onDuplicate ? (
        <WorkbenchIconButton
          size="sm"
          className="size-6"
          icon={<IconCopy />}
          label={t('creationAi.documentList.duplicateStoryboard')}
          data-resource-action="duplicate"
          data-resource-target={id}
          onClick={(event) => { event.stopPropagation(); onDuplicate() }}
        />
      ) : null}
      <WorkbenchIconButton
        size="sm"
        icon={<IconTrash />}
        label={kind === 'document' ? t('creationAi.documentList.delete') : t('creationAi.documentList.deleteStoryboard')}
        title={deleteDisabledReason}
        disabled={Boolean(deleteDisabledReason)}
        data-resource-action="delete"
        data-resource-target={id}
        className="size-6 hover:text-workbench-danger"
        onClick={(event) => { event.stopPropagation(); onDelete() }}
      />
    </div>
  )
}

/**
 * 创作内容树（原稿 + 各自的分镜方案），住在左栏「文稿」抽屉（引导图 12）：
 * - 空白项目只呈现一张可点的空白稿纸，点一下直达创作页并聚焦光标；
 * - 写过的文稿卡直接展示标题、开头两行摘要，以及已拆出的镜头小图与镜数，一眼可辨。
 */
export default function DocumentListSidebar(): JSX.Element {
  const { t } = useTranslation()
  const documents = useWorkbenchStore((state) => state.workbenchDocuments)
  const activeDocumentId = useWorkbenchStore((state) => state.activeDocumentId)
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  const workspaceMode = useWorkbenchStore((state) => state.workspaceMode)
  const canvasNodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const designsByDocumentId = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const openedStoryboardId = resolveDocsDrawerActiveStoryboardId(designsByDocumentId, activeStoryboardId, workspaceMode)
  const setActiveDocumentId = useWorkbenchStore((state) => state.setActiveDocumentId)
  const setActiveStoryboardId = useWorkbenchStore((state) => state.setActiveStoryboardId)
  const setWorkspaceMode = useWorkbenchStore((state) => state.setWorkspaceMode)
  const openStoryboardDesign = useWorkbenchStore((state) => state.openStoryboardDesign)
  const deleteWorkbenchDocument = useWorkbenchStore((state) => state.deleteWorkbenchDocument)
  const renameWorkbenchDocument = useWorkbenchStore((state) => state.renameWorkbenchDocument)
  const addStoryboardDesign = useWorkbenchStore((state) => state.addStoryboardDesign)
  const duplicateStoryboardDesign = useWorkbenchStore((state) => state.duplicateStoryboardDesign)
  const renameStoryboardDesign = useWorkbenchStore((state) => state.renameStoryboardDesign)
  const deleteStoryboardDesign = useWorkbenchStore((state) => state.deleteStoryboardDesign)
  const restoreStoryboardDesign = useWorkbenchStore((state) => state.restoreStoryboardDesign)
  const [editing, setEditing] = React.useState<EditingTarget>(null)
  const [draftTitle, setDraftTitle] = React.useState('')
  const settledRef = React.useRef(false)

  const beginRename = React.useCallback((target: NonNullable<EditingTarget>, title: string) => {
    settledRef.current = false
    setEditing(target)
    setDraftTitle(title)
  }, [])

  const commitRename = React.useCallback(() => {
    if (!editing || settledRef.current) return
    settledRef.current = true
    if (editing.kind === 'document') renameWorkbenchDocument(editing.id, draftTitle)
    else renameStoryboardDesign(editing.id, draftTitle)
    setEditing(null)
  }, [draftTitle, editing, renameStoryboardDesign, renameWorkbenchDocument])

  const cancelRename = React.useCallback(() => {
    settledRef.current = true
    setEditing(null)
  }, [])

  // 中日韩输入法组字期间的 Enter / Escape 归输入法自己，绝不提前提交或放弃改名（E84-09）。
  const handleRenameKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(event)) return
    if (event.key === 'Enter') commitRename()
    else if (event.key === 'Escape') cancelRename()
  }, [cancelRename, commitRename])

  const onDeleteDocument = React.useCallback(async (id: string, title: string) => {
    const confirmed = await confirmDialog({
      title: t('creationAi.documentList.deleteTitle'),
      message: t('creationAi.documentList.deleteMessage', { title }),
      confirmLabel: t('creationAi.documentList.deleteConfirm'),
      danger: true,
    })
    if (!confirmed) return
    const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId[id] ?? []
    deleteWorkbenchDocument(id)
    stopUnsentShotsOf(designs.map((design) => design.id))
  }, [deleteWorkbenchDocument, t])

  const onDeleteStoryboard = React.useCallback((id: string, documentId: string) => {
    const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId] ?? []
    const index = designs.findIndex((design) => design.id === id)
    const removed = designs[index]
    if (!removed) return
    deleteStoryboardDesign(id, documentId)
    stopUnsentShotsOf([id])
    showUndoToast({
      message: t('creationAi.documentList.storyboardDeleted', { title: removed.title || t('storyboardEditor.planCard.defaultTitle') }),
      onUndo: () => restoreStoryboardDesign(removed, documentId, index),
      isUndoable: () => !(useWorkbenchStore.getState().storyboardDesignsByDocumentId[documentId] ?? []).some((design) => design.id === id),
    })
  }, [deleteStoryboardDesign, restoreStoryboardDesign, t])

  // 点原稿 = 回到剧本编辑器并聚焦光标。模式必须一起切回 creation，避免 StoryboardWorkspace 自动弹回方案。
  const selectDocument = (id: string) => {
    setActiveDocumentId(id)
    setActiveStoryboardId(null)
    setWorkspaceMode('creation')
    requestCreationEditorFocus(id)
  }

  const selectStoryboard = (id: string, documentId: string) => {
    openStoryboardDesign(id, documentId)
  }

  const createDesignForDocument = (documentId: string) => {
    const design = addStoryboardDesign({ initiator: 'user', documentId })
    if (design) selectStoryboard(design.id, documentId)
  }

  // 新项目自带一份未动过的起始空方案；点「新建分镜方案」时直接打开这份空方案，避免额外堆出两份空表。
  const openOrCreateDesignForDocument = (documentId: string) => {
    const rawDesigns = designsByDocumentId[documentId] ?? []
    const sole = rawDesigns.length === 1 ? rawDesigns[0] : null
    if (sole && sole.id !== openedStoryboardId && isUntouchedStarterStoryboard(sole)) {
      selectStoryboard(sole.id, documentId)
      return
    }
    createDesignForDocument(documentId)
  }

  const formatShotCount = (count: number): string => t('creationAi.documentList.shotCount', { count })

  const buildMenuItems = (menuTarget: NonNullable<EditingTarget>, documentId: string): WorkbenchMenuNode[] => {
    const deleteDisabled = menuTarget.kind === 'document' && documents.length <= 1
    return [
      {
        id: 'rename',
        label: t('creationAi.documentList.rename'),
        dataAttributes: { 'data-resource-action': 'rename' },
        onSelect: () => {
          const title = menuTarget.kind === 'document'
            ? documents.find((document) => document.id === menuTarget.id)?.title
            : designsByDocumentId[documentId]?.find((design) => design.id === menuTarget.id)?.title
          if (title !== undefined) beginRename(menuTarget, title)
        },
      },
      ...(menuTarget.kind === 'storyboard'
        ? [{
            id: 'duplicate',
            label: t('creationAi.documentList.duplicateStoryboard'),
            dataAttributes: { 'data-resource-action': 'duplicate' },
            onSelect: () => {
              const copy = duplicateStoryboardDesign(menuTarget.id, documentId)
              if (copy) selectStoryboard(copy.id, documentId)
            },
          } satisfies WorkbenchMenuNode]
        : []),
      { kind: 'separator', id: 'sep-delete' },
      {
        id: 'delete',
        label: menuTarget.kind === 'document' ? t('creationAi.documentList.delete') : t('creationAi.documentList.deleteStoryboard'),
        danger: true,
        disabled: deleteDisabled,
        disabledReason: deleteDisabled ? t('creationAi.documentList.keepOneDocument') : undefined,
        dataAttributes: { 'data-resource-action': 'delete' },
        onSelect: () => {
          if (menuTarget.kind === 'document') {
            const title = documents.find((document) => document.id === menuTarget.id)?.title || t('runtime.project.untitled')
            void onDeleteDocument(menuTarget.id, title)
          } else {
            onDeleteStoryboard(menuTarget.id, documentId)
          }
        },
      },
    ]
  }

  const blankProject = isDocsDrawerBlankProject(documents, designsByDocumentId, openedStoryboardId)
  const singleBlankDoc = blankProject ? documents[0] : null
  const singleBlankHiddenStarter = singleBlankDoc
    ? (designsByDocumentId[singleBlankDoc.id] ?? []).find(
        (design) => design.id !== openedStoryboardId && isUntouchedStarterStoryboard(design),
      ) ?? null
    : null

  const renderStoryboardRow = (
    doc: WorkbenchDocument,
    design: StoryboardDesign,
    inlinePreview: Readonly<{ shotCount: number; thumbnailUrls: readonly string[] }> | null,
  ): JSX.Element => {
    const designActive = design.id === openedStoryboardId
    const designEditing = editing?.kind === 'storyboard' && editing.id === design.id
    const status = deriveStoryboardRowStatus(doc, design, canvasNodes)
    const statusLabel = status === 'stale'
      ? t('storyboardEditor.planCard.stale')
      : status === 'committed'
        ? t('storyboardEditor.planCard.committed')
        : t('storyboardEditor.planCard.draft')
    const title = design.title || t('storyboardEditor.planCard.defaultTitle')
    const shotCountLabel = inlinePreview ? formatShotCount(inlinePreview.shotCount) : ''
    const isInlineStrip = Boolean(inlinePreview && !designEditing)

    return (
      <WorkbenchContextMenu
        key={design.id}
        {...RESOURCE_MENU_SKIN}
        disabled={designEditing}
        ariaLabel={t('creationAi.documentList.aria')}
        contentData={{ 'data-creation-resource-menu': 'storyboard' }}
        items={() => buildMenuItems({ kind: 'storyboard', id: design.id }, doc.id)}
      >
        <div
          className={cn(
            'group/design relative flex w-full items-center gap-1 rounded-nomi-sm border border-transparent',
            isInlineStrip
              ? cn('mt-2 px-0 py-0', WORKBENCH_MENU_TRIGGER_OPEN_CLASS)
              : cn(
                  'min-h-10 px-2 py-1.5',
                  designActive ? 'bg-nomi-accent-soft text-nomi-ink' : cn('text-nomi-ink-80 hover:bg-nomi-ink-05 focus-within:bg-nomi-ink-05', WORKBENCH_MENU_TRIGGER_OPEN_CLASS),
                ),
          )}
          data-storyboard-row={design.id}
          data-storyboard-status={status}
          onKeyDown={(event) => {
            if (event.key !== 'Delete' && event.key !== 'Backspace') return
            if (isShortcutTextTarget(event.target)) return
            event.preventDefault()
            onDeleteStoryboard(design.id, doc.id)
          }}
        >
          {designEditing ? (
            <input
              autoFocus
              value={draftTitle}
              aria-label={t('storyboardEditor.titleAria')}
              onChange={(event) => setDraftTitle(event.currentTarget.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={commitRename}
              className="min-w-0 flex-1 border-b border-nomi-ink-40 bg-transparent text-caption text-nomi-ink outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                selectStoryboard(design.id, doc.id)
              }}
              onDoubleClick={(event) => {
                event.stopPropagation()
                beginRename({ kind: 'storyboard', id: design.id }, design.title)
              }}
              className={cn(
                'flex min-w-0 flex-1 cursor-pointer items-center border-0 bg-transparent p-0 text-left',
                isInlineStrip
                  ? 'gap-1 group-hover/design:pr-[76px] group-focus-within/design:pr-[76px]'
                  : cn(
                      'gap-2 text-caption leading-tight',
                      designActive ? 'pr-[76px] text-nomi-ink' : 'text-nomi-ink-80 group-hover/design:pr-[76px] group-focus-within/design:pr-[76px]',
                    ),
              )}
              data-storyboard-id={design.id}
              data-document-id={doc.id}
              data-active={designActive ? 'true' : 'false'}
              data-board={isInlineStrip ? 'docs-drawer.shot-strip' : undefined}
              aria-current={designActive ? 'page' : undefined}
              aria-label={isInlineStrip ? `${title}, ${shotCountLabel}, ${statusLabel}` : `${title}, ${statusLabel}`}
              title={isInlineStrip ? `${title} · ${shotCountLabel}` : `${title} · ${statusLabel}`}
            >
              {isInlineStrip && inlinePreview ? (
                <>
                  <span className="flex h-[44px] min-w-0 flex-wrap content-start gap-1 overflow-hidden">
                    {inlinePreview.thumbnailUrls.map((url, idx) => (
                      <span
                        key={`${design.id}-thumb-${idx}`}
                        className="h-[44px] w-[32px] shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05"
                      >
                        <img
                          src={url}
                          alt=""
                          draggable={false}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                      </span>
                    ))}
                  </span>
                  <span className="ml-1.5 shrink-0 text-caption tabular-nums text-nomi-ink-60" data-document-shot-count="true">
                    {shotCountLabel}
                  </span>
                </>
              ) : (
                <>
                  <IconMovie size={16} stroke={1.5} className="shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 break-words leading-snug" data-storyboard-title="true">{title}</span>
                  <span
                    className={cn(
                      'grid size-4 shrink-0 place-items-center group-hover/design:hidden group-focus-within/design:hidden',
                      designActive && 'hidden',
                      status === 'stale' ? 'text-nomi-warning' : status === 'committed' ? 'text-workbench-success' : 'text-nomi-ink-40',
                    )}
                    title={statusLabel}
                    data-storyboard-status-indicator={status}
                    aria-hidden="true"
                  >
                    {status === 'stale' ? <IconAlertTriangle size={13} stroke={1.8} /> : status === 'committed'
                      ? <IconCircleCheck size={13} stroke={1.8} />
                      : <span className="size-1.5 rounded-full bg-current" />}
                  </span>
                </>
              )}
            </button>
          )}
          <RowActions
            kind="storyboard"
            id={design.id}
            active={!isInlineStrip && designActive}
            hoverGroup="group-hover/design:opacity-100 group-focus-within/design:opacity-100"
            onRename={() => beginRename({ kind: 'storyboard', id: design.id }, design.title)}
            onDuplicate={() => {
              const copy = duplicateStoryboardDesign(design.id, doc.id)
              if (copy) selectStoryboard(copy.id, doc.id)
            }}
            onDelete={() => onDeleteStoryboard(design.id, doc.id)}
          />
        </div>
      </WorkbenchContextMenu>
    )
  }

  return (
    <aside
      className="flex min-h-0 flex-1 flex-col"
      aria-label={t('creationAi.documentList.aria')}
      data-creation-resource-tree="true"
    >
      <nav className="flex-1 overflow-y-auto px-3.5 pb-3 pt-1" aria-label={t('creationAi.documentList.aria')}>
        {documents.length === 0 ? (
          <div className="px-2 py-3 text-caption text-nomi-ink-40">{t('creationAi.documentList.empty')}</div>
        ) : singleBlankDoc && editing === null ? (
          <WorkbenchContextMenu
            {...RESOURCE_MENU_SKIN}
            ariaLabel={t('creationAi.documentList.aria')}
            contentData={{ 'data-creation-resource-menu': 'document' }}
            items={() => buildMenuItems({ kind: 'document', id: singleBlankDoc.id }, singleBlankDoc.id)}
          >
            <div className="group relative" data-document-row={singleBlankDoc.id}>
              <button
                type="button"
                data-docs-blank-sheet=""
                data-board="docs-drawer.blank-sheet"
                data-document-id={singleBlankDoc.id}
                data-active="true"
                aria-current="page"
                onClick={() => selectDocument(singleBlankDoc.id)}
                onDoubleClick={() => beginRename({ kind: 'document', id: singleBlankDoc.id }, singleBlankDoc.title)}
                className="flex h-[132px] w-full cursor-text items-start rounded-nomi border border-nomi-line bg-nomi-paper p-3.5 text-left transition-colors hover:border-nomi-ink-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink"
              >
                <span className="text-body-sm leading-[1.6] text-nomi-ink-40">
                  <span aria-hidden="true" className="mr-0.5 inline-block h-[14px] w-[1.5px] translate-y-[2px] bg-nomi-ink align-baseline" />
                  {t('creationAi.documentList.blankSheetPrompt')}
                </span>
              </button>
              <RowActions
                kind="document"
                id={singleBlankDoc.id}
                active={false}
                placement="top"
                hoverGroup="group-hover:opacity-100 group-focus-within:opacity-100"
                deleteDisabledReason={t('creationAi.documentList.keepOneDocument')}
                starterStoryboardId={singleBlankHiddenStarter?.id}
                onAddStoryboard={() => openOrCreateDesignForDocument(singleBlankDoc.id)}
                onRename={() => beginRename({ kind: 'document', id: singleBlankDoc.id }, singleBlankDoc.title)}
                onDelete={() => void onDeleteDocument(singleBlankDoc.id, singleBlankDoc.title || t('runtime.project.untitled'))}
              />
            </div>
          </WorkbenchContextMenu>
        ) : (
          <div className="flex flex-col gap-1" data-board="docs-drawer.doc-list">
            {documents.map((doc) => {
              const rawDesigns = designsByDocumentId[doc.id] ?? []
              const hiddenStarter = rawDesigns.find(
                (design) => design.id !== openedStoryboardId && isUntouchedStarterStoryboard(design),
              ) ?? null
              const designs = visibleDocStoryboardDesigns(rawDesigns, openedStoryboardId)
              const documentActive = doc.id === activeDocumentId && openedStoryboardId === null
              const documentEditing = editing?.kind === 'document' && editing.id === doc.id
              const excerpt = deriveDocumentExcerpt(doc.contentJson)
              const singleDesign = designs.length === 1 ? designs[0] : null
              const singlePreview = singleDesign ? deriveDesignShotPreview(singleDesign, canvasNodes) : null
              const inlineShotStrip = singleDesign && singlePreview && singlePreview.thumbnailUrls.length > 0
                ? { design: singleDesign, preview: singlePreview }
                : null

              return (
                <div key={doc.id}>
                  <WorkbenchContextMenu
                    {...RESOURCE_MENU_SKIN}
                    disabled={documentEditing}
                    ariaLabel={t('creationAi.documentList.aria')}
                    contentData={{ 'data-creation-resource-menu': 'document' }}
                    items={() => buildMenuItems({ kind: 'document', id: doc.id }, doc.id)}
                  >
                    <div
                      className={cn(
                        'group relative flex w-full flex-col rounded-nomi px-3 py-2.5 transition-colors',
                        documentActive
                          ? 'bg-nomi-accent-soft text-nomi-ink'
                          : cn('text-nomi-ink hover:bg-nomi-ink-05 focus-within:bg-nomi-ink-05', WORKBENCH_MENU_TRIGGER_OPEN_CLASS),
                      )}
                      data-document-row={doc.id}
                    >
                      {documentEditing ? (
                        <input
                          autoFocus
                          value={draftTitle}
                          aria-label={t('creationAi.documentList.renameAria')}
                          onChange={(event) => setDraftTitle(event.currentTarget.value)}
                          onFocus={(event) => event.currentTarget.select()}
                          onKeyDown={handleRenameKeyDown}
                          onBlur={commitRename}
                          className="min-w-0 flex-1 border-b border-nomi-ink-40 bg-transparent text-body-sm font-semibold text-nomi-ink outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => selectDocument(doc.id)}
                          onDoubleClick={() => beginRename({ kind: 'document', id: doc.id }, doc.title)}
                          className="block w-full min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left"
                          data-document-id={doc.id}
                          data-active={documentActive ? 'true' : 'false'}
                          aria-current={documentActive ? 'page' : undefined}
                          title={doc.title || t('runtime.project.untitled')}
                        >
                          <span
                            className="block break-words text-body-sm font-semibold leading-snug text-nomi-ink group-hover:pr-[76px] group-focus-within:pr-[76px]"
                            data-document-title="true"
                          >
                            {doc.title || t('runtime.project.untitled')}
                          </span>
                          {excerpt ? (
                            <span
                              className="mt-0.5 line-clamp-2 break-words text-caption leading-[1.45] text-nomi-ink-60"
                              data-document-excerpt="true"
                              data-board="docs-drawer.doc-excerpt"
                            >
                              {excerpt}
                            </span>
                          ) : null}
                        </button>
                      )}
                      <RowActions
                        kind="document"
                        id={doc.id}
                        active={false}
                        placement="top"
                        hoverGroup="group-hover:opacity-100 group-focus-within:opacity-100"
                        deleteDisabledReason={documents.length <= 1 ? t('creationAi.documentList.keepOneDocument') : undefined}
                        starterStoryboardId={hiddenStarter?.id}
                        onAddStoryboard={() => openOrCreateDesignForDocument(doc.id)}
                        onRename={() => beginRename({ kind: 'document', id: doc.id }, doc.title)}
                        onDelete={() => void onDeleteDocument(doc.id, doc.title || t('runtime.project.untitled'))}
                      />
                      {inlineShotStrip ? renderStoryboardRow(doc, inlineShotStrip.design, inlineShotStrip.preview) : null}
                    </div>
                  </WorkbenchContextMenu>

                  {designs.length > 0 && !inlineShotStrip ? (
                    <div className="ml-3 mt-1 border-l border-nomi-line/70 pl-2">
                      {designs.map((design) => renderStoryboardRow(doc, design, null))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </nav>
    </aside>
  )
}
