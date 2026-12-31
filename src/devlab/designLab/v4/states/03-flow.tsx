// 设计实验室 · Agent 面板 v4 · **整块面板**的板（Flow 创作 / 生成 / 预览 + Rendering + Dark + Collapsed）
//
// 只有这几张板在定稿里真的画了一整块面板，所以只有这几个状态渲整块。
// Main / Feasible / Sources / Process 四张板是**说明板**（文字卡、可行性表、来源对照表、时刻表），
// 没有可对账的界面件——它们的界面内容已经拆进 Vocabulary / Composer 两组的单件状态里，
// 不为它们再造一个「整块面板」状态充数。
import React, { type JSX } from 'react'
import { IconBrowser, IconSettings } from '../../../../vendor/tablerIcons'
import { AgentPanelV4Panel } from '../../../../workbench/ai/v4/AgentPanelV4Panel'
import { V4ContextNotice } from '../../../../workbench/ai/v4/AgentPanelV4Context'
import { V4ErrorBar } from '../../../../workbench/ai/v4/AgentPanelV4Receipt'
import { AgentPanelV4Composer } from '../../../../workbench/ai/v4/AgentPanelV4Composer'
import { V4Intervention } from '../../../../workbench/ai/v4/AgentPanelV4Cards'
import { NomiEntryPreview } from '../../../../ui/app-shell/shell/ShellNomiEntry'
import { TooltipProvider } from '../../../../design'
import { useV4Labels } from '../../../../workbench/ai/v4/agentPanelV4Labels'
import { labViewModelLabels, useV4Fixtures, V4_LAB_SLOT_HANDLERS } from '../agentPanelV4LabKit'
import { SpendCardPanel, SpendCardStage, type SpendLabScenario } from '../../spendCard/spendCardLabKit'
import { laneFlowItems, laneSnapshotConnectionDropped } from '../laneDrivenFixtures'
import { fixedEditorOwner } from '../../fixedEditorOwner'
import { RIGHT_CARD_DEFAULT_WIDTH } from '../../../../workbench/preview/panelLayout'
import type { V4FlowItem } from '../../../../workbench/ai/v4/AgentPanelV4Panel'
import { useTranslation } from 'react-i18next'
import type { LabState } from '../../labScreen'

function FlowCreation(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.creation}
      slot={fx.slots.plan}
      composer={{ skillSelected: true, context: fx.context }}
      height={860}
    />
  )
}

/**
 * FlowGeneration 板的付费槽：D2 第③步起是新付费卡（一段：指向元素 + 一行只读摘要 + 「生成」），卡由生产钩子从画布节点现算，
 * 夹具与付费卡那一屏同一份（`spendCard/spendCardLabKit.tsx`）；对话流仍是这一板自己的。
 */
const ONE_CLIP: SpendLabScenario = { shots: [{ shot: 1, duration: 4, offer: 'undecided' }] }

function FlowGeneration(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <SpendCardStage scenario={ONE_CLIP} bare>
      <SpendCardPanel scenario={ONE_CLIP} flow={fx.flows.generation} composer={{ mode: 'running' }} height={860} />
    </SpendCardStage>
  )
}

function FlowPreview(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.preview}
      slot={fx.slots.threeEdits}
      composer={{ context: fx.context }}
      height={860}
    />
  )
}

/** 整理过一次（对话里那一行），现在又在整理（输入框上沿那一行）。 */
function TidyingPanel(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={[...fx.flows.preview.slice(0, 3), { kind: 'tidied', entryId: 'tidied', text: fx.t('agentPanelV4.fixtureAssistantTrim') }, ...fx.flows.generation.slice(0, 1)]}
      composerBanner={<V4ContextNotice tone="tidying" text={fx.t('agentPanelV4.tidying')} />}
      composer={{ mode: 'running', context: fx.context }}
      height={640}
    />
  )
}

function RenderingPanel(): JSX.Element {
  const fx = useV4Fixtures()
  return <AgentPanelV4Panel slotHandlers={V4_LAB_SLOT_HANDLERS} flow={fx.flows.rendering} composer={{ context: fx.context }} height={640} />
}

function DarkPanel(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.dark}
      slot={fx.slots.reversible}
      composer={{ context: fx.context }}
      height={800}
      darkMode
    />
  )
}

