import type { PlanShot } from '../../electron/shared/storyboard/storyboardPlan'
import type { ModelOption } from '../../src/config/models'
import { peekVendorPreferenceOrder } from '../../src/workbench/common/useVendorPreference'
import { effectiveStoryboardModelOption, shotModelChoice } from '../../src/workbench/creation/storyboard/shotRow/shotRowModel'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

/** 镜头行模型框里亮着的那一项：和生产同一口——先定身份，再按用户排的顺序找目录行。 */
export function shownModelOption(options: readonly ModelOption[], shot: PlanShot, node: GenerationCanvasNode | null, recommended: ModelOption | null | undefined, orderedVendorKeys = peekVendorPreferenceOrder()): ModelOption | null {
  const defaults = recommended ? { modelKey: recommended.modelKey ?? recommended.value, modelVendor: recommended.vendor } : {}
  return effectiveStoryboardModelOption(options, shotModelChoice(shot, node, defaults), orderedVendorKeys)
}
