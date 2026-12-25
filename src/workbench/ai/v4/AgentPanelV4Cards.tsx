import { V4Row } from './AgentPanelV4Row'
// Agent 面板 v4 · 积木 ⑤ 介入槽 · ⑥ 队列行
//
// ④ 任务卡 2026-12-18 删了（设计卡 docs/plan/2026-12-18-agent-task-card-removal.md）：它读停在草稿上的计划 Run，永远「排队」在转；
// Agent 交出去的几镜，状态看生成记录下面的节点指向（GenerationReceiptPointers），批次看任务中心。
//
// ⑤ 介入槽：**一个入口，kind 不同**（审批 / 付费 / 反问 / 计划 / 缺凭证 / 有出入）。反问（`AgentPanelV4AskCard.tsx`）和
// 付费（`AgentPanelV4SpendBar.tsx`）各有自己一个家，这里只派过去；外壳和卡族零件在 `AgentPanelV4SlotShell.tsx`。
// 永远只在 composer 上方那一格出现。按钮只有「确认 / 不要」；**可撤销**的改动才显示「不再问 →」
// （= 权限抬一档），不可逆的和花钱的永远逐次问；拒绝原因渐进披露（reject-reason kind）。
//
// ⑥ 队列行：只在「运行中还继续输入」时出现在 composer 顶上；完成的划掉；空队列不渲染。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { IconX } from './AgentPanelV4Icons'
import { V4AskCard, type V4AskCardLabels } from './AgentPanelV4AskCard'
import {
  resolveSlotWithRejectFollowUp,
  SlotContent,
  SlotRejectActions,
  slotTitle,
  useSlotReject,
  V4RejectFollowUp,
  V4SlotShell,
  type RejectFollowUpState,
} from './AgentPanelV4SlotShell'
import { V4SpendBar } from './AgentPanelV4SpendBar'
import { askCardQuestions } from './agentPanelV4AskModel'
import type { V4QuestionReply } from './agentPanelV4Question'
import type {
  InterventionData,
  QueueRowData,
} from './agentPanelV4Types'

// 槽头那排 icon 随**带底色的卡头条**一起删掉了（2026-09-22 换壳）。
// 参照物（Beautiful UI 的 Approval / Recommendation Card）没有它：标题就是一句问话，
// 一句话自己说得清这是什么事，再加一个图标只是把同一件事说两遍。
// `SLOT_ACTION` 那张 kind→动词家族的表也随之退役——它只有 `SlotIcon` 一个消费者。

