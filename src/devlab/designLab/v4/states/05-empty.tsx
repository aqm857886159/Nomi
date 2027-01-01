// 设计实验室 · Agent 面板 v4 · 对话还空着的几格（用户 2026-12-27 定的「照着一条，拍你的」）。有镜头时这一格什么都不放，只有输入框上那张下一步卡。
//
// 走 `ShellStage`（真投影 store + 真 shell），不是给面板喂 props：这一格出不出现由「宿主真相里一条都没有」决定，
// 说哪一页由画布和时间轴决定，喂 `flow={[]}` 证不了这两件事。
import React, { type JSX } from 'react'
import type { LabState } from '../../labScreen'
import { useGenerationCanvasStore } from '../../../../workbench/generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../../../workbench/generationCanvas/model/generationCanvasTypes'
import type { ResidentSurface } from '../../../../workbench/ai/resident/residentShellDisplay'
import { FIRST_FILMS } from '../../../../workbench/ai/v4/agentPanelV4EmptyState'
import { ShellStage, labHostState } from '../agentPanelV4LabHost'

const SOURCE = '2026-12-27 用户拍板 · 助手第一次打开 / 新对话'

/** 九镜，拍好六镜（画面借随包那三条短片的静帧）。 */
const SHOTS = Array.from({ length: 9 }, (_, index) => ({
  id: `lab-empty-shot-${index}`, kind: 'video', title: '', categoryId: 'shots', shotIndex: index + 1,
  position: { x: index * 200, y: 0 }, size: { width: 180, height: 320 },
  ...([4, 7, 8].includes(index) ? {} : { result: {
    id: `lab-empty-result-${index}`, type: 'video', url: FIRST_FILMS[index % 3].film, thumbnailUrl: FIRST_FILMS[index % 3].still, createdAt: 1,
  } }),
})) as unknown as GenerationCanvasNode[]

function Empty({ surface, nodes = [], width, height = 780 }: { surface: ResidentSurface; nodes?: GenerationCanvasNode[]; width?: number; height?: number }): JSX.Element {
  React.useMemo(() => useGenerationCanvasStore.setState({ nodes, edges: [] }), [nodes])
  return <ShellStage surface={surface} snapshot={labHostState({ items: [] })} width={width} height={height} />
}

export const V4_EMPTY_STATES: readonly LabState[] = [
  {
    id: 'v4-empty-first-time',
    name: '第一次打开 · 照着一条，拍你的',
    source: SOURCE,
    coverage: 'shell',
    span: 2,
    render: () => <Empty surface="creation" />,
  },
  {
    id: 'v4-empty-first-time-narrow',
    name: '第一次打开 · 最窄 300',
    source: SOURCE,
    coverage: 'shell',
    span: 2,
    render: () => <Empty surface="creation" width={300} />,
  },
  {
    id: 'v4-empty-first-time-short',
    name: '第一次打开 · 窗口矮',
    source: SOURCE,
    coverage: 'shell',
    span: 2,
    render: () => <Empty surface="creation" height={520} />,
  },
  {
    id: 'v4-empty-new-talk',
    name: '开新对话 · 九镜拍好六镜（只有下一步卡）',
    source: SOURCE,
    coverage: 'shell',
    span: 2,
    render: () => <Empty surface="generation" nodes={SHOTS} />,
  },
  {
    id: 'v4-empty-canvas-teaches',
    name: '画布还空着 · 主区在教第一步，这边只站纸人',
    source: SOURCE,
    coverage: 'shell',
    span: 2,
    render: () => <Empty surface="generation" />,
  },
]
