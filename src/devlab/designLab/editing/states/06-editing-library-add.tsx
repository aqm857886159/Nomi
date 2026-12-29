// 设计实验室 · 剪辑面 · 片库与素材库统一素材格（#509 · ChatCut 实看 2026-12-29 + 剪映对标）
//
// 顺序有意义：`labStates.mjs` 按本目录里 `NN-*.tsx` 的文件名排序解析，`editingStates.tsx` 按同样顺序拼接，
// 对不上当场红。加状态时别打乱文件名的数字前缀。
import React, { type JSX } from 'react'
import { TooltipProvider } from '../../../../design'
import { AssetGridCell } from '../../../../workbench/assets/AssetLibraryPanelParts'
import { assetPixelRatio, mediaGridColumnsClass, mediaGridIsPortrait, type AssetRef } from '../../../../workbench/assets/assetTypes'
import type { GenerationCanvasNode } from '../../../../workbench/generationCanvas/model/generationCanvasTypes'
import { ShotGrid } from '../../../../workbench/preview/PreviewSourcePanel'
import { workspacePanelFrame } from '../../../../workbench/WorkspacePanelFrame'
import { cn } from '../../../../utils/cn'
import { VIDEO } from '../../videoNodeNext/videoNodeNextFixtures'
import type { LabState } from '../../labScreen'
import { NOOP, useLabTimeline } from '../editingLabKit'

const SOURCE = 'peers/ChatCut/素材格/01-鼠标停在一格上.png（实看 2026-12-29）· peers/剪映/播放器和素材格/02-素材格.png · #509'

// 真实长宽一致的样张素材：横图全部 480×270（16:9），竖图用仓库现有真实竖画面（258×448 与 496×864）。
const LANDSCAPE_1 = new URL('../../videoNodeNext/fixtures/seg1.jpg', import.meta.url).href
const LANDSCAPE_2 = new URL('../../videoNodeNext/fixtures/seg2.jpg', import.meta.url).href
const LANDSCAPE_3 = new URL('../../videoNodeNext/fixtures/seg3.jpg', import.meta.url).href
const PORTRAIT_1 = new URL('../../../../../resources/first-film/still-1.jpg', import.meta.url).href
const PORTRAIT_2 = new URL('../../../../../resources/first-film/still-2.jpg', import.meta.url).href
const PORTRAIT_3 = new URL('../../../../../resources/first-film/still-3.jpg', import.meta.url).href
const PORTRAIT_ENDING = new URL('../../../../../resources/first-film/ending.jpg', import.meta.url).href

const LANDSCAPE_DIM = { width: 480, height: 270 } as const
const PORTRAIT_STILL_DIM = { width: 258, height: 448 } as const
const PORTRAIT_ENDING_DIM = { width: 496, height: 864 } as const

function makeShotNode({
  id,
  shotIndex,
  title,
  thumb,
  dim,
  durationSeconds,
  x,
}: {
  id: string
  shotIndex?: number
  title: string
  thumb: string
  dim: { width: number; height: number }
  durationSeconds: number
  x: number
}): GenerationCanvasNode {
  return {
    id,
    kind: 'video',
    categoryId: 'shots',
    ...(shotIndex !== undefined ? { shotIndex } : {}),
    title,
    prompt: '',
    position: { x, y: 0 },
    status: 'success',
    meta: { videoWidth: dim.width, videoHeight: dim.height },
    result: { id: `r-${id}`, type: 'video', url: VIDEO, thumbnailUrl: thumb, durationSeconds, createdAt: 1 },
  } as unknown as GenerationCanvasNode
}

