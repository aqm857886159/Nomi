import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { NomiAgentFigure } from '../../../design/identity'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import type { AiRewrite } from '../../creation/aiRewrite/aiRewriteBinding'
import { NodePromptToolIconButton } from './NodePromptToolCluster'

export function PromptAssistIcon() {
  return <NomiAgentFigure place="promptRewrite" />
}

export function NodePromptOptimizer({ rewrite, isVideo }: { rewrite: AiRewrite; isVideo: boolean }) {
  const { t } = useTranslation()
  const { session, controller } = rewrite
  const open = Boolean(session && session.promptIntent !== 'translate')
  return (
    <NodePromptToolIconButton
      toolId="optimize"
      data-board="assist.trigger"
      icon={open ? <IconX size={16} stroke={2} /> : <PromptAssistIcon />}
      label={t(open ? 'creationAi.rewrite.discard' : 'generationCommon.optimizer.aria')}
      aria-expanded={open}
      disabled={!controller}
      onClick={() => open ? controller?.discard() : controller?.open(isVideo ? 'video' : 'image')}
      {...TEXT_ACTION_INTENT_PROPS}
    />
  )
}
