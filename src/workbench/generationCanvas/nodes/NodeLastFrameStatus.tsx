import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeStatusPill } from './NodeStatusPill'

/** 要了「返回尾帧」、这次没拿到：视频照样算成，只如实说一句（不是错误，不标红）。 */
export function NodeLastFrameStatus({ node }: { node: Pick<GenerationCanvasNode, 'result'> }): JSX.Element | null {
  const { t } = useTranslation()
  if (node.result?.lastFrame?.url !== null) return null
  return (
    <NodeStatusPill data-node-last-frame-status="missing">
      {t('generationCommon.node.lastFrameMissing')}
    </NodeStatusPill>
  )
}