const SHOT_LANDSCAPE_A = makeShotNode({ id: 'lab-shot-l1', shotIndex: 1, title: '雨夜便利店门口', thumb: LANDSCAPE_1, dim: LANDSCAPE_DIM, durationSeconds: 3.5, x: 0 })
const SHOT_LANDSCAPE_B = makeShotNode({ id: 'lab-shot-l2', shotIndex: 2, title: '街角积水倒影', thumb: LANDSCAPE_2, dim: LANDSCAPE_DIM, durationSeconds: 4.9, x: 200 })
const SHOT_LANDSCAPE_C = makeShotNode({ id: 'lab-shot-l3', shotIndex: 3, title: '收伞推门近景', thumb: LANDSCAPE_3, dim: LANDSCAPE_DIM, durationSeconds: 5.17, x: 400 })
const SHOT_PORTRAIT_A = makeShotNode({ id: 'lab-shot-p1', shotIndex: 1, title: '窗边搓手', thumb: PORTRAIT_1, dim: PORTRAIT_STILL_DIM, durationSeconds: 3.5, x: 0 })
const SHOT_PORTRAIT_B = makeShotNode({ id: 'lab-shot-p2', shotIndex: 2, title: '挤出护手霜', thumb: PORTRAIT_2, dim: PORTRAIT_STILL_DIM, durationSeconds: 4.9, x: 200 })
const SHOT_PORTRAIT_C = makeShotNode({ id: 'lab-shot-p3', shotIndex: 3, title: '窗台产品定格', thumb: PORTRAIT_ENDING, dim: PORTRAIT_ENDING_DIM, durationSeconds: 4.2, x: 400 })

const ASSET_LANDSCAPE_A: AssetRef = {
  id: 'lab-asset-l1',
  kind: 'video',
  name: '雨夜街口.mp4',
  durationSeconds: 4.83,
  renderUrl: VIDEO,
  thumbUrl: LANDSCAPE_1,
  source: 'project',
  dimensions: LANDSCAPE_DIM,
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/street.mp4' },
}

const ASSET_LANDSCAPE_B: AssetRef = {
  id: 'lab-asset-l2',
  kind: 'image',
  name: '店招空镜.jpg',
  renderUrl: LANDSCAPE_2,
  thumbUrl: LANDSCAPE_2,
  source: 'project',
  dimensions: LANDSCAPE_DIM,
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/sign.jpg' },
}

const ASSET_PORTRAIT_A: AssetRef = {
  id: 'lab-asset-p1',
  kind: 'image',
  name: '窗台静物.jpg',
  renderUrl: PORTRAIT_3,
  thumbUrl: PORTRAIT_3,
  source: 'project',
  dimensions: PORTRAIT_STILL_DIM,
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/still-3.jpg' },
}

const ASSET_PORTRAIT_B: AssetRef = {
  id: 'lab-asset-p2',
  kind: 'video',
  name: '尾镜定格.mp4',
  durationSeconds: 3.2,
  renderUrl: VIDEO,
  thumbUrl: PORTRAIT_ENDING,
  source: 'project',
  dimensions: PORTRAIT_ENDING_DIM,
  origin: { source: 'project', projectId: 'lab', relativePath: 'assets/ending.mp4' },
}

const ALL_LANDSCAPE_SHOTS = [SHOT_LANDSCAPE_A, SHOT_LANDSCAPE_B, SHOT_LANDSCAPE_C]
const ALL_PORTRAIT_SHOTS = [SHOT_PORTRAIT_A, SHOT_PORTRAIT_B, SHOT_PORTRAIT_C]
const MIXED_SHOTS = [SHOT_LANDSCAPE_A, SHOT_PORTRAIT_B, SHOT_LANDSCAPE_C]

const ALL_LANDSCAPE_ASSETS = [ASSET_LANDSCAPE_A, ASSET_LANDSCAPE_B]
const ALL_PORTRAIT_ASSETS = [ASSET_PORTRAIT_A, ASSET_PORTRAIT_B]
const MIXED_ASSETS = [ASSET_LANDSCAPE_A, ASSET_PORTRAIT_A]

function SourceShotStage({
  nodes,
  revealNodeId,
  width = 240,
}: {
  nodes: readonly GenerationCanvasNode[]
  revealNodeId?: string
  width?: number
}): JSX.Element {
  useLabTimeline()
  return (
    <div
      className={cn(workspacePanelFrame, 'overflow-hidden p-1')}
      style={{ width }}
      data-design-lab-stage="editing-source-shot"
    >
      <ShotGrid nodes={nodes} revealAddNodeId={revealNodeId} />
    </div>
  )
}

