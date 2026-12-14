import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { updateShotAt, updateShotPrompt, type PlanShotPatch } from '../../../generationCanvas/agent/storyboardPlanEdits'

/**
 * 合并分镜表一行的局部补丁：`prompt` 经 `updateShotPrompt` 做空值与段联动归一化，
 * 同一次补丁里顺带改写的其他字段（如删除 `@` chip 或移除引用时同步裁掉的 `referenceBindings`、
 * `promptSegments`）一并落盘，避免被 `prompt` 分支吞掉。
 */
export function applyShotRowPatch(plan: StoryboardPlan, pos: number, patch: PlanShotPatch): StoryboardPlan {
  if (typeof patch.prompt !== 'string') return updateShotAt(plan, pos, patch)
  const { prompt: nextPrompt, ...rest } = patch
  const next = updateShotPrompt(plan, pos, nextPrompt)
  return Object.keys(rest).length > 0 ? updateShotAt(next, pos, rest) : next
}
