// 设计实验室 · 剪辑面 · 片库与素材库悬停出「+」（#509 · 图 01 / 07）
//
// 顺序有意义：`labStates.mjs` 按本目录里 `NN-*.tsx` 的文件名排序解析，`editingStates.tsx` 按同样顺序拼接，
// 对不上当场红。加状态时别打乱文件名的数字前缀。
import React, { type JSX } from 'react'
import { TooltipProvider } from '../../../../design'
import { AssetGridCell } from '../../../../workbench/assets/AssetLibraryPanelParts'
import type { AssetRef } from '../../../../workbench/assets/assetTypes'
import type { GenerationCanvasNode } from '../../../../workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../../../workbench/generationCanvas/store/generationCanvasStore'
import { ShotGrid } from '../../../../workbench/preview/PreviewSourcePanel'
import { workspacePanelFrame } from '../../../../workbench/WorkspacePanelFrame'
import { cn } from '../../../../utils/cn'
import { THUMBS, VIDEO } from '../../videoNodeNext/videoNodeNextFixtures'
import type { LabState } from '../../labScreen'
import { NOOP, useLabTimeline } from '../editingLabKit'

const SOURCE = 'designs/preview/2026-12-26-editing/01-选中一镜.png · 07-什么都没选正聊到一半.png · #509'

const PORTRAIT_SHOT_ID = 'lab-source-shot-1'
const LANDSCAPE_SHOT_ID = 'lab-source-shot-3'

const LAB_SOURCE_NODES: GenerationCanvasNode[] = [
  {
    id: PORTRAIT_SHOT_ID,
    kind: 'video',
    categoryId: 'shots',
    shotIndex: 1,
    title: '外面没下雨',
    prompt: '',
    position: { x: 0, y: 0 },
    status: 'success',
    meta: { videoWidth: 720, videoHeight: 1280 },
    result: { id: 'r-1', type: 'video', url: VIDEO, thumbnailUrl: THUMBS[0], durationSeconds: 3.5, createdAt: 1 },
  },
  {
    id: 'lab-source-shot-2',
    kind: 'video',
    categoryId: 'shots',
    shotIndex: 2,
    title: '可我还是湿的',
    prompt: '',
    position: { x: 200, y: 0 },
    status: 'success',
    meta: { videoWidth: 720, videoHeight: 1280 },
    result: { id: 'r-2', type: 'video', url: VIDEO, thumbnailUrl: THUMBS[1], durationSeconds: 4.9, createdAt: 1 },
  },
  {
    id: LANDSCAPE_SHOT_ID,
    kind: 'video',
    title: '雨夜便利店门口',
    prompt: '',
    position: { x: 0, y: 200 },
    status: 'success',
    meta: { videoWidth: 1280, videoHeight: 720 },
    result: { id: 'r-3', type: 'video', url: VIDEO, thumbnailUrl: THUMBS[2], durationSeconds: 5.17, createdAt: 1 },
  },
] as unknown as GenerationCanvasNode[]

const LAB_ASSET_PORTRAIT: AssetRef = {
  id: 'lab-asset-portrait',
  kind: 'image',
  name: '门口背影.png',
  renderUrl: THUMBS[0]!,
  thumbUrl: THUMBS[0]!,
  source: 'project',
  dimensions: { width: 720, height: 1280 },
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/door.png' },
}

const LAB_ASSET_LANDSCAPE: AssetRef = {
  id: 'lab-asset-landscape',
  kind: 'video',
  name: '雨夜街口.mp4',
  durationSeconds: 4.83,
  renderUrl: VIDEO,
  thumbUrl: THUMBS[2]!,
  source: 'project',
  dimensions: { width: 1280, height: 720 },
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/street.mp4' },
}

function SourceShotCell({ hover }: { hover: boolean }): JSX.Element {
  useLabTimeline()
  React.useMemo(() => {
    useGenerationCanvasStore.setState({ nodes: LAB_SOURCE_NODES, edges: [], selectedNodeIds: [] })
    return null
  }, [])
  return (
    <div
      className={cn(workspacePanelFrame, 'overflow-hidden p-1')}
      style={{ width: 240 }}
      data-design-lab-stage="editing-source-shot"
    >
      <ShotGrid revealAddNodeId={hover ? PORTRAIT_SHOT_ID : undefined} />
    </div>
  )
}

function AssetCellStage({ hover }: { hover: boolean }): JSX.Element {
  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={80}>
      <div
        className={cn(workspacePanelFrame, 'grid grid-cols-2 gap-2.5 p-2.5')}
        style={{ width: 240 }}
        data-design-lab-stage="editing-asset-cell"
      >
        <AssetGridCell
          asset={LAB_ASSET_PORTRAIT}
          compact
          showDuration
          revealAdd={hover}
          onSelect={NOOP}
          onAddToTimeline={NOOP}
        />
        <AssetGridCell
          asset={LAB_ASSET_LANDSCAPE}
          compact
          showDuration
          revealAdd={hover}
          onSelect={NOOP}
          onAddToTimeline={NOOP}
        />
      </div>
    </TooltipProvider>
  )
}

export const EDITING_LIBRARY_ADD_STATES: readonly LabState[] = [
  {
    id: 'editing-source-shot-idle',
    name: '片库一格 · 平时（无「加入」，名字占满整行，右下写时长）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <SourceShotCell hover={false} />,
  },
  {
    id: 'editing-source-shot-hover',
    name: '片库一格 · 停上去（画面右下角出圆「+」，时长让开）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <SourceShotCell hover />,
  },
  {
    id: 'editing-asset-cell-idle',
    name: '素材库一格 · 平时（无「加入」，名字与时长照旧）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <AssetCellStage hover={false} />,
  },
  {
    id: 'editing-asset-cell-hover',
    name: '素材库一格 · 停上去（画面右下角出圆「+」）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <AssetCellStage hover />,
  },
]
