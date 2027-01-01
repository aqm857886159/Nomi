// 设计实验室 · 屏「画布 · 节点生成浮框底栏」的状态注册表（汇总口）。
// 顺序必须与 `tests/ux/design-lab/labStates.mjs` 按文件名排序解析 `states/` 的顺序一致。
import { COMPOSER_BAR_STATES } from './states/01-bar'
import { COMPOSER_B3_STATES } from './states/02-b3'
import { COMPOSER_MODE_BAR_STATES } from './states/03-mode-bar'
import { COMPOSER_MODEL_MENU_STATES } from './states/04-model-menu'
import { COMPOSER_PARAMS_STATES } from './states/05-composer-params'
import { COMPOSER_SEND_COST_STATES } from './states/06-send-cost'
import { COMPOSER_BAR_WRAP_STATES } from './states/07-bar-wrap'
import { COMPOSER_VOICE_STATES } from './states/08-voice'
import type { LabState } from '../labScreen'

export const NODE_COMPOSER_BAR_STATES: readonly LabState[] = [...COMPOSER_BAR_STATES, ...COMPOSER_B3_STATES, ...COMPOSER_MODE_BAR_STATES, ...COMPOSER_MODEL_MENU_STATES, ...COMPOSER_PARAMS_STATES, ...COMPOSER_SEND_COST_STATES, ...COMPOSER_BAR_WRAP_STATES, ...COMPOSER_VOICE_STATES]
