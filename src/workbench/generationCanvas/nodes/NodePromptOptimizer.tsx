import React from 'react'
import { useTranslation } from 'react-i18next'
import { NomiLoadingMark, NomiLogoMark } from '../../../design/identity'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { NodePromptToolIconButton } from './NodePromptToolCluster'
import type { NodePromptAssist } from './nodePromptRewrite'

export function PromptAssistIcon() {
  return <NomiLogoMark size={16} />
}

/** 点一下就写，写出来的灰着接在框里的字后面。正在写时再点一下是停。 */
export function NodePromptOptimizer({ assist }: { assist: NodePromptAssist }) {
  const { t } = useTranslation()
  const { session, controller } = assist
  const running = session?.status === 'running' && session.promptIntent !== 'translate'
  return (
    <NodePromptToolIconButton
      toolId="optimize"
      data-board="assist.trigger"
      icon={running ? <NomiLoadingMark size={16} /> : <PromptAssistIcon />}
      label={t(running ? 'generationCommon.optimizer.running' : 'generationCommon.optimizer.aria')}
      disabled={!controller}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => running ? controller?.discard() : assist.write()}
      {...TEXT_ACTION_INTENT_PROPS}
    />
  )
}
