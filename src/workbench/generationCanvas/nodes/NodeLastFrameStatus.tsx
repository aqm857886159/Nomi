import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeStatusPill } from './NodeStatusPill'

/**
 * 要了「返回尾帧」、这次没拿到：视频照样算成，只如实说一句（不是错误，不标红）。
 * 画布上接在这张卡自己的标题后面（`inTitleRow`）：单独浮在标题上方时，会贴到上面那张卡的下沿、认错人。
 */
export function NodeLastFrameStatus({ node, inTitleRow = false }: { node: Pick<GenerationCanvasNode, 'result'>; inTitleRow?: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  if (node.result?.lastFrame?.url !== null) return null
  if (inTitleRow) {
    return (
      <span data-node-last-frame-status="missing" className="-ml-1 shrink-0 before:mr-1 before:content-['·']">
        {t('generationCommon.node.lastFrameMissing')}
      </span>
    )
  }
  return (
    <NodeStatusPill data-node-last-frame-status="missing">
      {t('generationCommon.node.lastFrameMissing')}
    </NodeStatusPill>
  )
}
