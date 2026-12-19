// 生成底栏「整组折行」出样（任务书 I-bar-wrap-sample 第 4 步）：画布生成框（600 定宽浮框）放不下一行时多一行的样子。
// 同一格在 main（单行 + 模型名省略）和本分支（整组折行）上各截一次，左右并排；英文由证据脚本加 `?lang=en` 再截一遍。
// 名字：目录里实测最宽的视频 / 图片模型名（2026-12-17 实验室量，英文「Grok Imagine Video 1.5 (Official)」183px、
// 「Grok Imagine Image 2.0 (Official)」186px），以及往目录夹具里注入的约 40 字符长名（让位代码不动）。参数都取最长值。
import React from 'react'
import { ComposerB3Stage, type B3Scenario } from '../nodeComposerB3LabKit'
import type { LabState } from '../../labScreen'
import { scenarioFor } from './05-composer-params'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'

const SOURCE = 'docs/engineering/direction-checks/2026-12-17-composer-bar-wrap.md（D-1220：画布生成框名字写全，放不下多一行）'
const MIRRORS = ['src/workbench/generationCanvas/nodes/InlineParameterBar.tsx:468']
/** 任务书 ★9 第 3 条的注入名（约 40 字符）。 */
export const INJECTED_LONG_MODEL_NAME = 'Seedance 2.0 Pro (RunningHub Relay Channel)'
const stage = (scenario: B3Scenario): (() => React.JSX.Element) => () => <ComposerB3Stage scenario={scenario} />
/**
 * 竖向比例的图片节点有 450 多高，会把生成框挤出 640 高的实验室格（截出来只有节点、看不到底栏）：
 * 比例这一格换成档案里字最长的横向值，别的参数照旧取最长。
 */
function landscape(scenario: B3Scenario): B3Scenario {
  const mode = MODEL_ARCHETYPES.find((candidate) => candidate.id === scenario.archetypeId)?.modes.find((candidate) => candidate.id === scenario.modeId)
  const params = { ...scenario.params }
  for (const param of mode?.params ?? []) {
    const wide = param.options.map((option) => String(option.value)).filter((value) => {
      const ratio = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value)
      return Boolean(ratio && Number(ratio[1]) > Number(ratio[2]))
    })
    if (wide.length && param.key in params) params[param.key] = [...wide].sort((a, b) => b.length - a.length)[0]
  }
  return { ...scenario, params }
}

export const COMPOSER_BAR_WRAP_STATES: readonly LabState[] = [
  {
    id: 'cp-wrap-canvas-longest-video',
    name: '整组折行出样 · 画布生成框 · 目录里最宽的视频模型名（Grok Imagine Video 1.5 官方）× 文生视频 × 参数最长值',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage(scenarioFor({ archetypeId: 'grok-imagine-video-1.5-official', modeId: 't2v' })),
  },
  {
    id: 'cp-wrap-canvas-longest-image',
    name: '整组折行出样 · 画布生成框 · 目录里最宽的图片模型名（Grok Imagine Image 2.0 官方）× 图生图 × 参数最长值（比例取最长的横向值，竖图节点会把生成框挤出实验室格）',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage(landscape(scenarioFor({ archetypeId: 'grok-imagine-image-2.0-official', modeId: 'i2i' }))),
  },
  {
    id: 'cp-wrap-canvas-injected',
    name: '整组折行出样 · 画布生成框 · 注入约 40 字符长名（Seedance 2.5 档案）× 文生视频 × 参数最长值',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage({ ...scenarioFor({ archetypeId: 'seedance-2.5-apimart', modeId: 't2v' }), modelLabel: INJECTED_LONG_MODEL_NAME }),
  },
]
