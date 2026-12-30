// 屏「指到的东西」：在画布上圈一处、在时间轴上点一段，两处都写进同一句话里。
import React from 'react'
import type { LabState } from '../../labScreen'
import { PointedThingsStage } from '../pointedThingsLabKit'

const SOURCE = 'nomi-collab designs/assistant/2026-12-31-point-and-say（协调 2026-12-31 改过的六条）'

export const POINTED_THINGS_STATES: readonly LabState[] = [
  {
    id: 'pt-01-point-and-say',
    name: '圈一处、点一段，说一句',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage />,
  },
  {
    id: 'pt-01-point-and-say-en',
    name: '圈一处、点一段，说一句 · 英文',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage locale="en" />,
  },
  {
    id: 'pt-01-model-cannot-see',
    name: '圈了一处，选的模型看不了图',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage blind />,
  },
  {
    id: 'pt-01-model-cannot-see-en',
    name: '圈了一处，选的模型看不了图 · 英文',
    source: SOURCE,
    coverage: 'shell',
    capture: 'viewport',
    render: () => <PointedThingsStage locale="en" blind />,
  },
]