/**
 * 收起整场景（定稿 Collapsed 板 + 09-01 定稿 §11.2 收起态）。
 *
 * 两件事同屏才说得清收起是什么：**顶栏**那一格冒出角标（面板去哪儿了），
 * **画面下沿**留着同一个 composer 和介入槽（对话并没有被中断）。中间那一大片是还给内容的屏幕。
 *
 * 角标挂 `needs-confirm` 且数字 = 1：下沿正浮着一条介入槽等人点，顶栏那格报的必须是同一条。
 * 两处对不上，收起态就是在撒谎。
 */
function CollapsedScene(): JSX.Element {
  // 2026-11-22 NomiEntryTopbar：收起 = 面板收进顶栏最右那颗 Nomi 入口（取代内容区右下的小球）；等用户确认花钱时入口长成「等你确认 N」胶囊，不自己弹开。
  // 原来横在页面上的那条输入坞已删（用户 10-08：「横在页面上……没法用，不解决问题」）。
  return (
    <div className="relative flex flex-col bg-nomi-chrome px-2 pb-2" style={{ width: 620, height: 360 }}>
      <div className="flex h-10 shrink-0 items-center justify-end">
        <NomiEntryPreview status="needs-confirm" face="idle" pendingCount={1} unread={0} open={false} />
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-panel bg-[var(--workbench-bg)] ring-1 ring-nomi-line-soft" />
    </div>
  )
}

/**
 * **反问卡放进真面板里**（2026-09-21 用户问「有弄我们的设计系统不？会不会格格不入？」）。
 *
 * 单件取景框里那张卡是浅色底、孤零零一格，看不出它和邻居合不合得来。这两格把它放回
 * 它真正出现的位置——上面是对话流、下面是 composer、外面是面板壳——并且**和付费确认卡
 * 用同一个取景**，好让两张卡的外框/圆角/内边距/按钮族能并排对账。
 *
 * 用现成夹具就够：这里要看的是**外观在不在一个家族里**，不是模型答得对不对。
 */
function PanelWithQuestion({ multi = false, waiting }: { multi?: boolean; waiting?: boolean }): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.creation}
      slot={multi ? fx.slots.questionThree : fx.slots.question}
      {...(waiting === undefined ? {} : { slotWaiting: waiting })}
      composer={{ context: fx.context }}
      height={860}
    />
  )
}

/**
 * 同一个取景、同一条对话，槽里换成**普通确认卡**（可撤销档）。
 * 付费卡那一格不在这里：它的卡体是指向元素（读画布节点），要先给画布 store 播种，
 * 住自己的屏 `spend-card`（`spend-single`，SpendCardQ1 板）。
 *
 * 暗色**不另立一格**：暗色是翻真 token（`data-mantine-color-scheme`），由走查在同一格上翻。
 * 这里原来有过 `-dark` 两格，用的是面板的 `darkMode` prop——那个 prop 只换用户气泡的底色，
 * 面板和卡一点不动，拍出来的「暗色」和亮色是同一张。
 */
function PanelWithApproval(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.creation}
      slot={fx.slots.reversible}
      composer={{ context: fx.context }}
      height={860}
    />
  )
}

/**
 * 断线那一回合，**真投影**（pi 转录 → `projectLaneSnapshot` → `laneViewModel`）：
 * `recovered` = 后面接上了成功回复 → 一行灰字「出错后已自动重试」；否则 = 没接上 → 红卡，归网络类（「连不上服务商」）。
 */
function PanelConnectionDropped({ recovered }: { recovered: boolean }): JSX.Element {
  const fx = useV4Fixtures()
  const flow = laneFlowItems(laneSnapshotConnectionDropped(recovered, !fx.locale.startsWith('zh')), labViewModelLabels(fx, fx.t('agentPanelV4.fixtureReadTimeline')))
  return (
    <AgentPanelV4Panel slotHandlers={V4_LAB_SLOT_HANDLERS} flow={flow} composer={{ context: fx.context }} height={420} />
  )
}

