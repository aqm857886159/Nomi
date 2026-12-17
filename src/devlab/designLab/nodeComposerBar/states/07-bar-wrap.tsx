// 生成底栏「整组折行」出样（任务书 I-bar-wrap-sample 第 4 步）：画布生成框（600 定宽浮框）放不下一行时多一行的样子。
// 同一格在 main（单行 + 模型名省略）和本分支（整组折行）上各截一次，左右并排；英文由证据脚本加 `?lang=en` 再截一遍。
// 名字：目录里实测最宽的视频 / 图片模型名（2026-12-17 实验室量，英文「Grok Imagine Video 1.5 (Official)」183px、
// 「Grok Imagine Image 2.0 (Official)」186px），以及往目录夹具里注入的约 40 字符长名（让位代码不动）。参数都取最长值。
import React from 'react'
import { ComposerB3Stage, type B3Scenario } from '../nodeComposerB3LabKit'
import type { LabState } from '../../labScreen'
import { scenarioFor } from './05-composer-params'

const SOURCE = '/Users/aoqimin/Nomi-coord/tmp/bar-yield-class/I-bar-wrap-sample.md（第 4 步出样：画布生成框多一行）'
const MIRRORS = ['src/workbench/generationCanvas/nodes/InlineParameterBar.tsx']
/** 任务书 ★9 第 3 条的注入名（约 40 字符）。 */
export const INJECTED_LONG_MODEL_NAME = 'Seedance 2.0 Pro (RunningHub Relay Channel)'
const stage = (scenario: B3Scenario): (() => React.JSX.Element) => () => <ComposerB3Stage scenario={scenario} />

export const COMPOSER_BAR_WRAP_STATES: readonly LabState[] = [
  {
    id: 'cp-wrap-canvas-longest-video',
    name: '整组折行出样 · 画布生成框 · 目录里最宽的视频模型名（Grok Imagine Video 1.5 官方）× 文生视频 × 参数最长值',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage(scenarioFor({ archetypeId: 'grok-imagine-video-1.5-official', modeId: 't2v' })),
  },
  {
    id: 'cp-wrap-canvas-longest-image',
    name: '整组折行出样 · 画布生成框 · 目录里最宽的图片模型名（Grok Imagine Image 2.0 官方）× 图生图 × 参数最长值',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage(scenarioFor({ archetypeId: 'grok-imagine-image-2.0-official', modeId: 'i2i' })),
  },
  {
    id: 'cp-wrap-canvas-injected',
    name: '整组折行出样 · 画布生成框 · 注入约 40 字符长名（Seedance 2.5 档案）× 文生视频 × 参数最长值',
    source: SOURCE, mirrors: MIRRORS, coverage: 'shell', scheme: 'light', capture: 'viewport',
    render: stage({ ...scenarioFor({ archetypeId: 'seedance-2.5-apimart', modeId: 't2v' }), modelLabel: INJECTED_LONG_MODEL_NAME }),
  },
]
