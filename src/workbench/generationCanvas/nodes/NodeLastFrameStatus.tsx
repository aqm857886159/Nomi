import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'
import { NodeStatusPill } from './NodeStatusPill'

type Result = Pick<GenerationNodeResult, 'type' | 'url' | 'lastFrame'>
type Placement = 'title' | 'compact' | 'detail'

function hasMissingLastFrame(result?: Result): boolean {
  return result?.type === 'video'
    && typeof result.url === 'string'
    && result.url.trim().length > 0
    && result.lastFrame?.url === null
}

/**
 * 要了「返回尾帧」、这次没拿到：视频照样算成，只如实说一句（不是错误，不标红）。
 * 常规缩放接着标题；远景从同一行左边起，限制在卡宽内，确保贴在自己的视频上。
 */
export function NodeLastFrameStatus({ result, placement = 'detail' }: {
  result?: Result
  placement?: Placement
}): JSX.Element | null {
  return hasMissingLastFrame(result) ? <MissingLastFrameNotice placement={placement} /> : null
}

function MissingLastFrameNotice({ placement }: { placement: Placement }): JSX.Element {
  const { t } = useTranslation()
  if (placement !== 'detail') {
    return (
      <span
        data-node-last-frame-status="missing"
        className={placement === 'compact'
          ? 'pointer-events-none visible absolute bottom-0 left-0 max-w-full truncate text-h1 leading-7 text-nomi-ink-80 group-data-[label-covered=true]/node:invisible'
          : "-ml-1 shrink-0 before:mr-1 before:content-['·']"}
      >
        {t('generationCommon.node.lastFrameMissing')}
      </span>
    )
  }
  return (
    <div className="mt-2 flex items-center justify-center">
      <NodeStatusPill data-node-last-frame-status="missing">
        {t('generationCommon.node.lastFrameMissing')}
      </NodeStatusPill>
    </div>
  )
}