function PanelInlineErrorBanner(): JSX.Element {
  const fx = useV4Fixtures()
  return (
    <AgentPanelV4Panel
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      flow={fx.flows.creation.slice(0, 3)}
      height={520}
      composer={{ context: fx.context,
        modelLabel: 'GPT-6 Astra',
        thinking: { supportedLevels: ['low', 'medium', 'high', 'xhigh', 'max'], level: 'high', canTurnOff: false },
      }}
      errorBanner={(
        <div role="alert" data-agent-error="true">
          <V4ErrorBar
            reason={fx.t('agentPanelV4.fixtureVendorFailure')}
            localizedReason={fx.t('agentPanelV4.fixtureVendorFailure')}
            raw="agent_lane_invalid_command: request failed (500)"
            action={fx.t('agentPanelV4.retry')}
            onAction={() => undefined}
            onDismiss={() => undefined}
          />
        </div>
      )}
    />
  )
}

const EDITING_SOURCE = 'designs/preview/2026-12-26-editing/07-什么都没选正聊到一半.png · 06-选着镜09说完话.png · #509'
const EDITING_FLOW_HANDLERS = { onUndoTool: () => undefined, onErrorAction: () => undefined }

function useEditingReceiptFlow({ undone = false, failed = false }: { undone?: boolean; failed?: boolean }): readonly V4FlowItem[] {
  const { t, i18n } = useTranslation()
  const en = i18n.language === 'en'
  const details = en
    ? [
        '- Tighten the tail of “Shot 09 · No Rain Outside” by 1.00s, later shots close the gap',
        '- “Shot 09 · No Rain Outside” volume -6 dB · fade out 0.50s',
        '- Subtitle “Eyes / Reaction” shortened along so it stays inside the shot',
      ].join('\n')
    : [
        '- 「镜 09 · 外面没下雨」结尾收紧 1.00 秒，后面往前合拢',
        '- 「镜 09 · 外面没下雨」音量 -6 dB · 淡出 0.50 秒',
        '- 字幕「眼神／反应」跟着变短，落在本镜内',
      ].join('\n')
  const userAsk = en ? 'Trim 1 second off the end and turn the rain down a bit' : '这镜短一点，雨声小一点'
  const reply = en
    ? 'Trimmed 1 second off the end and closed the gap. Lowered the rain inside this shot.'
    : '结尾剪掉 1 秒，后面跟着往前挪。雨声在这镜自己的声音里，压低了些。'

  if (failed) {
    const partialLine = en
      ? 'Extended “Shot 09” by 0.50s of the 2.00s asked: blocked by “Shot 10”'
      : '「镜 09」要拉长 2.00 秒，只拉了 0.50 秒：碰到「镜 10」了'
    return [
      { kind: 'user', text: userAsk },
      {
        kind: 'process',
        label: t('agentPanelV4.processSummary', { count: 2 }),
        failed: t('agentPanelV4.processFailed', { name: t('agentResident.toolTimelineWrite') }),
        segments: [],
        details: [
          {
            index: 1,
            item: {
              kind: 'tool-failed',
              count: 1,
              receipt: {
                action: 'timeline',
                label: t('agentResident.toolTimelineWrite'),
                status: 'output-error',
                summary: t('agentPanelV4.capErrMoveOverlapSummary'),
                failure: { code: 'move_overlap', recoveryAction: 'refresh-state', targetSurface: 'preview' },
              },
            },
          },
        ],
      },
      {
        kind: 'tool',
        receipt: {
          action: 'timeline',
          label: t('agentResident.toolTimelineWrite'),
          status: 'output-available',
          outcome: 'done',
          toolCallId: 'lab-partial',
          ownRow: true,
          summary: partialLine,
        },
      },
    ]
  }

  return [
    { kind: 'user', text: userAsk },
    { kind: 'process', label: t('agentPanelV4.processSummary', { count: 3 }), segments: [] },
    {
      kind: 'tool',
      receipt: {
        action: 'timeline',
        label: t('agentResident.toolTimelineWrite'),
        status: 'output-available',
        outcome: 'done',
        toolCallId: undone ? 'lab-undone' : 'lab-done',
        ownRow: true,
        changes: 3,
        output: details,
        expanded: true,
        ...(undone
          ? { undone: true, trailing: t('agentPanelV4.receiptUndone') }
          : { undoable: true, jumpable: true }),
      },
    },
    { kind: 'assistant', text: reply, status: 'complete' },
  ]
}

