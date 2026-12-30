import { CANVAS_LAYER } from '../reactFlow/canvasLayerOrder'
import { useCanvasChromeOcclusion } from './useCanvasChromeOcclusion'
import { useCanvasAddPreferenceActions } from './CanvasAddPreferenceActions'
import {
  WorkbenchMenu,
  WORKBENCH_MENU_CONTENT_WIDTH as WIDTH,
  type WorkbenchMenuNode,
} from '../../../design/menu'
import { useCanvasMenuPreferenceStore } from '../store/canvasMenuPreferenceStore'
import { useGenerationPageLayerActive } from '../../generation/pageLayerContext'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { IconPlus, IconRoute } from '../../../vendor/tablerIcons'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasPluginRegistry } from '../plugins/defaultCanvasPluginRegistry'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../design'
import { intentActionLabel, intentCardLabel, intentIcon, intentLabel, nodeKindLabel, useCanvasAddIntentAction, useLocalFilePicker } from './canvasAddIntentActions'
import {
  compactResident,
  canvasFullAddSections,
  canvasMoreAddSections,
  canvasResidentAddIntents,
  type CanvasAddIntentId,
  type CanvasAddIntent,
  type CanvasAddSectionView,
} from './canvasToolbarModel'

// 左缘工具条与右键菜单**同源**：两边都从 canvasToolbarModel 的意图表 derive，永远不会分叉。
// 2026-06-15：左侧栏瘦身为「纯创建节点」——复制/剪切走快捷键(⌘C/⌘X)、批量生成移到选中浮条、
// 发送到时间轴删除(节点可直接拖入时间轴)。
// 2026-09-06「第三档」：9 个平铺 → 5 常驻 + 一个「更多」，每段带名字（§1.5.1 常驻预算 / §1.5.3 分段要有名字）。
// 意图的名字 / 图标 / 执行（建节点或挑本地文件）在 canvasAddIntentActions：左缘、右键菜单、空画布任务卡共用。

function useAddMenu(
  sections: readonly CanvasAddSectionView[],
  pick: (intent: CanvasAddIntent) => void,
) {
  const { t } = useTranslation()
  const [editing, edit] = React.useState<CanvasAddIntentId | null>(null)
  const [status, feedback] = React.useState('')
  const preferences = useCanvasAddPreferenceActions(feedback)

  const items = (): WorkbenchMenuNode[] => {
    const groups = sections.map<WorkbenchMenuNode>((section) => ({
      kind: 'group',
      id: section.id,
      label: t(section.labelKey),
      labelClassName: 'pt-1.5 font-semibold text-nomi-ink-40',
      dataAttributes: { 'data-add-section': section.id },
      items: section.intents.flatMap<WorkbenchMenuNode>((intent, i) => {
        const Icon = intentIcon(intent)
        const id = intent.id
        return [
          {
            id,
            label: intentLabel(intent, t),
            icon: () => <Icon size={16} stroke={1.5} />,
            button: (
              <button
                type="button"
                aria-label={intentActionLabel(intent, t)}
                data-add-intent={id}
                data-node-kind={intent.kind ?? undefined}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  edit(id)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault()
                    edit(id)
                  }
                }}
              />
            ),
            closeOnSelect: Boolean(intent.kind),
            onSelect: () => pick(intent),
          },
          ...(editing === id
            ? preferences(id, section.intents[i - 1]?.id, () =>
                edit((current) => current === id ? null : current),
              )
            : []),
        ]
      }),
    }))
    return [...groups, ...preferences()]
  }

  return {
    items,
    status,
    itemClassName: 'border-0 bg-transparent text-left text-body-sm text-nomi-ink-80',
    clear() {
      edit(null)
      feedback('')
    },
  }
}

function CanvasMoreAddMenu({ compact, onPick, children }: {
  compact?: boolean
  onPick: (intent: CanvasAddIntent) => void
  children: JSX.Element
}) {
  const { t } = useTranslation()
  const preference = useCanvasMenuPreferenceStore((state) => state.preference)
  const active = useGenerationPageLayerActive()
  const [open, setOpen] = React.useState(false)
  const { clear, ...menu } = useAddMenu(canvasMoreAddSections(preference, compact), onPick)

  return (
    <Tooltip>
      <WorkbenchMenu
        {...menu}
        disabled={!active}
        side="top"
        align="end"
        gap={12}
        trigger={<TooltipTrigger asChild>{children}</TooltipTrigger>}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) clear()
        }}
        ariaLabel={t('canvas.moreMenu')}
        className={cn('generation-canvas-v2-toolbar__more-menu', WIDTH)}
        onPointerDown={(e) => e.stopPropagation()}
      />
      {!open && <TooltipContent side="top">{t('canvas.moreMenu')}</TooltipContent>}
    </Tooltip>
  )
}