function AssetGridStage({
  assets,
  revealAssetId,
  width = 240,
}: {
  assets: readonly AssetRef[]
  revealAssetId?: string
  width?: number
}): JSX.Element {
  const portrait = mediaGridIsPortrait(assets.map(assetPixelRatio))
  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={80}>
      <div
        className={cn(workspacePanelFrame, 'overflow-hidden p-1')}
        style={{ width }}
        data-design-lab-stage="editing-asset-cell"
      >
        <div
          data-asset-grid-aspect={portrait ? '9:16' : '16:9'}
          className={cn('grid gap-x-2 gap-y-[9px] px-2.5 pb-2.5 pt-1', mediaGridColumnsClass(portrait))}
        >
          {assets.map((asset) => (
            <AssetGridCell
              key={asset.id}
              asset={asset}
              compact
              gridPortrait={portrait}
              showDuration
              revealAdd={revealAssetId === asset.id}
              onSelect={NOOP}
              onAddToTimeline={NOOP}
            />
          ))}
        </div>
      </div>
    </TooltipProvider>
  )
}

function PairedLibraryStage({
  shots,
  assets,
  revealShotId,
  revealAssetId,
}: {
  shots: readonly GenerationCanvasNode[]
  assets: readonly AssetRef[]
  revealShotId?: string
  revealAssetId?: string
}): JSX.Element {
  return (
    <div className="flex items-start gap-3" data-design-lab-stage="editing-library-paired">
      <SourceShotStage nodes={shots} revealNodeId={revealShotId} />
      <AssetGridStage assets={assets} revealAssetId={revealAssetId} />
    </div>
  )
}

export const EDITING_LIBRARY_ADD_STATES: readonly LabState[] = [
  {
    id: 'editing-source-shot-idle',
    name: '片库一格 · 平时（统一格子、原比例居中、右下时长、名字占满整行）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <SourceShotStage nodes={MIXED_SHOTS} />,
  },
  {
    id: 'editing-source-shot-hover',
    name: '片库一格 · 停上去（右上角出 24px 浅圆「+」，右下角时长不动）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <SourceShotStage nodes={MIXED_SHOTS} revealNodeId={SHOT_LANDSCAPE_A.id} />,
  },
  {
    id: 'editing-asset-cell-idle',
    name: '素材库一格 · 平时（与片库共用格子，统一 16:9、右下时长、名字对齐）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <AssetGridStage assets={MIXED_ASSETS} />,
  },
  {
    id: 'editing-asset-cell-hover',
    name: '素材库一格 · 停上去（仅一格停上去，右上角出 24px 浅圆「+」，右下角时长不动）',
    source: SOURCE,
    coverage: 'component-only',
    render: () => <AssetGridStage assets={MIXED_ASSETS} revealAssetId={ASSET_LANDSCAPE_A.id} />,
  },
  {
    id: 'editing-library-all-landscape',
    name: '片库与素材库 · 全横（16:9 同宽同高，各带一格停上去）',
    source: SOURCE,
    coverage: 'component-only',
    span: 2,
    render: () => (
      <PairedLibraryStage
        shots={ALL_LANDSCAPE_SHOTS}
        assets={ALL_LANDSCAPE_ASSETS}
        revealShotId={SHOT_LANDSCAPE_A.id}
        revealAssetId={ASSET_LANDSCAPE_A.id}
      />
    ),
  },
  {
    id: 'editing-library-all-portrait',
    name: '片库与素材库 · 全竖（9:16 同宽同高，各带一格停上去）',
    source: SOURCE,
    coverage: 'component-only',
    span: 2,
    render: () => (
      <PairedLibraryStage
        shots={ALL_PORTRAIT_SHOTS}
        assets={ALL_PORTRAIT_ASSETS}
        revealShotId={SHOT_PORTRAIT_A.id}
        revealAssetId={ASSET_PORTRAIT_B.id}
      />
    ),
  },
  {
    id: 'editing-library-mixed',
    name: '片库与素材库 · 横竖混着（按多数/平局定 16:9，竖图居中整张放、名字行对齐）',
    source: SOURCE,
    coverage: 'component-only',
    span: 2,
    render: () => (
      <PairedLibraryStage
        shots={MIXED_SHOTS}
        assets={MIXED_ASSETS}
        revealShotId={SHOT_PORTRAIT_B.id}
        revealAssetId={ASSET_PORTRAIT_A.id}
      />
    ),
  },
]
