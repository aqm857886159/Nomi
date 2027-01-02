import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPencil } from '@tabler/icons-react'
import { NomiLoadingMark } from '../../../design/identity'
import { requestTextModelPrewarm } from '../../api/textActionIntent'
import { isContinuation } from '../../creation/aiRewrite/rewriteSession'
import { useRewriteCost } from '../spend/useRewriteCost'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { NodePromptToolIconButton } from './NodePromptToolCluster'
import type { NodePromptAssist } from './nodePromptRewrite'

export function PromptAssistIcon() {
  return <IconPencil size={16} stroke={1.5} />
}

/** 点一下就写，写出来的灰着接在框里的字后面。正在写时再点一下是停；灰字还没收时再点一下是重写。指着它就说这一下约多少。 */
export function NodePromptOptimizer({ assist }: { assist: NodePromptAssist }) {
  const { t } = useTranslation()
  const { session, controller } = assist
  const running = session?.status === 'running' && session.promptIntent !== 'translate'
  const again = session?.status === 'result' && isContinuation(session)
  const [pointed, setPointed] = React.useState(false)
  const cost = useRewriteCost(pointed ? assist.writePrompt() : null)
  const label = t(running ? 'generationCommon.optimizer.running' : again ? 'generationCommon.optimizer.again' : 'generationCommon.optimizer.aria')
  const point = () => { requestTextModelPrewarm(); setPointed(true) }
  const leave = () => setPointed(false)
  return (
    <NodePromptToolIconButton
      toolId="optimize"
      data-board="write.n"
      icon={running ? <NomiLoadingMark size={16} /> : <PromptAssistIcon />}
      label={label}
      tip={cost && !running ? `${label} · ${cost}` : label}
      disabled={!controller}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={running ? undefined : guardConfirmButtonKey}
      onClick={() => running ? controller?.discard() : assist.write()}
      onPointerEnter={point}
      onPointerLeave={leave}
      onFocus={point}
      onBlur={leave}
    />
  )
}