type NodeAddMenuProps = {
  className?: string
  point: { x: number; y: number }
  onClose: () => void
  onAddNode: (kind: GenerationNodeKind) => void
  /**
   * 选中的本地文件落在这个菜单的那一点。**不给就整段不出现**——
   * 一个点了什么都不会发生的「导入」比没有更糟（§1.6 C1：可点即有效）。
   */
  onImportFiles?: (files: File[]) => void
  onPointerDown?: React.PointerEventHandler<HTMLDivElement>
}

export function NodeAddMenu({
  className,
  point,
  onClose,
  onAddNode,
  onImportFiles,
  onPointerDown,
}: NodeAddMenuProps): JSX.Element {
  const { t } = useTranslation()
  const preference = useCanvasMenuPreferenceStore((state) => state.preference)
  const picker = useLocalFilePicker((files) => onImportFiles?.(files))
  const sections = React.useMemo<readonly CanvasAddSectionView[]>(() => {
    if (onImportFiles) return canvasFullAddSections(preference)
    return canvasFullAddSections(preference).flatMap((section) => {
      const intents = section.intents.filter((intent) => intent.kind)
      return intents.length ? [{ ...section, intents }] : []
    })
  }, [onImportFiles, preference])
  const menu = useAddMenu(sections, (intent) => {
    if (intent.kind) onAddNode(intent.kind)
    else picker.open()
  })

  return (
    <>
      {picker.input}
      <WorkbenchMenu
        open
        point={point}
        items={menu.items}
        status={menu.status}
        itemClassName={menu.itemClassName}
        onOpenChange={(open) => { if (!open) onClose() }}
        ariaLabel={t('canvas.addNodeMenu')}
        onPointerDown={onPointerDown}
        className={cn('generation-canvas-v2-toolbar__node-menu', WIDTH, className)}
      />
    </>
  )
}

type CanvasToolbarProps = {
  empty?: boolean
  /** 空态扣除常驻导航后的可用宽度，只影响哪些按钮收进更多。 */
  stageWidth?: number
  /** 示例区的「放自己的图或片子」复用本工具条的文件选择器。 */
  children?: (openPicker: () => void, toolbar: JSX.Element) => JSX.Element
  // 只给「期望落点」（视口锚换算的画布坐标）；真实 AABB 碰撞避让统一收口在 store.addNode。
  getInsertionPosition: () => { x: number; y: number }
  categoryId?: string
}

const TOOLBAR_BUTTON_CLASS = cn(
  'grid size-8 min-h-8 min-w-7 place-items-center rounded-nomi-sm border-0 bg-transparent p-0 text-nomi-ink-80 cursor-pointer',
  'transition-colors hover:bg-nomi-ink-05 hover:text-nomi-ink active:bg-nomi-ink-10',
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-nomi-ink',
  'disabled:cursor-not-allowed disabled:opacity-40',
  '[&>svg]:size-[18px]',
)

