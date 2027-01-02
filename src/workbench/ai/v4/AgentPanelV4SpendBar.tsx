// Agent 面板 v4 · ⑤ 介入槽的**付费那一档**：花钱的确认只有这一种长相（2026-11-22 从 `V4Intervention` 拆出来，换 + 删）。
//
// kind='spend' 的卡都画在这里，不分是哪一家产的：
// · 对话里起草的镜头的确认条（`agentPanelSpendCard` 投影：一行共同参数 + 两颗按钮，SpendAskSplit 板）；
// · lane 付费工具的审批（标题 + 徽章 + 「范围：仅这一次」）；
// · 设计实验室的分镜批量样张（计划行）。
// 标题、徽章、范围、计划行**有就画、没有就不画**——按数据有无，不按 kind 或产地分支。
//
// 和审批 / 提问卡（`V4Intervention`）只差三处，都出自 SpendAskSplit 板：
// · 按钮一行用设计系统 `WorkbenchButton size="md"`（32px 高、13px 字），主按钮再加粗。
//   板上是 13px / 600 / 约 30px（`source/Rows.dc.html` 的 `.b1` / `.b2`）；尺寸阶梯上没有 30，取 md 那一档 32，不写任意值。
// · 参数一行和按钮一行之间不画横线（ask.params / ask.actions）。
// · 正在发出 / 没成两态（ask.sending / card.failure）：标题前转圈或警示、外框换警示色、「先不发了」「去改镜 N」。
// 标题行、卡体、拒绝原因的渐进披露和审批卡是同一份（`AgentPanelV4SlotShell.tsx` 的卡族零件），不各写一份。
import React, { type JSX } from 'react'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { guardConfirmButtonKey } from '../../generationCanvas/spend/confirmEnter'
import { IconAlertTriangle, IconChevronRight, IconExternalLink, IconFocus2, StatusSpinner } from './AgentPanelV4Icons'
import { V4Row } from './AgentPanelV4Row'
import { SlotContent, SlotRejectActions, slotTitle, useSlotReject, V4SlotShell } from './AgentPanelV4SlotShell'
import type { InterventionData } from './agentPanelV4Types'

/**
 * 逐镜价格折叠（SpendCardQ1 板 card.per-shot，D5）。
 *
 * 只在已知镜价不同、或混有算不出价的镜时出现（投影定的）：折叠口常显「逐镜 · 已知小计」（混有未知项时接「，另有 N 项没有价格」，不写成总价），
 * 不用额外点开就能先看小计；展开每镜一行「镜号 · 模型 · 比例 · 时长」+ 那一镜的价。
 * 那一镜的价就是它发送键上那一句（「约 0.7 积分」），算不出的印 `—`。
 * 全部算不出价或仅本机跑的那一档投影根本不给这一块——不是印 `¥0`。
 */
function V4PriceRow({ price }: { price: NonNullable<InterventionData['price']> }): JSX.Element {
  return (
    <details className="group" data-v4-block="price-per-item" data-board="card.per-shot">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-1 gap-y-0.5 text-micro text-nomi-ink-40 [&::-webkit-details-marker]:hidden">
        <span className="inline-flex shrink-0 items-center gap-1">
          <IconChevronRight size={12} className="shrink-0 group-open:rotate-90" aria-hidden="true" />
          {price.perItemLabel}
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex flex-wrap items-center" data-v4-price-subtotal>
          <span className="mr-1">{price.subtotal.label}</span>
          <span className="tabular-nums text-nomi-ink-60" data-v4-price-subtotal-amount>
            {price.subtotal.amount}
          </span>
          {price.summary ? <span data-v4-price-unknown-summary>{price.summary}</span> : null}
        </span>
      </summary>
      <div className="mt-1 flex flex-col gap-0.5">
        {price.perItem.map((item) => (
          <V4Row as="div" key={item.label} className="text-micro text-nomi-ink-60">
            <span className="min-w-0 truncate">{item.label}</span>
            <span className="shrink-0 tabular-nums" data-v4-price-amount={item.unit}>{item.amount}</span>
          </V4Row>
        ))}
      </div>
    </details>
  )
}

