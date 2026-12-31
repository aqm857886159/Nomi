// 设计实验室 · Agent 面板 v4 · **用量圈与整理**（2026-12-26 用量圈，14 张拍板图逐张对应）
//
// 每一格都是整块面板：圈在输入框的工具行里，弹窗贴着输入框上沿，单拿一颗圈出来看不出挤不挤、挡不挡。
import React, { type JSX } from 'react'
import { AgentPanelV4Panel } from '../../../../workbench/ai/v4/AgentPanelV4Panel'
import { V4ContextNotice, type V4TidyControls } from '../../../../workbench/ai/v4/AgentPanelV4Context'
import type { ContextUsage } from '../../../../workbench/ai/v4/agentPanelV4Types'
import { chatModelBrandIcon } from '../../../../config/modelFamilyIcons'
import { fixedEditorOwner } from '../../fixedEditorOwner'
import { useV4Fixtures, useV4Locale, V4_LAB_SLOT_HANDLERS } from '../agentPanelV4LabKit'
import type { LabState } from '../../labScreen'

const MODEL = { modelLabel: 'Gemini 4 Neon', modelIcon: chatModelBrandIcon({ label: 'Gemini 4 Neon', modelKey: 'gemini-4-neon' }) }
const FULL: Partial<ContextUsage> = { percent: 100, parts: { film: 28, talk: 69, other: 3 }, full: true, tidyAt: 'off' }
const ESTIMATES: Partial<ContextUsage> = { turnCost: { amount: '$0.001' }, projectCost: { amount: '$1.24' } }
const NO_SIZE: Partial<ContextUsage> = { percent: undefined, parts: undefined, used: '33.7K', cost: undefined, tidyCost: 'unknown' }

function ContextPanel({ usage, tidy, open = false, notice, draft = '', notes, locale = 'zh-CN', width = 390, height = 620 }: {
  usage?: Partial<ContextUsage>
  tidy?: Partial<V4TidyControls>
  open?: boolean
  notice?: 'full' | 'failed'
  draft?: string
  /** 要点那一行：点开看，或点了铅笔正在改。 */
  notes?: 'open' | 'editing'
  locale?: 'zh-CN' | 'en'
  width?: number
  height?: number
}): JSX.Element {
  const ready = useV4Locale(locale)
  const fx = useV4Fixtures()
  const host = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (!ready || !notes) return
    host.current?.querySelector<HTMLElement>('[data-v4-block="tidied"] summary')?.click()
    if (notes === 'editing') host.current?.querySelector<HTMLElement>('[data-v4-control="notes-edit"]')?.click()
  }, [ready, notes])
  if (!ready) return <div style={{ width, height }} />
  const summary = fx.t('agentPanelV4.fixtureAssistantTrim')
  return (
    <div ref={host} style={{ width, height }}>
      <AgentPanelV4Panel
        slotHandlers={V4_LAB_SLOT_HANDLERS}
        flow={[
          ...fx.flows.preview.slice(0, 3),
          ...(notes ? [{ kind: 'tidied' as const, entryId: 'notes', text: summary, source: summary }] : []),
        ]}
        flowHandlers={{ onSaveNotes: async () => true, onEditNotes: () => undefined }}
        {...(notice ? {
          composerBanner: <V4ContextNotice tone={notice} text={fx.t(notice === 'full' ? 'agentPanelV4.contextFull' : 'agentLaneError.agent_lane_tidy_failed')} />,
        } : {})}
        composer={{
          ...MODEL,
          thinking: { supportedLevels: ['low', 'medium', 'high'], level: 'medium', canTurnOff: false },
          draft: fixedEditorOwner(draft),
          draftReadOnly: true,
          onAddReference: () => undefined,
          context: { usage: { ...fx.context.usage, ...usage }, tidy: { ...fx.context.tidy, ...tidy } },
          openPopover: open ? 'context' : null,
        }}
        width={width}
        height={height}
      />
    </div>
  )
}

