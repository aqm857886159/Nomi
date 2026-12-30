// 屏「指到的东西」· 圆的还是方的：10 月 23 日那张板上句中小标签是圆的，这一版是方的。同一段话、同两只杯子，并排给人挑。
import React, { type JSX } from 'react'
import { NodePointer } from '../../../../workbench/ai/pointer/NodePointer'
import { parseThingUrl } from '../../../../workbench/ai/pointer/thingLink'
import { AgentPanelV4Markdown } from '../../../../workbench/ai/v4/AgentPanelV4Markdown'
import { NomiMarkdown } from '../../../../workbench/common/NomiMarkdown'
import type { LabState } from '../../labScreen'
import { PointedThingsStage } from '../pointedThingsLabKit'

const WORDS = [
  '后半段换了两只杯子：', '',
  '- [镜 04](nomi:canvas/lab-coffee-4) 换成了深灰大杯',
  '- [镜 05](nomi:canvas/lab-coffee-5) 又换成黑的，杯底一圈橙光', '',
  '要接得上，先把 [镜 05](nomi:canvas/lab-coffee-5) 换成 [镜 04](nomi:canvas/lab-coffee-4) 那只。',
].join('\n')

function round(href: string): JSX.Element | null {
  const thing = parseThingUrl(href)?.thing
  return thing?.kind === 'node' ? <NodePointer subject={{ nodeId: thing.nodeId }} density="chip" /> : null
}

function Side({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-caption text-nomi-ink-60">{title}</span>
      <div className="rounded-panel bg-nomi-paper p-4 ring-1 ring-nomi-line-soft">{children}</div>
    </div>
  )
}

export const ROUND_OR_SQUARE_STATES: readonly LabState[] = [
  {
    id: 'pt-03-round-or-square',
    name: '圆的还是方的（同一段话、同两只杯子）',
    source: '协调 2026-12-31：10 月 23 日那张板用户看过圆的，并排放一张给他挑',
    coverage: 'component-only',
    capture: 'viewport',
    render: () => (
      <PointedThingsStage>
        <div className="grid h-full grid-cols-[390px_390px] content-center items-start justify-center gap-10 bg-nomi-chrome">
          <Side title="圆的 · 10 月 23 日那一版">
            <NomiMarkdown compact profile="agent-answer" renderLink={round}>{WORDS}</NomiMarkdown>
          </Side>
          <Side title="方的 · 这一版">
            <AgentPanelV4Markdown answer text={WORDS} />
          </Side>
        </div>
      </PointedThingsStage>
    ),
  },
]