/**
 * 按钮那一行左边：从谁的账户扣、还剩多少（点开就是那一家的账户页）；余额不够时上面多一句「还差 X」。
 * 这一下扣多少写在主按钮上，这里不再说第二遍。地方不够时这句话自己折行，按钮上的字和数永远完整。
 */
function V4SpendAccount({ account }: { account: NonNullable<InterventionData['account']> }): JSX.Element {
  const { text, hint, url, short } = account
  return (
    <span className="flex flex-1 basis-20 flex-col justify-center break-keep text-micro leading-tight text-nomi-ink-60 tabular-nums" data-v4-block="spend-account" data-board="card.account" {...(short ? { 'data-short': true } : {})}>
      {short ? <span className="text-body-sm font-semibold leading-tight text-nomi-warning-ink" data-v4-block="spend-short">{short}</span> : null}
      {url
        ? <a className="self-start text-inherit underline underline-offset-2" href={url} target="_blank" rel="noopener noreferrer" title={hint}>{text}</a>
        : <span title={hint}>{text}</span>}
    </span>
  )
}

/** 主按钮上的字（「生成 3 条 · 约 9 积分」）：放不下时只在「·」那里折行，不把数和单位拆开。 */
function breakAtDots(label: string): React.ReactNode {
  return label.split(' · ').map((part, index) => (
    <React.Fragment key={part}>{index ? ' ' : null}<span className="whitespace-nowrap">{index ? '· ' : null}{part}</span></React.Fragment>
  ))
}

