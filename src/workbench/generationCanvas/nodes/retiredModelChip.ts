import React from 'react'
import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import type { ModelOption } from '../../../config/models'

/**
 * 生成参数条（`InlineParameterBar`）模型格的「原名 + 已下线」：记着的模型在目录里找不到、且下架表登记过它时才给。
 * 画布节点（NodeParameterControls）和分镜镜头行（StoryboardComposerParams）是同一个参数条，从这里取同一个值——
 * 两处说法不会分叉（以前分镜行在这里印「默认模型」，画布印「自动 · X」）。目录里还有这一行 / 没登记 = undefined，原样。
 */
export function useRetiredModelChip(
  selectedOption: ModelOption | null | undefined,
  vendorKey: string | null | undefined,
  modelKey: string | null | undefined,
): { label: string } | undefined {
  const label = selectedOption ? undefined : retiredModelFor(vendorKey, modelKey)?.label
  return React.useMemo(() => (label ? { label } : undefined), [label])
}
