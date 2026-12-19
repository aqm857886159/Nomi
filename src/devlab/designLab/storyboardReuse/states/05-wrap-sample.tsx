import React from 'react'
import type { LabState } from '../../labScreen'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import { labShot } from '../../storyboard/storyboardFixtures'
import { LayoutRows } from '../storyboardLayoutLabKit'
import { layoutPlan } from '../storyboardLayoutFixtures'
import { YIELD_MODELS, YieldCell, type YieldCombo } from './04-yield'

/**
 * 生成底栏「整组折行」出样（任务书 I-bar-wrap-sample 第 4 步）：同一组格子在 main（单行 + 模型名省略）和本分支（整组折行）上各截一次，左右并排。
 * 宽度是真窗里的行宽：581 = 窗口 700 + Windows 常驻滚动条，598 = 窗口 700，650 = 窗口 1060–1100 停靠 Agent。
 * 名字：GPT Image 2.6 Flare（夜跑 CI 上被省略的那一格），以及目录里实测最宽的图片模型名（2026-12-17 实验室量：
 * 中文「Qwen-Image 2.0 (RunningHub)」175px，英文「Grok Imagine Image 2.0 (Official)」186px；按语言各取最宽的那个）。
 * 英文由证据脚本加 `?lang=en` 再截一遍（LayoutStage 读它）。
 */
const SOURCE = 'docs/engineering/direction-checks/2026-12-17-composer-bar-wrap.md（D-1220：名字写全，一行放不下整组折两行）'
const ROW = 'src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:468'
const WIDTHS = [581, 598, 650] as const
const FLARE = 'gpt-image-2.6-flare'
const english = (): boolean => new URL(window.location.href).searchParams.get('lang') === 'en'
const longestImage = (): string => (english() ? 'grok-imagine-image-2.0-official' : 'rh-qwen-image-2.0')

type SampleHost = 't2i' | 'i2i' | 'anchor' | 'done'
const HOST_NAME: Record<SampleHost, string> = { t2i: '镜头 · 文生图', i2i: '镜头 · 图生图', anchor: '参考卡', done: '镜头 · 已生成' }

function comboFor(archetypeId: string, host: SampleHost, width: number): YieldCombo {
  const archetype = MODEL_ARCHETYPES.find((candidate) => candidate.id === archetypeId)!
  const modeId = archetype.modes[host === 'i2i' ? Math.min(1, archetype.modes.length - 1) : 0]!.id
  return { host: host === 'anchor' ? 'anchor' : 'shot', kind: 'image', archetypeId, modeId, width, ...(host === 'done' ? { generated: true } : {}) }
}

function WidthStack({ archetypeId, host }: { archetypeId: () => string; host: SampleHost }): React.JSX.Element {
  const id = archetypeId()
  return (
    <div className="flex flex-col gap-3 bg-nomi-paper p-3" data-wrap-sample={`${id}/${host}`}>
      {WIDTHS.map((width) => (
        <div key={width} data-wrap-sample-width={width}>
          <div className="mb-1 text-micro text-nomi-ink-40">{`行宽 ${width} · ${HOST_NAME[host]}`}</div>
          <YieldCell combo={comboFor(id, host, width)} />
        </div>
      ))}
    </div>
  )
}

/** 一整张分镜表：常见模型和长名字混排，窄窗里有的行一行、有的行两行。 */
function tableShots(): ReturnType<typeof labShot>[] {
  const prompt = '林薇冲进后巷，镜头跟拍，雨水溅起，霓虹在积水里晃'
  const rows: { archetypeId: string; kind: 'video' | 'image'; modeId: string }[] = [
    { archetypeId: 'seedance-2.5-apimart', kind: 'video', modeId: 't2v' },
    { archetypeId: FLARE, kind: 'image', modeId: 't2i' },
    { archetypeId: 'kling-v4-flash', kind: 'video', modeId: MODEL_ARCHETYPES.find((a) => a.id === 'kling-v4-flash')!.modes[0]!.id },
    { archetypeId: longestImage(), kind: 'image', modeId: MODEL_ARCHETYPES.find((a) => a.id === longestImage())!.modes[1]!.id },
    { archetypeId: 'grok-imagine-video-1.5-official', kind: 'video', modeId: 't2v' },
    { archetypeId: 'veo3.1-fast-official', kind: 'video', modeId: MODEL_ARCHETYPES.find((a) => a.id === 'veo3.1-fast-official')!.modes[0]!.id },
  ]
  return rows.map((row, index) => labShot({
    index: index + 1, shotKind: row.kind, modelKey: row.archetypeId, modelVendor: 'apimart', modeId: row.modeId,
    anchorIds: [], prompt, referenceBindings: {}, ...(row.kind === 'image' ? { durationSec: 3 } : {}),
  }))
}

function TableSample({ width }: { width: number }): React.JSX.Element {
  return <LayoutRows plan={layoutPlan('16:9', tableShots())} width={width + 2} models={YIELD_MODELS} execs={{ 6: { status: 'done' } }} />
}

export const WRAP_SAMPLE_STATES: readonly LabState[] = [
  {
    id: 'sbl-wrap-flare-t2i',
    name: '整组折行出样 · GPT Image 2.6 Flare × 镜头 · 文生图 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={() => FLARE} host="t2i" />,
  },
  {
    id: 'sbl-wrap-flare-i2i',
    name: '整组折行出样 · GPT Image 2.6 Flare × 镜头 · 图生图 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={() => FLARE} host="i2i" />,
  },
  {
    id: 'sbl-wrap-flare-anchor',
    name: '整组折行出样 · GPT Image 2.6 Flare × 参考卡 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={() => FLARE} host="anchor" />,
  },
  {
    id: 'sbl-wrap-flare-done',
    name: '整组折行出样 · GPT Image 2.6 Flare × 镜头 · 已生成 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={() => FLARE} host="done" />,
  },
  {
    id: 'sbl-wrap-longest-t2i',
    name: '整组折行出样 · 目录里最宽的图片模型名 × 镜头 · 文生图 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={longestImage} host="t2i" />,
  },
  {
    id: 'sbl-wrap-longest-i2i',
    name: '整组折行出样 · 目录里最宽的图片模型名 × 镜头 · 图生图 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={longestImage} host="i2i" />,
  },
  {
    id: 'sbl-wrap-longest-anchor',
    name: '整组折行出样 · 目录里最宽的图片模型名 × 参考卡 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={longestImage} host="anchor" />,
  },
  {
    id: 'sbl-wrap-longest-done',
    name: '整组折行出样 · 目录里最宽的图片模型名 × 镜头 · 已生成 × 行宽 581 / 598 / 650',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <WidthStack archetypeId={longestImage} host="done" />,
  },
  {
    id: 'sbl-wrap-table-581',
    name: '整组折行出样 · 整张分镜表（常见模型和长名字混排）· 行宽 581',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <TableSample width={581} />,
  },
  {
    id: 'sbl-wrap-table-598',
    name: '整组折行出样 · 整张分镜表（常见模型和长名字混排）· 行宽 598',
    source: SOURCE, mirrors: ROW, coverage: 'component-only',
    render: () => <TableSample width={598} />,
  },
]
