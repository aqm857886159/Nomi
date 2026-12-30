// Answers and actionable next steps remain visible. Process and user-message folding
// have their own semantic boundaries; rendered height cannot classify importance.
import React, { type JSX } from 'react'
import { NomiMarkdown } from '../../common/NomiMarkdown'
import { useTranslation } from 'react-i18next'
import { parseThingUrl } from '../../../../electron/shared/thingLink'
import { ThingTag } from '../pointer/ThingTag'
import type { V4AssistantStatus } from './agentPanelV4Types'

/** 助手说到画布上的卡、时间轴的一段、第几秒：画成和输入框里同一种标签，点了过去。 */
const renderThing = (href: string, words: string): JSX.Element | null => (parseThingUrl(href) ? <ThingTag url={href} words={words} /> : null)

export function AgentPanelV4Markdown({ text, answer = false, status = 'complete' }: {
  text: string
  /** 助手对你说的话：字大一号、段落分开。收据和确认卡里的小字不给。 */
  answer?: boolean
  status?: V4AssistantStatus
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="min-w-0" data-v4-markdown="true">
      <NomiMarkdown status={status} compact profile={answer ? 'agent-answer' : 'agent-v4'} copyLabel={t('agentPanelV4.copy')}
        imageLabel={t('agentPanelV4.image')} renderLink={renderThing}>
        {text}
      </NomiMarkdown>
    </div>
  )
}
