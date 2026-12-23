import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconLanguage } from '@tabler/icons-react'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import type { AiRewrite } from '../../creation/aiRewrite/aiRewriteBinding'
import { NodePromptToolIconButton } from './NodePromptToolCluster'

/** Toolbar translation remains one click and one undo. Slash opens the same session without submitting. */
export function NodePromptTranslator({ rewrite, empty, hasTextModel }: { rewrite: AiRewrite; empty: boolean; hasTextModel: boolean | null }) {
  const { t } = useTranslation()
  const { session, controller } = rewrite
  const open = session?.promptIntent === 'translate'
  return (
    <NodePromptToolIconButton
      toolId="translate"
      icon={<IconLanguage size={16} stroke={2} />}
      label={open ? t(session.status === 'running' ? 'generationCommon.translator.running' : 'creationAi.rewrite.discard') : t('generationCommon.translator.aria')}
      active={open}
      disabled={!controller || (empty && !open)}
      disabledReason={t('generationCommon.translator.emptyReason')}
      onClick={() => {
        if (open) controller?.discard()
        else if (controller?.open('translate') && hasTextModel !== false) controller.submit({ text: '', instruction: '', skill: null })
      }}
      {...TEXT_ACTION_INTENT_PROPS}
    />
  )
}
