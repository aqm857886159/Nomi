import React from 'react'
import type { LabState } from '../../labScreen'
import { VoicePanelStage } from '../nodeComposerBarLabKit'

const SOURCE = '#656 · 2027-01-01 21:35 协调改音色面板：声音在型号旁，声音菜单、参数和附加产物各归位'
const MIRROR = 'src/workbench/generationCanvas/nodes/NodeParameterControls.tsx:490'

export const COMPOSER_VOICE_STATES: readonly LabState[] = [
  {
    id: 'voice-vivi',
    name: 'Seed Audio 1.5 · 已选 Vivi，可换音色、调三个数、选字幕和视频（已有视频参考）',
    source: SOURCE,
    mirrors: MIRROR,
    coverage: 'component-only',
    scheme: 'light',
    capture: 'viewport',
    render: () => <VoicePanelStage kind="vivi" />,
  },
  {
    id: 'voice-model-default',
    name: 'Seed Audio 1.5 · 未指定音色',
    source: SOURCE,
    mirrors: MIRROR,
    coverage: 'component-only',
    scheme: 'light',
    capture: 'viewport',
    render: () => <VoicePanelStage kind="model-default" />,
  },
  {
    id: 'voice-long-list',
    name: 'Runway Eleven Multilingual v2 · 官方 49 个音色，真实可搜可选',
    source: SOURCE,
    mirrors: MIRROR,
    coverage: 'component-only',
    scheme: 'light',
    capture: 'viewport',
    render: () => <VoicePanelStage kind="long-list" />,
  },
]