export function V4Intervention({
  data,
  spendConfirmRef,
  body,
  labels,
  onConfirm,
  onReject,
  onEscalate,
  onAlternate,
  onAnswer,
  onPlanToggle,
  onCollapsePlan,
  planCollapsed = false,
  waiting = true,
}: {
  data: InterventionData
  spendConfirmRef?: React.Ref<HTMLButtonElement>
  /**
   * 卡体（标题下、价格折叠上）。付费卡放的是**指向元素 + 一行只读摘要 + 说明行**（`AgentPanelV4SpendCardBody`，
   * SpendCardQ1 板）：卡上没有可改的东西，想改点指向元素去节点里改（设计系统 §1.0）。
   *
   * 2026-09-10 到 D2 第③步之间这里收的是**整件画布生成框**（`NodeGenerationComposer` 的面板宿主），卡上就能改参数——
   * 于是节点与卡两边各存一份、两边拉锯。D2 起改参数只有一个家：节点。
   *
   * 给了它就**替掉** `data.params` 那排只读 chip（同一张卡上同一件事不说两遍）。
   */
  body?: React.ReactNode
  labels: { confirm: string; reject: string; escalate: string; cancel: string; confirmReject: string; collapsePlan: string; expandPlan: string; ask: V4AskCardLabels }
  /** 确认。计划槽传的是当前勾选集，其余档传 `undefined`。 */
  onConfirm?: () => void
  /** 拒绝。`reason` 是渐进披露出来的那一行，可为空。 */
  onReject?: (reason?: string) => void
  /** 「不再问 →」——**这一个能力**以后不再问，不是整个项目（2026-09-06 拍板 ②）。 */
  onEscalate?: () => void
  onAlternate?: () => void
  /**
   * 用户回答了这个问题。**chip 和卡内那一行回车走同一个动作**（拍板 ⑤：选项本身就是回答）。
   * 以前这里是 `onOption`，宿主把标签填进下方 composer 就算完——那不是提交，是帮你打字。
   */
  onAnswer?: (reply: V4QuestionReply, questions: readonly string[]) => void
  /**
   * 计划行的勾选。**必填**（R28：能让编译器拦的别留给门岗）——它曾是可选 prop，
   * 宿主一个都没传，于是「不勾就是不做」这句承诺在界面上点不动
   * （2026-09-11 用户实测：8 镜计划卡无法取消）。可选 prop 的代价就是这个：
   * 少接一根线不报错，只是安静地变成一个点不动的复选框。
   * 真没有宿主的取景位（设计实验室）也得**显式**写 `() => undefined`，那是一次表态，不是遗漏。
   */
  onPlanToggle: (label: string, checked: boolean) => void
  /** 收起/展开计划清单。同上，必填。 */
  onCollapsePlan: () => void
  /** 清单当前是不是收起态（由宿主持有：它知道这张卡是哪一次待决的）。 */
  planCollapsed?: boolean
  /**
   * 这张卡在等用户回答。**缺席 = 在等**——完整推导写在 `V4SlotShell` 的同名参数上。
   * 一句话：生产里介入槽只在 `projection.pending` 在时才挂卡，而那正是
   * `laneComposerState()` 回 `'awaiting-approval'` 的同一个字段；答完 / 收回 / 已确认之后
   * 卡从槽里消失、在流里变成一行「已回答 · …」收据，不是留在原地换皮。
   * 留成可选是给设计实验室画「已答 / 已确认」那一态用的，生产侧没有人需要传。
   */
  waiting?: boolean
}): JSX.Element {
  // 一击即拒（仅审批/命令卡；付费条 V4SpendBar 保留两步确认）。
  const reject = useSlotReject(data, onReject, 'one-click')
  // 「不再问 →」只在**可撤销**的改动上出现（定稿 §3）：不可逆和花钱的永远逐次问。
  //
  // ⚠️ 作用域：它等价于现役 `approvalScope: 'always'`，即「**这一个能力**以后不用再问」，
  // **不是**把项目的 approvalPolicy 抬一档。两者差别很大——抬档会让所有同类能力一起放行，
  // 那是扩大授权面，而用户点的是「这件事我信得过」。早先 v4 的 `escalatePermission()`
  // 走的是抬全局档那条路，已随本次接线删除。
  const canEscalate = (data.kind === 'approval-reversible' || data.kind === 'reject-reason') && Boolean(onEscalate)
  // 反问只有选项 chip；「本该有卡却没有」是一条**报错**，没有可点的东西——
  // 给它一个「确认」按钮等于让用户去确认一件我们自己都没渲染出来的事。
  const hasActions = data.kind !== 'question' && data.kind !== 'missing-card'
  /**
   * 外框强调「在等你」的只有真的在等人回答的卡（2026-09-22 待答态）。「本该有卡却没有」那一张不在等：
   * 它在**报一条断链**——上面根本没有可点的东西。
   * 这不是第二个 pending 布尔：读的是已有的 `kind`，没有新字段、没有新产地。
   */
  const shellWaiting = waiting && data.kind !== 'missing-card'
  // 计划槽底栏：主动作 + 「改一下」…… 「收起 ▴/展开 ▾」，**以及和其余档一样的文字「取消」**。
  //
  // 原来这里没有 ×，理由是「整张不要就是不勾任何一项」。2026-09-11 用户实测把这条否了：
  // 逐条取消 8 个勾再确认，是让人用 8 下点击说一句「不用了」，而且当时那几个勾还点不动。
  // 否定动作是全站统一的（2026-10-07 起是决定栏里的文字「取消」，不再是右上角 ×），计划卡不该是唯一的例外。
  const isPlan = data.kind === 'plan'
  // ⑤ 的**反问那一档不走这只外壳**（2026-09-21 用户退回自拼版后的裁决）。
  //
  // 这只外壳是**确认卡**的：accent 边框 + accent 底色的槽头 + 底部那句「不再问」的作用域、
  // 以及带边框的 `V4SlotInput`（它本来是拒绝原因那一行）。反问卡从来没有「不再问 →」那颗钮
  // （`hasActions` 对 question 恒 false），于是那句作用域解释的是一个不存在的按钮；
  // 卡头也没有「这次要动什么」可印，只能塞一句「需要你定一下」的套话，把模型真正问的那句话
  // 挤到了正文里。三样都是确认卡的零件漏了过来。
  //
  // 反问卡整件用 Beautiful UI 的 Approval Card（`AgentPanelV4AskCard.tsx` 文件头有逐件对照）。
  // 它自带 ×、页脚、跳过与主按钮，所以在这里**整支早返回**——不是在外壳里加一堆
  // `kind === 'question' ? null : …`（那样两张卡会继续互相牵制，改一张永远要担心另一张）。
  //
  // ⚠️ 这一支**必须排在本组件全部 hook 之后**：同一个实例上 `data.kind` 是会变的
  // （待决队列换了一条），提前 return 会让下一次渲染少调 hook，
  // 那是 hook 顺序错位，不是样式问题。
  if (data.kind === 'question') {
    return (
      <V4AskCard
        questions={askCardQuestions(data)}
        labels={labels.ask}
        waiting={shellWaiting}
        {...(data.answerDraft ? { answerDraft: data.answerDraft } : {})}
        // 卡按契约吐整张卡的答复（答了的 + 明说跳过的）；问句表一并递上去——回给模型的那段字
        // 要带题号与问句，而写法只有 owner 那一份（`askUserReplyText`）。
        {...(onAnswer ? { onAnswer: (reply: V4QuestionReply) => onAnswer(reply, askCardQuestions(data).map((question) => question.question)) } : {})}
        onDismiss={() => onReject?.()}
      />
    )
  }
  // ⑤ 的**付费那一档**同理整支交出去（2026-11-22，换 + 删）：花钱的确认只有一种长相，住在 `AgentPanelV4SpendBar.tsx`
  // （SpendAskSplit 板：按钮一行 md、不画横线、正在发出 / 没成两态）。以前它是这只组件里的两处 `kind === 'spend'` 特例
  // （页脚横线、标题行），再加按钮尺寸就是第三处——改成一张卡一个家，这里不再认任何付费专用字段。
  // 同样排在全部 hook 之后（理由同上）。
  if (data.kind === 'spend') {
    return (
      <V4SpendBar
        confirmRef={spendConfirmRef}
        data={data}
        {...(body ? { body } : {})}
        labels={labels}
        {...(onConfirm ? { onConfirm } : {})}
        {...(onReject ? { onReject } : {})}
        onPlanToggle={onPlanToggle}
        planCollapsed={planCollapsed}
        waiting={waiting}
      />
    )
  }

  const slotFooter = hasActions ? (
    // 动作行可以折成两行：放不下一行时，左边的整颗换到上一行（靠左），右边这一组保持一组、靠右——
    // 不截断、不挤压、主按钮不被挤到下一行（2026-10-01）。中文在默认面板宽下一行放得下。
    <V4Row as="div" className="flex-wrap text-caption" data-v4-block="actions">
      {reject.open ? (
        <SlotRejectActions reject={reject} labels={labels} size="sm" />
      ) : (
        <>
          {/* ── 左：**元信息** ── 次要动作贴着说明文字，数量只由主按钮表达。 */}
          {canEscalate ? (
            <button type="button" className="text-micro text-nomi-ink-40" onClick={onEscalate} data-v4-control="escalate">
              {labels.escalate}
            </button>
          ) : null}
          {isPlan ? (
            <button
              type="button"
              className="text-micro text-nomi-ink-40"
              onClick={onCollapsePlan}
              data-v4-control="collapse-plan"
            >
              {planCollapsed ? labels.expandPlan : labels.collapsePlan}
            </button>
          ) : null}
          {/* ── 右：**这一张的动作**，一组、靠右。安静次按钮在左、深色主按钮在右（参照物的排法）。
              否定动作是这一组最左的文字「取消」（2026-10-07 起右上角没有 ×）。 */}
          <span className="flex grow items-center justify-end gap-1.5" data-v4-block="card-actions">
            {/* 决定栏的否定钮（文字）：右组最左、紧挨主动作（设计系统 §1.9.1）。任何时候都能点（不随动作在路上置灰）。 */}
            <WorkbenchButton size="sm" className="shrink-0" onClick={reject.dismiss} data-v4-control="slot-dismiss">
              {labels.reject}
            </WorkbenchButton>
            {data.alternateLabel ? (
              // 次动作 = 现役描边按钮（agent 专章 §8.2：主次只用颜色分，深底=主、描边=次；
              // 文字链不与按钮同排）。
              <WorkbenchButton size="sm" onClick={onAlternate} disabled={data.actionsDisabled === true} data-v4-control="alternate">
                {data.alternateLabel}
              </WorkbenchButton>
            ) : null}
            <WorkbenchButton
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={data.actionsDisabled === true}
              data-v4-control="confirm"
              // 单动作最小宽 72px（agent 专章 §8.2），否则两个字的按钮会缩成小方块。尺寸阶梯上没有 72，取上一档 80（`min-w-20`），不写任意值。
              className="min-w-20 shrink-0"
            >
              {data.confirmLabel ?? labels.confirm}
              <span aria-hidden="true" className="text-micro opacity-70">⏎</span>
            </WorkbenchButton>
          </span>
        </>
      )}
    </V4Row>
  ) : undefined
  // 标题就是**一句话**，不再是带底色卡头条里的一行小字（2026-09-22 换壳）；等人决定的这一档前面不顶图标。
  // 徽章（「不可逆」「可撤销」）紧跟标题、同一行：来源信息说的是「这张卡是什么」，属于标题行。
  const title = slotTitle(data)
  return (
    <V4SlotShell
      kind={data.kind}
      waiting={shellWaiting}
      {...(title ? { title } : {})}
      // 右上角没有 ×：这些是内联卡片不是窗口，「取消」是决定栏里的文字按钮（§1.9.1）。
      {...(slotFooter ? { footer: slotFooter } : {})}
    >
      <SlotContent data={data} body={body} reject={reject} planCollapsed={planCollapsed} onPlanToggle={onPlanToggle} />
    </V4SlotShell>
  )
}

