// 设计实验室 · 「旧模型下架」拍板稿（docs/design/boards/2026-12-05/RetiredModels.board.json）。
//
// 每处「今天」（现役节点本体 + 老用户夹具 meta，shell）对「改后」（同一批生产组件传新 props，component-only：接线等拍板）。
// 顺序有意义：labStates.mjs 按文件名排序解析本目录，汇总口 `retiredModelsStates.tsx` 按同样顺序拼接。
import React from 'react'
import type { LabState } from '../../labScreen'
import { RetiredComposerAfterStage, RetiredFailureAfterStage, RetiredNodeTodayStage, RetiredSettingsStage } from '../retiredModelsLabKit'

const TODAY = '现役 BaseGenerationNode + 老用户夹具 tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes（今天的样子；生成框已接下架表，模型格「今天」几格的 key 加尾巴 ~before-retirement-table = 没命中下架表时走的同一条老路径）'
const AFTER_CELL = 'docs/plan/2026-12-05-retire-old-models.md · InlineParameterBar 新 prop unavailableModel（原名 = 下架表 label）'
const AFTER_FAIL = 'docs/plan/2026-12-05-retire-old-models.md · NodeErrorReport 新 prop retiredSuccessor（后继名 = 目录现役行 labelZh）'
const SETTINGS = 'docs/plan/2026-12-05-retire-old-models.md · DefaultGenerationModelsSection 新 prop retiredLookup'

