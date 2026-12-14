// 设计实验室 · 屏「旧模型下架」的状态注册表（汇总口）。顺序 = `states/` 文件名排序（labStates.mjs 同序解析）。
//
// 这屏的基线**还没录**：接触表先给用户拍板（calibration.json 的 pendingApprovalScreens 登记着，拍板录完基线就删掉它）。
import { RETIRED_MODEL_STATES } from './states/01-retired'
import type { LabState } from '../labScreen'

export const RETIRED_MODELS_STATES: readonly LabState[] = [...RETIRED_MODEL_STATES]