export type V4InterventionHandlers = Readonly<{
  onConfirm?: () => void
  onReject?: (reason?: string) => void
  onRejectFollowUp?: (note: string) => void
  onEscalate?: () => void
  /** 次动作（「改一下」「换模型」「去配置」）。 */
  onAlternate?: () => void
  /** 用户答了反问（chip 或卡内那一行，同一个动作）。 */
  onAnswer?: (reply: V4QuestionReply, questions: readonly string[]) => void
  /** 计划行勾选 / 收起。**必填**——见 `V4Intervention` 里那段注释（R28）。 */
  onPlanToggle: (label: string, checked: boolean) => void
  onCollapsePlan: () => void
  planCollapsed?: boolean
}>

export function V4InterventionSlot({
  slot,
  slotBody,
  slotWaiting,
  slotHandlers,
  spendConfirmRef,
  labels,
  rejectFollowUp,
  conversationKey,
  setRejectFollowUp,
}: {
  slot?: InterventionData
  slotBody?: React.ReactNode
  slotWaiting?: boolean
  slotHandlers: V4InterventionHandlers
  spendConfirmRef?: React.Ref<HTMLButtonElement>
  labels: React.ComponentProps<typeof V4Intervention>['labels']
  rejectFollowUp: RejectFollowUpState
  conversationKey?: string
  setRejectFollowUp: React.Dispatch<React.SetStateAction<RejectFollowUpState>>
}): JSX.Element | null {
  const { t } = useTranslation()
  const { onRejectFollowUp, effectiveSlotHandlers, showRejectFollowUp } = resolveSlotWithRejectFollowUp(
    slot,
    slotHandlers,
    rejectFollowUp,
    conversationKey,
    setRejectFollowUp,
  )
  if (slot) {
    return (
      <div className="shrink-0 px-2.5 pb-2">
        <V4Intervention data={slot} spendConfirmRef={spendConfirmRef} labels={labels} {...(slotBody ? { body: slotBody } : {})} {...(slotWaiting === undefined ? {} : { waiting: slotWaiting })} {...effectiveSlotHandlers} />
      </div>
    )
  }
  if (showRejectFollowUp) {
    return (
      <div className="shrink-0 px-2.5 pb-2">
        <V4RejectFollowUp
          placeholder={t('agentPanelV4.rejectFollowUpPlaceholder')}
          submitLabel={t('agentPanelV4.askSend')}
          dismissLabel={t('agentPanelV4.dismissError')}
          onSubmit={(text) => {
            setRejectFollowUp(null)
            onRejectFollowUp?.(text)
          }}
          onDismiss={() => setRejectFollowUp(null)}
        />
      </div>
    )
  }
  return null
}