function EditingReceiptPanel({
  openDetails = false,
  undone = false,
  failed = false,
}: {
  openDetails?: boolean
  undone?: boolean
  failed?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const flow = useEditingReceiptFlow({ undone, failed })
  const draft = React.useMemo(() => fixedEditorOwner(''), [])
  const hostRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (!openDetails) return
    const toggle = hostRef.current?.querySelector<HTMLButtonElement>('[data-v4-changes-details-toggle="true"]')
    if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click()
  }, [openDetails])
  return (
    <div ref={hostRef} data-design-lab-stage="editing-receipt">
      <AgentPanelV4Panel
        width={RIGHT_CARD_DEFAULT_WIDTH}
        height={380}
        flow={flow}
        flowHandlers={EDITING_FLOW_HANDLERS}
        slotHandlers={V4_LAB_SLOT_HANDLERS}
        onHistory={() => undefined}
        composer={{ draft }}
        card={{
          title: t('timelinePreview.rightCard.wholeFilm'),
          detail: t('timelinePreview.seconds', { value: '56.03' }),
          placeholder: t('timelinePreview.rightCard.askFilm'),
        }}
      />
    </div>
  )
}

function EditingComposerPanel({ focused = false, typing = false }: { focused?: boolean; typing?: boolean }): JSX.Element {
  const { t, i18n } = useTranslation()
  const draftText = typing
    ? (i18n.language === 'en' ? 'Trim 1s off the end and lower rain volume' : '结尾剪掉 1 秒，雨声压低一点')
    : ''
  const draft = React.useMemo(() => fixedEditorOwner(draftText), [draftText])
  return (
    <AgentPanelV4Panel
      width={RIGHT_CARD_DEFAULT_WIDTH}
      height={190}
      flow={[]}
      slotHandlers={V4_LAB_SLOT_HANDLERS}
      onHistory={() => undefined}
      composer={{
        focused: focused || typing,
        draft,
        onAddFile: () => undefined,
        onAddReference: () => undefined,
      }}
      card={{
        title: t('timelinePreview.rightCard.wholeFilm'),
        detail: t('timelinePreview.seconds', { value: '56.03' }),
        placeholder: t('timelinePreview.rightCard.askFilm'),
      }}
    />
  )
}