export const RETIRED_MODEL_STATES: readonly LabState[] = [
  // ── 模型格 · 图片节点（Nano Banana 第一代）
  {
    id: 'retired-01-image-today',
    name: '图片节点 · 今天：模型格写「自动 · X」，看不出原来用的是谁',
    source: TODAY,
    coverage: 'shell',
    render: () => <RetiredNodeTodayStage caseId="nano-banana" />,
  },
  {
    id: 'retired-02-image-today-menu',
    name: '图片节点 · 今天：模型菜单点开，勾在「自动」上',
    source: TODAY,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <RetiredNodeTodayStage caseId="nano-banana" open />,
  },
  {
    id: 'retired-03-image-after',
    name: '图片节点 · 改后：模型格写原名 Nano Banana + 红色「已下线」',
    source: AFTER_CELL,
    coverage: 'component-only',
    render: () => <RetiredComposerAfterStage caseId="nano-banana" />,
  },
  {
    id: 'retired-04-image-after-menu',
    name: '图片节点 · 改后：菜单顶上一行原名（灰、点不了、行尾「已下线」），新节点照样选不到',
    source: AFTER_CELL,
    coverage: 'component-only',
    capture: 'viewport',
    render: () => <RetiredComposerAfterStage caseId="nano-banana" open />,
  },
  // ── 模型格 · 音频节点（Suno V5.5）
  {
    id: 'retired-05-audio-today',
    name: '音频节点 · 今天：模型格写「选择模型」',
    source: TODAY,
    coverage: 'shell',
    render: () => <RetiredNodeTodayStage caseId="suno" />,
  },
  {
    id: 'retired-06-audio-today-menu',
    name: '音频节点 · 今天：模型菜单点开',
    source: TODAY,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <RetiredNodeTodayStage caseId="suno" open />,
  },
  {
    id: 'retired-07-audio-after',
    name: '音频节点 · 改后：模型格写原名 Suno V5.5 +「已下线」',
    source: AFTER_CELL,
    coverage: 'component-only',
    render: () => <RetiredComposerAfterStage caseId="suno" />,
  },
  {
    id: 'retired-08-audio-after-menu',
    name: '音频节点 · 改后：菜单点开',
    source: AFTER_CELL,
    coverage: 'component-only',
    capture: 'viewport',
    render: () => <RetiredComposerAfterStage caseId="suno" open />,
  },
  // ── 模型格 · 英文 / 暗色 / 边界
  {
    id: 'retired-09-image-after-en',
    name: '图片节点 · 改后 · 英文',
    source: AFTER_CELL,
    coverage: 'component-only',
    render: () => <RetiredComposerAfterStage caseId="nano-banana" locale="en" />,
  },
  {
    id: 'retired-10-image-after-menu-en',
    name: '图片节点 · 改后 · 英文 · 菜单（最长名 Grok Imagine Image 2.0 官方 在列）',
    source: AFTER_CELL,
    coverage: 'component-only',
    capture: 'viewport',
    render: () => <RetiredComposerAfterStage caseId="nano-banana" locale="en" open />,
  },
  {
    id: 'retired-11-sfx-after-en',
    name: '边界 · 音效节点 · 英文：节点里最长的原名 Suno Sounds V5.5 + Removed',
    source: AFTER_CELL,
    coverage: 'component-only',
    render: () => <RetiredComposerAfterStage caseId="suno-sfx" locale="en" />,
  },
  {
    id: 'retired-12-image-after-dark',
    name: '图片节点 · 改后 · 暗色 · 菜单',
    source: AFTER_CELL,
    coverage: 'component-only',
    scheme: 'dark',
    capture: 'viewport',
    render: () => <RetiredComposerAfterStage caseId="nano-banana" open />,
  },
  // ── 失败卡
  {
    id: 'retired-13-image-fail-today',
    name: '图片节点失败卡 · 今天：主按钮「换个模型」，自己去菜单里找',
    source: TODAY,
    coverage: 'shell',
    render: () => <RetiredNodeTodayStage caseId="nano-banana" error />,
  },
  {
    id: 'retired-14-image-fail-after',
    name: '图片节点失败卡 · 改后：主按钮「换成 Nano Banana 2.1 Ext」，点了只换不跑',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="nano-banana" />,
  },
  {
    id: 'retired-15-audio-fail-today',
    name: '音频节点失败卡 · 今天',
    source: TODAY,
    coverage: 'shell',
    render: () => <RetiredNodeTodayStage caseId="suno" error />,
  },
  {
    id: 'retired-16-audio-fail-after',
    name: '音频节点失败卡 · 改后：「换成 Suno V6.1」',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="suno" />,
  },
  {
    id: 'retired-17-image-fail-after-en',
    name: '图片节点失败卡 · 改后 · 英文',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="nano-banana" locale="en" />,
  },
  {
    id: 'retired-18-audio-fail-after-dark',
    name: '音频节点失败卡 · 改后 · 暗色',
    source: AFTER_FAIL,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <RetiredFailureAfterStage caseId="suno" />,
  },
  {
    id: 'retired-19-fail-no-successor',
    name: '失败卡 · 没有后继（Imagen 4，上游 404 下架）：维持「换个模型」',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="imagen-4" />,
  },
  {
    id: 'retired-20-image-fail-narrow-en',
    name: '边界 · 最窄图片节点 240 · 英文：Use Nano Banana 2.1 Ext + 「⋯」（放不下的从右往左收起，一行不出卡）',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="nano-banana" locale="en" nodeWidth={240} />,
  },
  {
    id: 'retired-21-sfx-fail-strip-en',
    name: '边界 · 音频条（固定 420×80）· 最长后继名 · 英文：Use Suno Sounds V6.1，「技术详情」收进「⋯」',
    source: AFTER_FAIL,
    coverage: 'component-only',
    render: () => <RetiredFailureAfterStage caseId="suno-sfx" locale="en" />,
  },
  {
    id: 'retired-22-image-fail-narrow-en-more',
    name: '边界 · 最窄图片节点 240 · 英文 · 点开「⋯」：放不下而收起的复制详情 / 反馈问题 / 技术详情都在这里',
    source: AFTER_FAIL,
    coverage: 'component-only',
    capture: 'viewport',
    render: () => <RetiredFailureAfterStage caseId="nano-banana" locale="en" nodeWidth={240} openMore />,
  },
  // ── 设置 · 默认生成模型
  {
    id: 'retired-23-settings-today',
    name: '设置 · 默认图片模型是下架的 Nano Banana · 今天：「已不可用 · 用自动（X）」',
    source: SETTINGS,
    coverage: 'shell',
    render: () => <RetiredSettingsStage after={false} />,
  },
  {
    id: 'retired-24-settings-after',
    name: '设置 · 改后：写「已下线 · 用自动（X）」，行下一颗「换成 Nano Banana 2.1 Ext」点了才换',
    source: SETTINGS,
    coverage: 'component-only',
    render: () => <RetiredSettingsStage after />,
  },
  {
    id: 'retired-25-settings-after-en',
    name: '设置 · 改后 · 英文',
    source: SETTINGS,
    coverage: 'component-only',
    render: () => <RetiredSettingsStage after locale="en" />,
  },
  {
    id: 'retired-26-settings-after-dark',
    name: '设置 · 改后 · 暗色',
    source: SETTINGS,
    coverage: 'component-only',
    scheme: 'dark',
    render: () => <RetiredSettingsStage after />,
  },
]