export function V4Queue({
  rows,
  labels,
  onAction,
  onDestructiveAction,
}: {
  rows: readonly QueueRowData[]
  labels: Record<QueueRowData['status'], string>
  /** 行尾动作。索引是**行序**，因为队列的身份就是它的位置（插队改的正是这个）。 */
  onAction?: (rowIndex: number, action: string) => void
  onDestructiveAction?: (rowIndex: number) => void
}): JSX.Element | null {
  // 空队列不渲染（定稿 ⑥）：一个空框比没有框更吵。
  if (!rows.length) return null
  return (
    <section
      className="flex flex-col gap-0.5 rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 px-2 py-1.5"
      data-v4-block="queue"
    >
      {rows.map((row, rowIndex) => (
        // key 用行序而不是标题：两条一模一样的排队消息是完全合法的（「再来一张」×2），
        // 用标题当 key 时 React 会把它们当成同一行，删掉第一条后第二条会跟着消失。
        <V4Row as="div" key={`${rowIndex}-${row.title}`} className="h-6 text-caption text-nomi-ink-80" data-status={row.status}>
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-pill',
              row.status === 'running' ? 'bg-nomi-accent' : 'bg-nomi-ink-30',
            )}
            aria-hidden="true"
          />
          <span className={cn('min-w-0 truncate', row.status === 'complete' && 'text-nomi-ink-40 line-through')}>
            {row.title}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-micro text-nomi-ink-40">
            {row.actions?.map((action) => (
              <button type="button" key={action} disabled={row.actionsDisabled} className="font-medium text-nomi-ink-80 disabled:opacity-40" onClick={() => onAction?.(rowIndex, action)}>
                {action}
              </button>
            ))}
            {row.destructiveAction ? (
              <button type="button" aria-label={row.destructiveAction} className="grid size-[22px] place-items-center rounded-nomi-sm text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-danger" onClick={() => onDestructiveAction?.(rowIndex)}>
                <IconX size={14} aria-hidden="true" />
              </button>
            ) : null}
            {row.status === 'draft' || (!row.actions?.length && !row.destructiveAction) ? labels[row.status] : null}
          </span>
        </V4Row>
      ))}
    </section>
  )
}
