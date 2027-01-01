import React, { type JSX } from 'react'
import { cn } from '../../../utils/cn'
import { useViewportStore } from '@xyflow/react'
import { selectFlowZoom } from '../reactFlow/canvasViewportScale'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { NodeLastFrameStatus } from './NodeLastFrameStatus'
import { NodeOutsideRowsHidden, useNodeOutsideRowsHidden } from './nodeOutsideRows'

/** 画布宿主只在缩放跨过 40% 时通知节点的标签行和样片行。 */
export function NodeOutsideRowsViewport({ children }: { children: React.ReactNode }): JSX.Element {
  const hidden = useViewportStore(state => selectFlowZoom(state) < 0.4)
  return <NodeOutsideRowsHidden.Provider value={hidden}>{children}</NodeOutsideRowsHidden.Provider>
}

/** Persistent metadata has one bounded home outside the media, below the action toolbar. */
export function NodeLabelRow({ children, reserveTimelineHandle = false, result }: {
  children: React.ReactNode
  reserveTimelineHandle?: boolean
  result?: GenerationNodeResult
}): JSX.Element {
  const hidden = useNodeOutsideRowsHidden()
  return <header
    data-node-label-row="true"
    className={cn(
      'generation-canvas-v2-node__header absolute left-0 z-[4] flex h-7 min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-caption text-nomi-ink-60',
      '[&>*]:max-w-full [&>[data-node-inline-title]]:min-w-0 [&>[data-node-inline-title]]:truncate',
      // 标题后面接着一句状态时，标题只占自己的字宽，那句话才紧挨着它。
      '[&:has(>[data-node-last-frame-status])>[data-node-inline-title]]:flex-initial',
      // 镜号可能含长分镜名，标题和镜号都允许截断。
      '[&>[data-shot-number]]:block [&>[data-shot-number]]:min-w-0 [&>[data-shot-number]]:shrink [&>[data-shot-number]]:truncate',
      // 收起标题后，上方工具条预留 40px。28px 的提示行贴着这段空隙上沿，避开选中框。
      hidden ? 'bottom-[calc(100%+12px)]' : 'bottom-[calc(100%+6px)]',
      reserveTimelineHandle ? 'right-11' : 'right-0',
    )}
    style={{ visibility: hidden ? 'hidden' : undefined }}
  >
    {children}
    <NodeLastFrameStatus result={result} placement={hidden ? 'compact' : 'title'} />
  </header>
}