export const V4_CONTEXT_STATES: readonly LabState[] = [
  {
    id: 'v4-context-ring',
    name: '⑧ 用量圈 · 平时',
    source: '2026-12-26 用量圈拍板图 01',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel />,
  },
  {
    id: 'v4-context-open',
    name: '⑧ 用量圈 · 点开',
    source: '2026-12-26 用量圈拍板图 02',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel open usage={ESTIMATES} />,
  },
  {
    id: 'v4-context-new',
    name: '⑧ 用量圈 · 还没聊，不放圈',
    source: '2026-12-26 用量圈拍板图 03',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel usage={{ percent: undefined, parts: undefined, used: undefined }} />,
  },
  {
    id: 'v4-context-full',
    name: '⑧ 用量圈 · 装满了，不自动：先提醒，草稿不丢',
    source: '2026-12-26 用量圈拍板图 04',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel usage={FULL} notice="full" draft="片尾再留半秒黑场。" />,
  },
  {
    id: 'v4-context-full-open',
    name: '⑧ 用量圈 · 装满了按发送：弹窗打开，上面那句先收起来',
    source: '2026-12-26 用量圈拍板图 16',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel usage={FULL} open draft="片尾再留半秒黑场。" />,
  },
  {
    id: 'v4-context-estimated',
    name: '⑧ 用量圈 · 刚整理完，先写约数',
    source: '2026-12-26 用量圈拍板图 05',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel open usage={{ percent: 12, estimated: true, parts: { film: 0, talk: 5, other: 7 }, tidyCost: 'nothing' }} />,
  },
  {
    id: 'v4-context-failed',
    name: '⑧ 用量圈 · 没整理成，草稿还在',
    source: '2026-12-26 用量圈拍板图 17',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel notice="failed" draft="片尾再留半秒黑场。" />,
  },
  {
    id: 'v4-context-window-unknown',
    name: '⑧ 用量圈 · 模型没写能装多少：圈是虚线，用了多少点开看',
    source: '2026-12-26 用量圈拍板图 09',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel usage={NO_SIZE} open />,
  },
  {
    id: 'v4-context-narrow-en',
    name: '⑧ 用量圈 · 最窄的面板 · 英文',
    source: '2026-12-26 用量圈拍板图 06',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel open usage={ESTIMATES} locale="en" width={300} />,
  },
  {
    id: 'v4-context-narrow-no-size',
    name: '⑧ 用量圈 · 最窄的面板 · 没写能装多少',
    source: '2026-12-26 用量圈拍板图 12',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel usage={NO_SIZE} locale="en" width={300} />,
  },
  {
    id: 'v4-context-smallest',
    name: '⑧ 用量圈 · 浮窗拖到最小：弹窗盖住输入框，不变成一条缝',
    source: '2026-12-26 用量圈拍板图 10',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel open usage={ESTIMATES} width={320} height={420} />,
  },
  {
    id: 'v4-context-dark-en',
    name: '⑧ 用量圈 · 暗色 · 英文',
    source: '2026-12-26 用量圈拍板图 07',
    coverage: 'component-only',
    span: 2,
    scheme: 'dark',
    render: () => <ContextPanel open locale="en" />,
  },
  {
    id: 'v4-context-notes',
    name: '⑧ 用量圈 · 要点点开',
    source: '2026-12-26 用量圈拍板图 13',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel notes="open" usage={{ percent: 12 }} />,
  },
  {
    id: 'v4-context-notes-editing',
    name: '⑧ 用量圈 · 要点正在改',
    source: '2026-12-26 用量圈拍板图 14',
    coverage: 'component-only',
    span: 2,
    render: () => <ContextPanel notes="editing" usage={{ percent: 12 }} />,
  },
  {
    id: 'v4-context-notes-narrow-dark',
    name: '⑧ 用量圈 · 要点正在改 · 暗色最窄',
    source: '2026-12-26 用量圈拍板图 15',
    coverage: 'component-only',
    span: 2,
    scheme: 'dark',
    render: () => <ContextPanel notes="editing" locale="en" width={300} />,
  },
]
