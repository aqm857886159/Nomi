import React from 'react'
import type { LabState } from '../../labScreen'
import type { ModelOption } from '../../../../config/models'
import type { PlanAnchor } from '../../../../workbench/generationCanvas/agent/storyboardPlan'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import { labAnchorRuntime, labShot } from '../../storyboard/storyboardFixtures'
import { LabLocaleGate } from '../../labLocaleGate'
import { LayoutAnchors, LayoutRows } from '../storyboardLayoutLabKit'
import { layoutPlan } from '../storyboardLayoutFixtures'

/**
 * 底栏「谁先让、让到哪」在分镜行 / 参考卡上的量具（2026-11-14 参数面板验收条件 1 + 边界表）：
 * 目录 = 每个档案一行（名字读档案本身），一格只摆一镜 / 一张卡，换档案 × 方式 × 宽度由走查经 `window.__sblYield.set` 来。
 * 宽度是**真窗里的行宽**（分镜行宽 = 参考区宽）。真窗实测（2026-11-14，窗口最小宽 700 合入后；整片画幅 16:9，2026-12-20 真窗复核同数）：
 * 底栏宽跟缩略图列走：画幅「按模型默认」时缩略图跟模型走，12-20 真窗那六镜都出竖图，缩略图窄约 77px，同样 598 的行底栏是 419；这里按 16:9 排，量更窄的那一种。
 * 窗口 700 → 行宽 598 → 底栏 342；窗口 1060–1100 停靠 Agent → 行宽 650 → 底栏 394；窗口 1280 停靠 Agent → 行宽 716 → 底栏 460；任何窗口宽都不进紧凑档（行宽 < 520）。
 * 取景框的 1px 边框（2）、参考区外面实验室自己加的 p-3（24）再加实测差的 2 由 labFrameWidth 补回去，两种宿主的底栏都和真窗一样宽（走查核 342 / 394）。
 */
export const REAL_NARROWEST_ROW = 598
const LAB_FRAME_BORDER = 2
const LAB_ANCHOR_PADDING = 26
export const labFrameWidth = (combo: YieldCombo): number => combo.width + LAB_FRAME_BORDER + (combo.host === 'anchor' ? LAB_ANCHOR_PADDING : 0)

const SOURCE = 'docs/design/boards/2026-11-14-composer-params/ComposerParams.board.json（便签「边界表」：最窄容器 × 最长名字）'
const ROW = 'src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:384'

const catalog = (kind: 'video' | 'image'): ModelOption[] => MODEL_ARCHETYPES.filter((archetype) => archetype.kind === kind).map((archetype) => ({
  value: archetype.id, modelKey: archetype.id, vendor: 'apimart', vendorName: 'APIMart', label: archetype.label, kind, meta: { archetypeId: archetype.id },
}))
export const YIELD_MODELS = { video: catalog('video'), image: catalog('image') }

/** generated = 这一镜已生成：「生成」钮的位置换成「已生成」小标（StoryboardShotRow.statusTag），小标占的宽照样要让模型名完整。 */
export type YieldCombo = { host: 'shot' | 'anchor'; kind: 'video' | 'image'; archetypeId: string; modeId: string; width: number; generated?: boolean }

const PROMPT = '林薇冲进后巷，镜头跟拍，雨水溅起，霓虹在积水里晃'

export function YieldCell({ combo }: { combo: YieldCombo }): React.JSX.Element {
  const archetype = MODEL_ARCHETYPES.find((candidate) => candidate.id === combo.archetypeId)!
  if (combo.host === 'anchor') {
    const anchor: PlanAnchor = { id: 'a-yield', kind: 'character', name: '林薇', description: '短发，深色风衣，眼神冷', carrier: 'visual', modelKey: archetype.id, modelVendor: 'apimart', params: {} }
    return <LayoutAnchors cards={[labAnchorRuntime(anchor)]} aspect="16:9" width={labFrameWidth(combo)} imageModels={YIELD_MODELS.image} />
  }
  const shot = labShot({
    index: 1, shotKind: archetype.kind === 'image' ? 'image' : 'video', modelKey: archetype.id, modelVendor: 'apimart', modeId: combo.modeId,
    anchorIds: [], prompt: PROMPT, referenceBindings: {}, ...(archetype.kind === 'image' ? { durationSec: 3 } : {}),
  })
  return <LayoutRows plan={layoutPlan('16:9', [shot])} width={labFrameWidth(combo)} models={YIELD_MODELS} {...(combo.generated ? { execs: { 1: { status: 'done' } } } : {})} />
}

