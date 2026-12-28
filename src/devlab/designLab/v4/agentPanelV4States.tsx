// 设计实验室 · Agent 面板 v4 的状态汇总口。
//
// 真身按定稿画布的**板**拆在 `states/`（单文件 ≤800 行，R12 巨壳门岗）。
// 拼接顺序 = 文件名排序，与 `tests/ux/design-lab/labStates.mjs` 那把源码正则的解析顺序一一对应；
// 走查再拿活页面的 `window.__designLabStates` 与解析结果逐项比对——三者对不上当场红。
import { V4_VOCABULARY_STATES } from './states/01-vocabulary'
import { V4_COMPOSER_STATES } from './states/02-composer'
import { V4_FLOW_STATES } from './states/03-flow'
import { V4_WIRED_STATES } from './states/04-wired'
import { V4_EMPTY_STATES } from './states/05-empty'
import { V4_FORM_STATES } from './states/06-b2c-form'
import { V4_AUTO_MODE_STATES } from './states/07-auto-mode'
import { V4_CONSENT_STATES } from './states/08-consent'
import { V4_CONTEXT_STATES } from './states/09-context'
import type { LabState } from '../labScreen'

export const AGENT_PANEL_V4_STATES: readonly LabState[] = [
  ...V4_VOCABULARY_STATES,
  ...V4_COMPOSER_STATES,
  ...V4_FLOW_STATES,
  ...V4_WIRED_STATES,
  ...V4_EMPTY_STATES,
  ...V4_FORM_STATES,
  ...V4_AUTO_MODE_STATES,
  ...V4_CONSENT_STATES,
  ...V4_CONTEXT_STATES,
]

export { V4_CELL_HEIGHT, V4_PANEL_WIDTH } from './agentPanelV4LabKit'
