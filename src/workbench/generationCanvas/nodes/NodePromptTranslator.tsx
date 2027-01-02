import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconLanguage } from '@tabler/icons-react'
import { TEXT_ACTION_INTENT_PROPS } from '../../api/textActionIntent'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { NodePromptToolIconButton } from './NodePromptToolCluster'
import type { NodePromptAssist } from './nodePromptRewrite'

/** One click, one undo. Clicking again while it runs stops it. */
export function NodePromptTranslator({ assist, empty }: { assist: NodePromptAssist; empty: boolean }) {
  const { t } = useTranslation()
  const { session, controller } = assist
  const running = session?.promptIntent === 'translate' && session.status === 'running'
  return (
    <NodePromptToolIconButton
      toolId="translate"
      icon={<IconLanguage size={16} stroke={2} />}
      label={t(running ? 'generationCommon.translator.running' : 'generationCommon.translator.aria')}
      active={running}
      disabled={!controller || (empty && !running)}
      disabledReason={t('generationCommon.translator.emptyReason')}
      onKeyDown={running ? undefined : guardConfirmButtonKey}
      onClick={() => running ? controller?.discard() : assist.translate()}
      {...TEXT_ACTION_INTENT_PROPS}
    />
  )
}