declare global {
  interface Window { __sblYield?: { combos: (width: number) => YieldCombo[]; set: (combo: YieldCombo) => void; modeCount: (archetypeId: string) => number } }
}

function combosAt(width: number): YieldCombo[] {
  const generated = (archetype: (typeof MODEL_ARCHETYPES)[number]): YieldCombo => ({
    host: 'shot', kind: archetype.kind === 'image' ? 'image' : 'video', archetypeId: archetype.id, modeId: archetype.defaultModeId ?? archetype.modes[0]!.id, width, generated: true,
  })
  return MODEL_ARCHETYPES.flatMap((archetype): YieldCombo[] => {
    if (archetype.kind === 'video') return [...archetype.modes.map((mode): YieldCombo => ({ host: 'shot', kind: 'video', archetypeId: archetype.id, modeId: mode.id, width })), generated(archetype)]
    if (archetype.kind === 'image') {
      // 图片镜也有方式格（带字、没有图标），每种方式名宽不一样，逐个摆；参考卡照旧只摆默认那种。
      const modeId = archetype.defaultModeId ?? archetype.modes[0]!.id
      return [
        ...archetype.modes.map((mode): YieldCombo => ({ host: 'shot', kind: 'image', archetypeId: archetype.id, modeId: mode.id, width })),
        { host: 'anchor', kind: 'image', archetypeId: archetype.id, modeId, width },
        generated(archetype),
      ]
    }
    return []
  })
}

const modeCount = (archetypeId: string): number => MODEL_ARCHETYPES.find((archetype) => archetype.id === archetypeId)?.modes.length ?? 0

function MatrixStage(): React.JSX.Element {
  const [combo, setCombo] = React.useState<YieldCombo>(() => combosAt(REAL_NARROWEST_ROW)[0]!)
  React.useEffect(() => {
    window.__sblYield = { combos: combosAt, set: setCombo, modeCount }
    return () => { delete window.__sblYield }
  }, [])
  const id = `${combo.host}:${combo.archetypeId}/${combo.modeId}@${combo.width}${combo.generated ? '+done' : ''}`
  return <div data-sbl-yield={id}><YieldCell key={id} combo={combo} /></div>
}

/** 边界表格子：真实最窄的分镜行（窗口 700，行宽 598）× 名字最长的视频档案 × 它名字最长的方式。 */
function longestVideoCombo(): YieldCombo {
  const archetype = MODEL_ARCHETYPES.filter((candidate) => candidate.kind === 'video').sort((a, b) => b.label.length - a.label.length)[0]!
  const mode = [...archetype.modes].sort((a, b) => b.vendorTerm.length - a.vendorTerm.length)[0]!
  return { host: 'shot', kind: 'video', archetypeId: archetype.id, modeId: mode.id, width: REAL_NARROWEST_ROW }
}

export const YIELD_STATES: readonly LabState[] = [
  {
    id: 'sbl-yield-matrix',
    name: '让法量具（走查用）：window.__sblYield.set(宿主, 档案, 方式, 行宽) 换组合，目录是每个档案一行',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <MatrixStage />,
  },
  {
    id: 'sbl-yield-narrowest-longest-zh',
    name: '边界 · 真实最窄的分镜行（窗口 700，行宽 598）× 名字最长的视频模型 × 最长方式名（中文浅色）',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <YieldCell combo={longestVideoCombo()} />,
  },
  {
    id: 'sbl-yield-narrowest-longest-en',
    name: '边界 · 真实最窄的分镜行（窗口 700，行宽 598）× 名字最长的视频模型 × 最长方式名（英文深色）',
    source: SOURCE, mirrors: ROW, coverage: 'component-only', scheme: 'dark',
    render: () => <LabLocaleGate locale="en"><YieldCell combo={longestVideoCombo()} /></LabLocaleGate>,
  },
]
