// 设计实验室 · 屏「旧模型下架」的状态注册表（汇总口）。顺序 = `states/` 文件名排序（labStates.mjs 同序解析）。
import { RETIRED_MODEL_STATES } from './states/01-retired'
import type { LabState } from '../labScreen'

export const RETIRED_MODELS_STATES: readonly LabState[] = [...RETIRED_MODEL_STATES]