export const V4_FLOW_STATES: readonly LabState[] = [
  {
    id: 'editing-receipt-done',
    name: '剪辑页助手 · 改完（一句人话 + 撤销这 3 处 + 看改了哪）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingReceiptPanel />,
  },
  {
    id: 'editing-receipt-details-open',
    name: '剪辑页助手 · 点开清单（看改了哪展开，正常宽度换行）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingReceiptPanel openDetails />,
  },
  {
    id: 'editing-receipt-undone',
    name: '剪辑页助手 · 已撤回（撤回后这一行变成已撤销）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingReceiptPanel undone />,
  },
  {
    id: 'editing-receipt-failed',
    name: '剪辑页助手 · 没做成（失败与只做一半直接看得见，不印调整时间线）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingReceiptPanel failed />,
  },
  {
    id: 'editing-composer-idle',
    name: '剪辑页输入框 · 平时（小人在左，提示语一行）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingComposerPanel />,
  },
  {
    id: 'editing-composer-focused',
    name: '剪辑页输入框 · 点进去（小人让开，字从最左边起）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingComposerPanel focused />,
  },
  {
    id: 'editing-composer-typing',
    name: '剪辑页输入框 · 写着字（小人一直让着，字从最左边写）',
    source: EDITING_SOURCE,
    coverage: 'component-only',
    render: () => <EditingComposerPanel typing />,
  },
  {
    id: 'v4-panel-tidying',
    name: '⑧ 整理前面的对话 · 对话里留下的那一行 + 正在整理时输入框上沿那一行',
    source: '2026-12-26 用量圈拍板图 05 / 08',
    coverage: 'component-only',
    span: 2,
    render: () => <TidyingPanel />,
  },
  {
    id: 'v4-panel-error-inline',
    name: 'UI-3 · 面板内联错误卡（位于输入栏正上方，头部零位移）',
    source: 'UI-3 独立拆分：错误条移入 AgentPanelV4Panel 内部紧贴 composer 上方',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelInlineErrorBanner />,
  },
  {
    id: 'v4-panel-error-recovered',
    name: '⑤ 断线后已自动重试——红卡退场，只留一行灰字',
    source: '2026-10-05 Agent 错误说实话（docs/plan/2026-10-05-agent-error-honesty-and-language.md）；用户实测 DeepSeek 断线一次、重试成功后红卡还留着',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelConnectionDropped recovered />,
  },
  {
    id: 'v4-panel-error-network',
    name: '⑤ 断线且没接上——红卡归网络类（连不上服务商 + 重试提示），不再说「认不出」',
    source: '2026-10-05 Agent 错误说实话；transient 由 pi 判，渲染层只映射',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelConnectionDropped recovered={false} />,
  },
  {
    id: 'v4-panel-question-light',
    name: '⑤ 反问卡**在真面板里**——和对话流、composer、面板壳一起看',
    source: '2026-09-21 用户：「有弄我们的设计系统不？会不会格格不入？」；对账物 = 同屏 composer',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelWithQuestion />,
  },
  {
    id: 'v4-panel-question-multi',
    name: '⑤ 多题反问卡在真面板里（左下页码、右下「跳过」+ 主按钮）',
    source: '2026-09-22 裁决：多题时「跳过」= 跳过当前这一题，× = 整张卡不答',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelWithQuestion multi />,
  },
  {
    // 待答态的**对照格**（2026-09-22）：同一张反问卡、同一个取景，只把「在等你」关掉。
    // 它画的是真机上一闪而过的那一刻——用户答完、卡还没从槽里撤走之前。
    // 生产里这一态不由任何人传（卡挂着就是在等），所以它只能在这儿被看见、被拍下来。
    id: 'v4-panel-question-answered',
    name: '⑤ 反问卡**已答**——外框回到普通纸面（与同屏 composer 同一条发丝线）',
    source: '2026-09-22 用户拍板：答完 / 收回 / 已确认后回到普通纸面，不是整族常驻蓝框',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelWithQuestion waiting={false} />,
  },
  {
    id: 'v4-panel-approval-light',
    name: '⑤ 普通确认卡在真面板里（同族第三张）',
    source: '2026-09-22 卡族换壳：一处改、全族生效',
    coverage: 'component-only',
    span: 2,
    render: () => <PanelWithApproval />,
  },
  {
    id: 'v4-flow-creation',
    name: 'FlowCreation · 读文稿 → 载技能 → 起草分镜 → 计划槽',
    source: '2026-09-06-agent-panel-v4.md · FlowCreation 板',
    coverage: 'component-only',
    span: 2,
    render: () => <FlowCreation />,
  },
  {
    id: 'v4-flow-generation',
    name: 'FlowGeneration · 四张参考图任务卡 + 付费槽（新付费卡：指向元素 + 只读摘要）',
    source: '2026-09-06-agent-panel-v4.md · FlowGeneration 板',
    coverage: 'component-only',
    span: 2,
    render: () => <FlowGeneration />,
  },
  {
    id: 'v4-flow-preview',
    name: 'FlowPreview · 修剪 + 前移 + 三处改动计划',
    source: '2026-09-06-agent-panel-v4.md · FlowPreview 板',
    coverage: 'component-only',
    span: 2,
    render: () => <FlowPreview />,
  },
  {
    id: 'v4-rendering',
    name: 'Rendering · 助手文本的 12 种 Markdown 格式',
    source: '2026-09-06-agent-panel-v4.md · Rendering 板',
    coverage: 'component-only',
    span: 2,
    render: () => <RenderingPanel />,
  },
  {
    id: 'v4-collapsed',
    name: 'Collapsed · 结果全屏（顶栏角标 + 下沿 composer / 介入槽）',
    source: '2026-09-06-agent-panel-v4.md · Collapsed 板 + 2026-09-01 §11.2 收起态',
    coverage: 'component-only',
    span: 2,
    render: () => <CollapsedScene />,
  },
  {
    id: 'v4-dark',
    name: 'Dark · 同一块面板，token 翻转',
    source: '2026-09-06-agent-panel-v4.md · Dark 板',
    coverage: 'component-only',
    span: 2,
    scheme: 'dark',
    render: () => <DarkPanel />,
  },
]
