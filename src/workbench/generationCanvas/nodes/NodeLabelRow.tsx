import React, { type JSX } from 'react'
import { cn } from '../../../utils/cn'
import { useViewportStore } from '@xyflow/react'
import { selectFlowZoom } from '../reactFlow/canvasViewportScale'
import { NodeOutsideRowsHidden, useNodeOutsideRowsHidden } from './nodeOutsideRows'

/** 画布宿主只在缩放跨过 40% 时通知节点的标签行和样片行。 */
export function NodeOutsideRowsViewport({ children }: { children: React.ReactNode }): JSX.Element {
  const hidden = useViewportStore(state => selectFlowZoom(state) < 0.4)
  return <NodeOutsideRowsHidden.Provider value={hidden}>{children}</NodeOutsideRowsHidden.Provider>
}

/** Persistent metadata has one bounded home outside the media, below the action toolbar. */
export function NodeLabelRow({ children, reserveTimelineHandle = false }: { children: React.ReactNode; reserveTimelineHandle?: boolean }): JSX.Element {
  const hidden = useNodeOutsideRowsHidden()
  return <header
    data-node-label-row="true"
    className={cn(
      'generation-canvas-v2-node__header absolute bottom-[calc(100%+6px)] left-0 z-[4] flex h-7 min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap text-caption text-nomi-ink-60',
      '[&>*]:max-w-full [&>[data-node-inline-title]]:min-w-0 [&>[data-node-inline-title]]:truncate',
      // 标题的 flex-1 先让出空间。镜号也可能含长分镜名，保留状态标记后才截它。
      '[&>[data-shot-number]]:block [&>[data-shot-number]]:min-w-0 [&>[data-shot-number]]:shrink [&>[data-shot-number]]:truncate',
      '[&>[data-technical-review]]:shrink-0 [&>button]:min-w-0 [&>button>span]:truncate',
      reserveTimelineHandle ? 'right-11' : 'right-0',
    )}
    style={{ visibility: hidden ? 'hidden' : undefined }}
  >{children}</header>
}