export function V4SpendBar({
  data,
  confirmRef,
  body,
  estimate,
  labels,
  onConfirm,
  onReject,
  onPlanToggle,
  planCollapsed = false,
  waiting = true,
}: {
  data: InterventionData
  confirmRef?: React.Ref<HTMLButtonElement>
  /** 卡体（指向元素 + 说明行，`AgentPanelV4SpendCardBody`）。给了就替掉 `data.params` 那排只读 chip。 */
  body?: React.ReactNode
  estimate?: React.ReactNode
  labels: { confirm: string; reject: string; cancel: string; confirmReject: string }
  onConfirm?: () => void
  onReject?: (reason?: string) => void
  /** 计划行勾选（实验室分镜批量样张带计划行）。必填，理由同 `V4Intervention.onPlanToggle`。 */
  onPlanToggle: (label: string, checked: boolean) => void
  planCollapsed?: boolean
  /** 缺席 = 在等（推导见 `V4SlotShell.waiting`）。正在发出时不装成还在等人点。 */
  waiting?: boolean
}): JSX.Element {
  const reject = useSlotReject(data, onReject)
  // 否定钮任何时候都能点（不随动作在路上置灰）；没成时说「先不发了」（板 card.failure.decline）。
  const dismiss = (
    <WorkbenchButton size="md" className="shrink-0" onClick={reject.dismiss} data-v4-control="slot-dismiss">
      {data.dismissLabel ?? labels.reject}
    </WorkbenchButton>
  )
  // 标题前的图标只在两种时候有（板 card.progress / card.failure）：正在发出（转圈）、没成（警示）。
  const titleIcon = data.progress
    ? <span className="shrink-0 self-center text-nomi-accent" data-v4-block="slot-title-icon"><StatusSpinner size={14} /></span>
    : data.failed
      ? <span className="shrink-0 self-center text-nomi-danger-ink" data-v4-block="slot-title-icon"><IconAlertTriangle size={14} aria-hidden="true" /></span>
      : null
  const title = slotTitle(data, titleIcon)
  const footer = (
    // 动作行放不下一行时折成两行：右边这一组保持一组、靠右（2026-10-01）。
    <V4Row as="div" className="flex-wrap text-caption" data-v4-block="actions">
      {data.progress ? (
        // 正在一段一段发出（板 2026-11-15 ask.sending）：不摆主动作，左边转圈 + 进度那一句、右边「取消」就是停下。
        // 条上没有标题时转圈挪到这一行。这一句是条上唯一的一句话：正文字号、加粗、墨色（样张的 `.st` / `.spin`）。
        <>
          <span className="flex min-w-0 items-center gap-1.5 text-body-sm font-semibold text-nomi-ink" data-v4-block="slot-progress">
            {title ? null : <span className="shrink-0 text-nomi-ink" data-v4-block="slot-title-icon"><StatusSpinner size={12} /></span>}
            {data.progress.hint}
          </span>
          <span className="flex-1" />
          {dismiss}
        </>
      ) : reject.open ? (
        <SlotRejectActions reject={reject} labels={labels} size="md" />
      ) : (
        // 安静次按钮在左、深色主按钮在右；否定钮是这一组最左的文字「取消」（设计系统 §1.9.1，右上角没有 ×）。
        // 放不下时账户那一处自己占一行，两颗按钮折到下面，仍是一组、靠右（设计系统决定栏的换行规则）。
        <>
        {data.account ? <V4SpendAccount account={data.account} /> : null}
        {estimate ?? (data.estimate ? (
          <span className="mr-auto text-caption font-semibold tabular-nums text-nomi-ink" data-v4-block="spend-estimate" data-send-cost-unit={data.estimate.unit}>
            {data.estimate.text}
          </span>
        ) : null)}
        <span className="flex max-w-full grow items-center justify-end gap-1.5" data-v4-block="card-actions">
          {dismiss}
          <WorkbenchButton
            ref={waiting ? confirmRef : undefined}
            variant="primary"
            size="md"
            onKeyDown={guardConfirmButtonKey}
            onClick={onConfirm}
            disabled={data.actionsDisabled === true}
            data-v4-control="confirm"
            // 单动作最小宽 72px（agent 专章 §8.2），阶梯上没有 72，取上一档 80（`min-w-20`）。加粗是板上 `.b1` 的 600。
            className="h-auto min-h-8 min-w-20 font-semibold tabular-nums"
          >
            {/* 「去改镜 N」「去看镜 N」：这一下是去画布上那个节点，前面是全仓「定位」那一个图形（设计系统 §6）。 */}
            {data.confirmIcon === 'locate' ? <IconFocus2 size={14} stroke={1.8} aria-hidden="true" className="shrink-0" /> : null}
            <span
              // 两格换来换去时按更长的那一句占宽（隐着、不占高、读屏不念），两颗按钮不跳。
              className={cn('whitespace-normal text-center', data.confirmReserve && 'after:invisible after:block after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]')}
              {...(data.confirmReserve ? { 'data-reserve': data.confirmReserve } : {})}
              data-v4-block="confirm-label"
              data-board="card.generate"
            >
              {breakAtDots(data.confirmLabel ?? labels.confirm)}
            </span>
            {data.confirmIcon === 'external' ? <IconExternalLink size={14} stroke={1.8} aria-hidden="true" className="shrink-0" /> : null}
            {/* 板上 `.b1 span`：回车记号不跟着加粗。 */}
            <span aria-hidden="true" className="text-micro font-normal opacity-70">⏎</span>
          </WorkbenchButton>
        </span>
        </>
      )}
    </V4Row>
  )
  return (
    <V4SlotShell
      kind={data.kind}
      waiting={waiting && !data.progress}
      {...(data.failed ? { tone: 'danger' as const } : {})}
      footerDivider={false}
      {...(title ? { title } : {})}
      footer={footer}
    >
      <SlotContent data={data} body={body} reject={reject} planCollapsed={planCollapsed} onPlanToggle={onPlanToggle}>
        {data.price ? <V4PriceRow price={data.price} /> : null}
      </SlotContent>
    </V4SlotShell>
  )
}