export default function CanvasToolbar({ getInsertionPosition, categoryId, stageWidth, empty, children }: CanvasToolbarProps): JSX.Element {
  const { t } = useTranslation()
  const addNode = useGenerationCanvasStore((state) => state.addNode)
  const workflowTemplates = useGenerationCanvasStore((state) => state.workflowTemplates)
  const instantiateWorkflowTemplate = useGenerationCanvasStore((state) => state.instantiateWorkflowTemplate)
  const preference = useCanvasMenuPreferenceStore((state) => state.preference)

  const addIntent = useCanvasAddIntentAction({ getInsertionPosition, categoryId })

  const dockRef = React.useRef<HTMLDivElement>(null)
  useCanvasChromeOcclusion(dockRef, { withAgentCorner: true })

  const compact = empty && stageWidth !== undefined && stageWidth <= 480
  const resident = canvasResidentAddIntents(preference).filter(intent => !compact || compactResident(intent))
  const withText = cn(TOOLBAR_BUTTON_CLASS, empty && 'h-11 w-auto min-w-11 shrink-0 content-center gap-0.5 px-1 text-caption font-medium')
  const toolbar = (
    <div
      ref={dockRef}
      data-empty-canvas-tasks={empty || undefined}
      aria-description={empty ? t('generationCommon.canvas.empty.dropHint') : undefined}
      style={{ zIndex: CANVAS_LAYER.chromeDock }}
      className={cn(
        'generation-canvas-v2-toolbar',
        // 拍板稿 Main 板：加节点条是内容区底部正中的一条横排（图片 视频 声音 文字 剪辑 | 导入 +）。位置归 CanvasBottomRow。
        // 按钮至少 28px；缩放百分比偏宽时，导入分隔线两侧的留白也能收窄。
        'inline-flex min-w-0 items-center gap-0.5 p-1 pointer-events-auto overflow-x-auto [scrollbar-width:none]',
        !empty && 'h-10',
        'border border-workbench-border rounded-nomi bg-nomi-paper shadow-workbench-md',
      )}
      // 常驻底部：选择浮条 / 时间轴胶囊得让开这一块（同左下缩放簇）。
      data-canvas-bottom-dock="true"
      aria-label={t('canvas.toolbar')}
    >
      {addIntent.pickerInput}
      <TooltipProvider delayDuration={250} disableHoverableContent>
        {resident.map((intent, index) => {
          const Icon = intentIcon(intent)
          const action = intentActionLabel(intent, t)
          const tip = intent.kind ? t('canvas.nodeName', { type: nodeKindLabel(intent.kind, t) }) : action
          return (
            <React.Fragment key={intent.id}>
              {/* 导入和「生成什么」不是一类：Claude Design 拍板稿里它前面有一道竖线。 */}
              {intent.id === 'import-file' && index > 0 ? <span className="grid h-[18px] w-[9px] justify-center before:w-px before:bg-nomi-line" aria-hidden="true" /> : null}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-add-intent={intent.id}
                    {...(intent.kind ? { 'data-node-kind': intent.kind } : {})}
                    className={withText}
                    aria-label={action}
                    onClick={() => addIntent.run(intent)}
                  >
                    <Icon size={18} stroke={1.5} />
                    {empty ? <span>{intentCardLabel(intent, t)}</span> : <span className="hidden">{intentLabel(intent, t)}</span>}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{tip}</TooltipContent>
              </Tooltip>
            </React.Fragment>
          )
        })}
        {workflowTemplates.length ? (
          <label className="relative grid size-8 min-w-7 place-items-center rounded-nomi-sm text-nomi-ink-60 hover:bg-nomi-ink-05" title={t('generationCommon.selection.workflowMenu')}>
            <IconRoute size={18} stroke={1.6} />
            <select
              aria-label={t('generationCommon.selection.workflowMenu')}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              value=""
              onChange={(event) => {
                if (event.target.value) instantiateWorkflowTemplate(event.target.value, getInsertionPosition())
                event.currentTarget.value = ''
              }}
            >
              <option value="">{t('generationCommon.selection.workflowMenu')}</option>
              {workflowTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
          </label>
        ) : null}
        {canvasPluginRegistry.isEnabled() && canvasPluginRegistry.resolve('nomi.workflow/checkpoint') ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-plugin-type="nomi.workflow/checkpoint"
                className={TOOLBAR_BUTTON_CLASS}
                aria-label={t('generationCommon.workflowPlugin.addCheckpoint')}
                onClick={() => addNode({
                  kind: 'text',
                  typeId: 'nomi.workflow/checkpoint',
                  title: t('generationCommon.workflowPlugin.checkpointTitle'),
                  size: { width: 280, height: 190 },
                  pluginState: {
                    pluginId: 'nomi.workflow',
                    pluginVersion: '1.0.0',
                    typeId: 'nomi.workflow/checkpoint',
                    schemaVersion: 1,
                    state: { checked: false },
                  },
                  position: getInsertionPosition(),
                  categoryId,
                })}
              >
                <IconRoute size={18} stroke={1.6} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('generationCommon.workflowPlugin.addCheckpoint')}</TooltipContent>
          </Tooltip>
        ) : null}
        {/* 最后一颗「+」：和常驻项同色同尺寸，极窄空态也从这里找收起的入口。 */}
        <CanvasMoreAddMenu compact={compact} onPick={addIntent.run}>
          <button
            type="button"
            data-canvas-add-more="true"
            aria-haspopup="menu"
            aria-label={t('canvas.moreMenu')}
            className={cn(
              withText,
              'data-[state=open]:bg-nomi-ink-10 data-[state=open]:text-nomi-ink',
            )}
          >
            <IconPlus size={18} stroke={1.5} />
            {empty && <span>{t('canvas.addSections.more')}</span>}
          </button>
        </CanvasMoreAddMenu>
      </TooltipProvider>
    </div>
  )
  return children ? children(addIntent.openPicker, toolbar) : toolbar
}
