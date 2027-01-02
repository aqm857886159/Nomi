import { workspaceInputSurfaceIsActive } from '../../shortcutSurface'
import { logRendererWarn } from '../../../desktop/rendererLog'
// 生成页「列表」视图（样张板 List / ListDetail）：
//   - 不套框：卡片定宽 256，按可用宽度排列数，留白优先；顶栏与空态均提供同源新建节点 / 导入素材入口；
//   - 只显示已落画布的节点，和画布一一对应；批量走分区头的「生成全部」；
//   - 点卡 = 大详情：左边收成 288 窄列（同一份列表，点别的镜即切换），右边居中 600px 同轴舞台（同源 NodeStageSurface + 生成框）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { GenerationNodeKind } from '../../generationCanvas/model/generationCanvasTypes'
import { useCanvasMenuPreferenceStore } from '../../generationCanvas/store/canvasMenuPreferenceStore'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { isEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { planDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { CARD_GAP, CARD_MEDIA_HEIGHT, CARD_WIDTH, SIDE_PADDING, buildListRows, columnsFor, useGenerationListModel, viewNodeInCanvas } from './generationListSource'
import { detailNavigableCards, findGenerationListCard, type GenerationListCard, type GenerationListSection } from './generationListModel'
import { useGenerationViewStore } from './generationViewStore'
import { GenerationListCardView } from './GenerationListCard'
import { useModelLabels } from './generationListModelLabels'
import { DetailRail, GenerationListDetail } from './GenerationListDetail'
import { GenerationListEmpty, ListCreateMenuButton, UnreferencedAssetStrip } from './GenerationListParts'
import { GenerationListSectionHeader } from './GenerationListSectionHeader'
import { isShortcutTextTarget } from '../../../design/textEntry'

/** 窗口窄到放不下窄列 + 详情时，窄列让位（详情独占，「返回」回列表）。 */
const RAIL_MIN_TOTAL_WIDTH = 760
const TOP_LEAD = 8
const BOTTOM_LEAD = 24
const FLASH_MS = 1400

function useSectionDefaultAspects(sections: readonly GenerationListSection[]): Map<string, string | null> {
  const designsByDocumentId = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  return React.useMemo(() => {
    const designs = Object.values(designsByDocumentId).flat()
    const written = designs.find((design) => !isEmptyStoryboardPlan(design.plan))
    const projectDefault = written ? planDefaultAspect(written.plan) || null : null
    const map = new Map<string, string | null>()
    for (const section of sections) {
      const design = section.storyboard ? designs.find((candidate) => candidate.id === section.storyboard!.designId) : undefined
      map.set(section.key, design ? planDefaultAspect(design.plan) || projectDefault : projectDefault)
    }
    return map
  }, [designsByDocumentId, sections])
}

export function GenerationListView(): JSX.Element {
  const { t } = useTranslation()
  const model = useGenerationListModel()
  const reveal = useGenerationViewStore((state) => state.reveal)
  const inspectorKey = useGenerationViewStore((state) => state.inspectorKey)
  const setInspectorKey = useGenerationViewStore((state) => state.setInspectorKey)
  const setView = useGenerationViewStore((state) => state.setView)
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(() => new Set())
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = React.useState(1200)
  const [rootWidth, setRootWidth] = React.useState(1200)
  const defaults = useSectionDefaultAspects(model.sections)
  const modelLabel = useModelLabels()
  const listed = inspectorKey ? findGenerationListCard(model, inspectorKey) : null
  const inspectorNodeTitle = useGenerationCanvasStore((state) => (inspectorKey ? selectCanvasNodeById(state, inspectorKey)?.title : undefined))
  // 只开着一张不在列表里的节点（参考素材、视觉锚）时，大详情用一张临时卡显示它。
  const card: GenerationListCard | null = React.useMemo(() => listed ?? (inspectorKey && inspectorNodeTitle !== undefined
    ? { key: inspectorKey, nodeId: inspectorKey, variant: 'generation', storyboardShotNumber: null, storyboardScope: null, title: inspectorNodeTitle, status: null, referenceNodeIds: [] }
    : null), [listed, inspectorKey, inspectorNodeTitle])

  // 新建 / 导入落下的卡留在列表里：滚到它、闪一下（B1 拍板）；不替创作者跳去详情或画布——
  // 画布工具节点（剪辑等）在列表里就是一张指路卡，点它再去画布。
  const [focusNodeId, setFocusNodeId] = React.useState<string | null>(null)
  const [flashNodeId, setFlashNodeId] = React.useState<string | null>(null)
  const handleCreatedNode = React.useCallback(
    ({ id }: { id: string; kind: GenerationNodeKind }) => { setFocusNodeId(id) },
    [],
  )

  React.useEffect(() => { void useCanvasMenuPreferenceStore.getState().load().catch((error) => logRendererWarn('canvas-menu-preference-load-failed', undefined, error)) }, [])

  const lastInspectedNodeIdRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (card) lastInspectedNodeIdRef.current = card.nodeId
  }, [card])

  React.useEffect(() => { if (inspectorKey && !card) setInspectorKey(null) }, [card, inspectorKey, setInspectorKey])
  React.useEffect(() => {
    if (!inspectorKey) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (!workspaceInputSurfaceIsActive(rootRef.current)) return
      const target = event.target
      if (isShortcutTextTarget(target) || (target instanceof HTMLElement && target.closest('[role="dialog"], [role="menu"]'))) return
      if (event.key === 'Escape') {
        setInspectorKey(null)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || (event.key !== '[' && event.key !== ']')) return
      const navigable = detailNavigableCards(model.sections)
      const currentIndex = navigable.findIndex((candidate) => candidate.key === inspectorKey)
      if (currentIndex < 0) return
      const next = navigable[currentIndex + (event.key === ']' ? 1 : -1)]
      if (!next) return
      event.preventDefault()
      setInspectorKey(next.key)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inspectorKey, model.sections, setInspectorKey])
  React.useLayoutEffect(() => {
    const element = rootRef.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setRootWidth(element.clientWidth))
    observer.observe(element)
    setRootWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])
  React.useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    setWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [card, model.sections.length])

  const columns = columnsFor(width)
  const rows = React.useMemo(() => buildListRows(model, columns, collapsed), [collapsed, columns, model])
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rows[index]?.kind === 'header' ? 56 : rows[index]?.kind === 'assets' ? 88 : CARD_MEDIA_HEIGHT + 96,
    getItemKey: (index) => rows[index]?.key ?? index,
    initialRect: { width: 1200, height: 800 },
    overscan: 4,
  })

  // A section outside the virtual window has no DOM node to scroll into view.
  React.useLayoutEffect(() => {
    if (reveal?.view !== 'list' || !scrollRef.current) return
    lastInspectedNodeIdRef.current = null
    const index = rows.findIndex((row) => row.kind === 'header' && row.section.key === reveal.key)
    if (index < 0) return
    setCollapsed((current) => {
      if (!current.has(reveal.key)) return current
      const expanded = new Set(current)
      expanded.delete(reveal.key)
      return expanded
    })
    virtualizer.scrollToIndex(index, { align: 'start' })
    useGenerationViewStore.setState({ reveal: null })
  }, [reveal, rows, virtualizer])

  // 退出详情回到网格时把刚才看过的那张卡滚回视口中央，避免虚拟列表重挂弹回顶部。
  React.useEffect(() => {
    if (card || !scrollRef.current) return
    const targetNodeId = lastInspectedNodeIdRef.current
    if (!targetNodeId) return
    lastInspectedNodeIdRef.current = null
    const index = rows.findIndex((row) =>
      (row.kind === 'cards' && row.cards.some((candidate) => candidate.nodeId === targetNodeId))
      || (row.kind === 'assets' && row.nodeIds.includes(targetNodeId)))
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'center' })
  }, [card, rows, virtualizer])

  React.useEffect(() => {
    if (!focusNodeId) return
    const index = rows.findIndex((row) =>
      (row.kind === 'cards' && row.cards.some((candidate) => candidate.nodeId === focusNodeId))
      || (row.kind === 'assets' && row.nodeIds.includes(focusNodeId)))
    if (index < 0) return
    virtualizer.scrollToIndex(index, { align: 'center' })
    setFlashNodeId(focusNodeId)
    setFocusNodeId(null)
  }, [focusNodeId, rows, virtualizer])

  React.useEffect(() => {
    if (!flashNodeId) return undefined
    const timer = window.setTimeout(() => setFlashNodeId(null), FLASH_MS)
    return () => window.clearTimeout(timer)
  }, [flashNodeId])

  if (!model.sections.length && !card) {
    return (
      <div ref={rootRef} className="h-full bg-nomi-paper p-4" data-generation-list data-list-layout="empty">
        <GenerationListEmpty onBackToCanvas={() => setView('canvas')} onCreatedNode={handleCreatedNode} />
      </div>
    )
  }

  if (card) {
    const showRail = rootWidth >= RAIL_MIN_TOTAL_WIDTH
    return (
      <div ref={rootRef} className="flex h-full min-h-0 bg-nomi-paper" data-generation-list data-list-layout="detail" aria-label={t('generationList.aria')}>
        {showRail ? <DetailRail sections={model.sections} activeKey={card.key} onSelect={(key) => setInspectorKey(key)} /> : null}
        <GenerationListDetail key={card.nodeId} card={card} onBack={() => setInspectorKey(null)} />
      </div>
    )
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-nomi-paper" data-generation-list data-list-layout="grid" aria-label={t('generationList.aria')}>
      <div ref={scrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-list-scroll>
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() + TOP_LEAD + BOTTOM_LEAD }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            if (!row) return null
            return (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                className="absolute left-0 top-0 w-full"
                style={{ transform: `translateY(${item.start + TOP_LEAD}px)`, paddingLeft: SIDE_PADDING, paddingRight: SIDE_PADDING }}
              >
                {row.kind === 'header' ? (
                  <div className={item.index === 0 ? 'pt-3' : 'pt-6'}>
                    <GenerationListSectionHeader
                      section={row.section}
                      collapsed={collapsed.has(row.section.key)}
                      onToggle={() => setCollapsed((current) => {
                        const next = new Set(current)
                        if (next.has(row.section.key)) next.delete(row.section.key)
                        else next.add(row.section.key)
                        return next
                      })}
                      onOpenAnchor={(nodeId) => setInspectorKey(nodeId)}
                      leadingAction={item.index === 0
                        ? <ListCreateMenuButton align={row.section.kind === 'ungrouped' ? 'end' : 'start'} onCreatedNode={handleCreatedNode} />
                        : undefined}
                    />
                  </div>
                ) : row.kind === 'cards' ? (
                  <div className="flex items-start pb-6 pt-3" style={{ gap: CARD_GAP }}>
                    {row.cards.map((rowCard) => (
                      <div key={rowCard.key} style={{ width: CARD_WIDTH }} className="min-w-0 max-w-full shrink-0">
                        <GenerationListCardView
                          card={rowCard}
                          flash={flashNodeId === rowCard.nodeId}
                          defaultAspect={defaults.get(row.section.key) ?? null}
                          modelLabel={modelLabel}
                          onSelect={() => setInspectorKey(rowCard.key)}
                          onOpenInCanvas={() => viewNodeInCanvas(rowCard.nodeId)}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="pb-4"><UnreferencedAssetStrip nodeIds={row.nodeIds} onOpen={(nodeId) => setInspectorKey(nodeId)} /></div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
