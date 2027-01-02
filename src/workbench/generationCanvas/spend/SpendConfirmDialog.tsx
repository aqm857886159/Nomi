import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { V4SpendBar } from '../../ai/v4/AgentPanelV4SpendBar'
import { useV4Labels } from '../../ai/v4/agentPanelV4Labels'
import { balanceOf } from '../../ai/v4/spendCardMoney'
import { useVendorBalance } from './useVendorBalance'
import { useSendCostUnit } from './sendCostUnitStore'
import { resolveQuoteVendorDisplayName } from './useSendCost'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import i18n from '../../../i18n'
import { toast } from '../../../ui/toast'
import { logRendererCrash } from '../../../desktop/rendererLog'
import { IconCoin, IconFileText, IconRobot, IconMovie, IconPhoto, IconUser } from '@tabler/icons-react'
import { DecisionBar, DesignModal, type DesignModalProps, NOMI_OVERLAY_Z_INDEX, WorkbenchButton } from '../../../design'
import { planRowTicked, selectTickedSpendPriceItems, useSpendConfirmStore, type SpendConfirmState, type SpendConfirmRequest } from './spendConfirm'
import { ProductionContractSummary } from './ProductionContractSummary'
import { MultiShotContractSummary } from './MultiShotContractSummary'
import { AnchorCheckpointCard } from './AnchorCheckpointCard'
import type { MultiShotContractProjection } from './productionContractView'
import { guardConfirmButtonKey, isConfirmEnter } from './confirmEnter'
import { PlanRows } from '../../shared/PlanRows'
import type { PlanRow } from '../../shared/PlanRows'
import { approvalPointsText, priceTotalsForDisplay } from './sendCostFormat'
import { PriceTotalsEstimate } from './PriceTotalsEstimate'
import { usePriceCandidates, type PriceCandidate } from './useNodePricePreview'
import { isShortcutTextTarget } from '../../../design/textEntry'

// 付费生成确认对话框（单一收口，挂一次于工作区根）。极简：标题 + 一句人话 + 取消/确认。
// 三种来源共用这一个对话框（不另造并行卡，P1）：
// - 用户直发：只有一下跑 ≥2 个 / 首次托管告知时才走到这里（判据 spendConfirmationRequirement；
//   用户自己点的单个生成直接开始）。「本会话不再提示」2026-09-09 已删。
// - agent 受理：每次必确认。
// - 外部 AI 助手（MCP，source='agent'）：换机器人图标 + 明细行。
// 审批卡**永不因空闲超时**（2026-09-11 用户拍板）：没有倒计时、没有到点自动决定。钱的闸只有真人能决，
// 等多久都行——外部调用方那头的超时是它自己的事，不该由我们替用户按下「未确认」。
export function SpendConfirmDialog() {
  const pending = useSpendConfirmStore((state) => state.pending)
  // B3 无障碍保障（花钱确认比破坏性删除更重）：外壳是共用的 DesignModal（2026-11-09 起，设计系统 §3.5）——
  // 三种宽度给 size、内容区滚动 + 固定决定栏给 actions 插槽，于是原来那套手写壳（遮罩、焦点陷阱、Esc、
  // 输入层登记、高度上限）整套删掉，由外壳给：Esc 可关、焦点陷阱、role/aria-modal/aria-labelledby（名字 = 标题一句）、层级 dialog(9100)。
  // 这里只留外壳给不了的两件：返回焦点（卡是挂上 / 卸下，不是开 / 关，Mantine 的还焦点不触发）、回车 = 主动作。
  const open = Boolean(pending)

  // 返回焦点：记住打开这张卡之前的焦点元素，关闭时还回去（队列里换 pending 不重置，只在整卡开/关时动）。
  React.useEffect(() => {
    if (!open) return
    const previous = document.activeElement
    const trigger = previous instanceof HTMLElement ? previous : null
    return () => {
      if (!trigger || !trigger.isConnected) return
      // 等这一帧的卸载走完再还焦点，否则会被 React 拆 DOM 时的 blur 抹掉。
      window.setTimeout(() => {
        if (trigger.isConnected) trigger.focus({ preventScroll: true })
      }, 0)
    }
  }, [open])

  // 每一张卡各挂各的：卡里选过什么只活在那一张里，排在后面的卡从头开始。
  return pending ? <SpendConfirmCard key={pending.cardKey} pending={pending} /> : null
}


/** #462 图 01。用工作台这次问好的价和原队首的两个动作，助手只提供位置和条形外观。 */
function DeconstructionBar({ pending, shots, confirm, decline }: {
  pending: NonNullable<SpendConfirmState['pending']>
  shots: number
  confirm: () => void
  decline: () => void
}) {
  const { t, i18n } = useTranslation()
  const labels = useV4Labels()
  const [unit] = useSendCostUnit()
  const lines = pending.quoted ?? []
  const totals = priceTotalsForDisplay(lines)
  const first = lines[0]?.vendorKey
  const vendor = first && totals.unknownCount === 0 && lines.every(line => line.vendorKey === first)
    ? first : undefined
  const balance = useVendorBalance(vendor)
  const vendorName = vendor && resolveQuoteVendorDisplayName(vendor, undefined)
  const payee = vendor && vendorName ? { vendorKey: vendor, vendorName, balance, topUpUrl: null } : undefined
  const funds = balanceOf(totals, { locale: i18n.language, unit, payee }, t)
  const cancel = t('generationCommon.spend.cancel')
  const amount = funds && payee ? t('agentPanelV4.spendCard.account.balance', { vendor: payee.vendorName, amount: funds.left }) : null
  return (
    <section aria-label={pending.title} className="px-2.5 pb-1" onKeyDownCapture={(event) => {
      if (event.key === 'Escape' && !event.repeat) {
        event.preventDefault()
        event.stopPropagation()
        decline()
      }
    }}>
      <V4SpendBar
        data={{ kind: 'spend', title: '', dismissLabel: cancel, confirmLabel: t('runtime.capability.readShots', { count: shots }) }}
        labels={labels.intervention}
        body={(
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-caption text-nomi-ink-80 [overflow-wrap:anywhere]">
            {pending.details?.map(({ label, value }) => (
              <span className="min-w-0" key={label}><span className="text-nomi-ink-60">{label} </span><bdi>{value}</bdi></span>
            ))}
          </div>
        )}
        estimate={(
          <span className="mr-auto flex min-w-0 flex-col">
            <PriceTotalsEstimate totals={totals} board="cost.batch-card" />
            {amount ? <span className="text-micro text-nomi-ink-60">{amount}</span> : null}
          </span>
        )}
        onConfirm={confirm}
        onReject={decline}
        onPlanToggle={() => {}}
      />
    </section>
  )
}

function SpendConfirmCard({ pending }: { pending: NonNullable<SpendConfirmState['pending']> }) {
  const { t, i18n: activeI18n } = useTranslation()
  const decide = useSpendConfirmStore((state) => state.resolvePending)
  const resolvePending = (ok: boolean, reason?: Parameters<typeof decide>[2]) => decide(ok, pending.cardKey, reason)
  const togglePlanRow = useSpendConfirmStore((state) => state.togglePlanRow)
  // B1：方向门单选，默认选第一个候选。
  const directionCandidates = pending.directionCandidates ?? []
  const [choiceKey, setChoiceKey] = React.useState<string | null>(directionCandidates[0]?.key ?? null)

  const isMultiShot = pending.kind === 'contract' && Boolean(pending.contract?.shotList)
  // P4 §3.2 形象确认卡：与多镜卡同款「滚动内容区 + 固定决定栏」（~560px），决定栏是它自己的（先不拍/开拍/重拍）。
  const isAnchorCheckpoint = pending.kind === 'anchorCheckpoint' && Boolean(pending.anchorCheckpoint)

  const isAgent = pending.source === 'agent'
  const incompletePolicy = pending.kind === 'contract' && pending.contract && !pending.contract.policy.ready
  // 图标按门类派生（Phase B）：方案门=分镜、参考图门=相机、生成门=机器人(agent)/金币(用户直发)。
  const Icon = pending.kind === 'contract'
    ? IconFileText
    : pending.kind === 'plan'
      ? IconMovie
      : pending.kind === 'reference'
        ? IconPhoto
        : pending.kind === 'anchorCheckpoint'
          ? IconUser
          : isAgent ? IconRobot : IconCoin
  // 带勾选清单的卡一项都没勾：没有可生成的，「生成」键灰掉、回车也不放行（两条路都过这里）。
  const nothingTicked = Boolean(pending.planRows?.length) && !pending.planRows!.some(planRowTicked)
  const primaryAction = (): void => {
    if (nothingTicked && !incompletePolicy) return
    if (incompletePolicy) {
      const openPolicySettings = pending.onOpenPolicySettings
      resolvePending(false)
      openPolicySettings?.()
      return
    }
    if (directionCandidates.length) pending.onDirectionDecision?.(choiceKey)
    resolvePending(true)
  }

  const width = pending.kind === 'contract' ? 680 : isAnchorCheckpoint ? 560 : 380
  const close = (): void => resolvePending(false, 'closed')
  const decline = (): void => resolvePending(false, 'declined')
  const outlet = useSpendConfirmStore((state) => state.agentOutlet)
  const agent = pending.agentDeconstruction
  if (agent && outlet?.projectId === agent.projectId && outlet.element.isConnected) {
    return createPortal(
      <DeconstructionBar pending={pending} shots={agent.shots} confirm={primaryAction} decline={decline} />,
      outlet.element,
      pending.cardKey,
    )
  }
  const agentNotice = pending.kind === 'trust'
    ? t('runtime.capability.trustGateNotice')
    : t(pending.kind === 'plan' ? 'generationCommon.spend.agentNoticePlan' : 'generationCommon.spend.agentNotice')
  // 标题栏：图标 + 名字 + （Agent 发起时）副标。名字元素由外壳给（Modal.Title，对话框的名字就是标题这一句）；
  // 副标在标题栏里紧跟名字（阅读顺序上就在名字后面），不进名字。最外层这一格占的是原来标题元素的位置（铺满关闭键左边）。
  const header: NonNullable<DesignModalProps['header']> = (title, rowAlignment) => (
    <span className={cn('block min-w-0 flex-1')}>
      <span className={cn('flex min-w-0 gap-2.5', rowAlignment)}>
        <span
          className={cn(
            'shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-nomi',
            isAgent ? 'bg-nomi-ink text-nomi-paper' : 'bg-nomi-accent-soft text-nomi-accent',
          )}
        >
          <Icon size={18} aria-hidden />
        </span>
        <span className={cn('min-w-0 flex-1')}>
          {title}
          {isAgent ? (
            <span className={cn('block text-micro text-nomi-ink-60')}>
              {/* 方案门免费 → 副标不提「花费」（否则与「不花额度」正文自相矛盾，2026-08-02 走查抓出）。 */}
              {agentNotice}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  )
  // 外壳：层级用 dialog(9100)——高过任务中心(floatingPanel 4000)，低过破坏性 confirmation(9300) 好让它能叠在本卡之上。
  // 动画关掉：点下去的同一帧就出来（SpendConfirmHost 的约定），也不给卡里的看大图层（fixed）造出 transform 容器。
  // `onEnter` = 主按钮此刻做的那件事；主按钮会变的卡（形象卡勾了重拍）自己交进来，回车和它永远是同一件。
  const frame = (content: JSX.Element, actions: JSX.Element, onEnter: () => void = primaryAction): JSX.Element => (
    <DesignModal
      opened
      onClose={close}
      centered
      size={width}
      padding="md"
      zIndex={NOMI_OVERLAY_Z_INDEX.dialog}
      transitionProps={{ duration: 0 }}
      title={pending.title}
      header={header}
      closeButtonProps={{ 'aria-label': t('common.close') }}
      // 打开时焦点落在对话框本体（读屏会念标题），**刻意不落在「确认花钱」上**。
      initialFocus="dialog"
      // 回车 = 主动作，但只在焦点停在对话框本体（或卡里非控件处）时：焦点在按钮 / 输入框上时回车归那个控件。
      // 挂在弹窗根上（Modal 把其余属性给根），卡里冒上来的键都经过这里，和迁移前挂在卡上同一个判据。
      onKeyDown={(event) => {
        const target = event.target as HTMLElement | null
        // 焦点在按钮上时，回车与空格的组合键、连按和输入法选字都归同一个按钮守卫（含普通确认、多镜确认与形象卡）。
        if (target?.closest('button')) {
          guardConfirmButtonKey(event)
          return
        }
        if (event.key !== 'Enter') return
        // 上一下没松手的回车不算点头（isConfirmEnter）。
        if (!isConfirmEnter(event)) return event.preventDefault()
        if (isShortcutTextTarget(target)) return
        event.preventDefault()
        onEnter()
      }}
      // 存量锚点（冻结名单 dialogAnchorFreeze.test.ts）：几十个走查按它的取值认门类，落在对话框本体上。
      frozenAnchors={{ 'data-spend-confirm-dialog': pending.kind ?? 'generation' }}
      classNames={{
        content: 'rounded-nomi-lg border border-nomi-line bg-nomi-paper shadow-nomi-md outline-none',
        header: 'min-h-0 pb-2 bg-nomi-paper',
        // 名字那一句。Mantine 的标题行距是 1；这里保留正文的普通行距（迁移前手写标题栏的样子），标题下还有一行 Agent 副标。
        title: 'block text-title font-medium leading-normal text-nomi-ink',
      }}
      actions={actions}
    >
      {content}
    </DesignModal>
  )

  if (isAnchorCheckpoint && pending.anchorCheckpoint) {
    return (
      <AnchorCheckpointCard
        model={pending.anchorCheckpoint}
        onApprove={() => resolvePending(true)}
        onDefer={() => resolvePending(false)}
        onRework={(shotIds) => {
          const cb = pending.onRework
          resolvePending(false)
          cb?.(shotIds)
        }}
        layout={({ content, footer, primary }) => frame(content, footer, primary)}
      />
    )
  }
  const cancelLabel = t('generationCommon.spend.cancel')
  if (isMultiShot && pending.contract?.shotList) {
    const parts = multiShotCardParts({
      view: pending.contract,
      list: pending.contract.shotList,
      message: pending.message,
      confirmLabel: pending.confirmLabel,
      onBackToEdit: () => resolvePending(false, 'modify'),
      onTrialFirst: () => resolvePending(false, 'trial'),
      cancelLabel,
      onCancel: decline,
      onConfirm: () => resolvePending(true),
      locale: activeI18n.language || i18n.language,
      t,
    })
    return frame(parts.content, parts.footer)
  }

  return frame(
    <>
      <p className={cn('text-body-sm text-nomi-ink-80 leading-relaxed mb-3 whitespace-pre-line')}>{pending.message}</p>

      {pending.planRows?.length ? (
        <PlanRows rows={pending.planRows} onToggle={togglePlanRow} className="-mr-2.5 mb-3 pr-2.5" />
      ) : null}

      {directionCandidates.length ? (
        <div className={cn('mb-3 grid gap-1.5')} role="radiogroup" data-direction-candidates>
          {directionCandidates.map((candidate) => {
            const selected = candidate.key === choiceKey
            return (
              <button
                key={candidate.key}
                type="button"
                role="radio"
                aria-checked={selected}
                data-direction-candidate={candidate.key}
                data-direction-selected={selected ? 'true' : 'false'}
                onClick={() => setChoiceKey(candidate.key)}
                className={cn(
                  'grid gap-0.5 rounded-nomi-sm border px-2.5 py-2 text-left transition-colors cursor-pointer',
                  selected ? 'border-transparent bg-nomi-accent-soft' : 'border-nomi-line hover:border-nomi-ink-30',
                )}
              >
                <span className={cn('text-caption font-medium text-nomi-ink')}>{candidate.title}</span>
                <span className={cn('text-micro text-nomi-ink-60')}>{candidate.oneLiner}</span>
              </button>
            )
          })}
        </div>
      ) : null}

      {pending.kind === 'contract' && pending.contract ? (
        <ProductionContractSummary view={pending.contract} />
      ) : null}

      {incompletePolicy ? (
        <div
          data-production-policy-readiness="incomplete"
          className={cn('mt-3 rounded-nomi-sm border border-nomi-warning/40 bg-nomi-warning/10 px-3 py-2 text-caption leading-relaxed text-nomi-ink-80')}
        >
          <div className={cn('font-semibold text-nomi-ink')}>
            {t('generationCommon.production.gate.missingPolicyTitle', { count: pending.contract!.policy.issueCount })}
          </div>
          <div className={cn('mt-1 grid gap-0.5')}>
            {pending.contract!.policy.missingProviders.length ? (
              <div data-production-policy-issue="providers">
                {t('generationCommon.production.gate.missingPolicyProviders', { providers: pending.contract!.policy.missingProviders.join(', ') })}
              </div>
            ) : null}
            {pending.contract!.policy.missingModels.length ? (
              <div data-production-policy-issue="models">
                {t('generationCommon.production.gate.missingPolicyModels', { models: pending.contract!.policy.missingModels.join(', ') })}
              </div>
            ) : null}
          </div>
          <div className={cn('mt-1 text-nomi-ink-60')}>
            {t('generationCommon.production.gate.missingPolicyMessage')}
          </div>
        </div>
      ) : null}

      {pending.kind !== 'contract' && pending.details?.length ? (
        <div className={cn('mb-3 rounded-nomi-sm border border-nomi-line-soft divide-y divide-nomi-line-soft')}>
          {pending.details.map((row) => (
            <div key={`${row.label} ${row.value}`} className={cn('flex flex-wrap items-center gap-x-3 px-2.5 py-1.5')}>
              <span className={cn('text-caption text-nomi-ink-60 min-w-0')}>{row.label}</span>
              <span className={cn('ml-auto text-caption text-nomi-ink-80 font-medium text-right min-w-0')}>{row.value}</span>
            </div>
          ))}
        </div>
      ) : null}
    </>,
    <DecisionBar
      leading={pending.price ? <SpendConfirmEstimate price={pending.price} quoted={pending.quoted} planRows={pending.planRows} />
        : pending.quoted ? <PriceTotalsEstimate totals={priceTotalsForDisplay(pending.quoted)} board="cost.batch-card" /> : undefined}
      cancelLabel={pending.cancelLabel || cancelLabel}
      onCancel={decline}
      cancelProps={{ 'data-spend-confirm-action': 'cancel' }}
      primaryLabel={incompletePolicy
        ? t('generationCommon.production.gate.openProductionPolicy')
        : pending.confirmCredits
          ? (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              {pending.confirmLabel || t('generationCommon.spend.confirm')}
              <span aria-hidden>·</span>
              <span data-spend-confirm-credits="" className="inline-flex items-center gap-0.5 tabular-nums">
                {pending.confirmCredits}
              </span>
            </span>
          )
          : (pending.confirmLabel || t('generationCommon.spend.confirm'))}
      onPrimary={primaryAction}
      primaryDisabled={nothingTicked && !incompletePolicy}
      primaryProps={{ 'data-spend-confirm-action': incompletePolicy ? 'open-policy' : 'confirm' }}
      primaryHint="Enter"
    />,
  )
}

/**
 * 卡上那一格预估：对这一批全部候选只问一次价（含默认没勾的行），按卡上此刻勾着的行过滤再合计——
 * 勾掉 / 勾上一项不重问，合计当场变。勾着却没有任何问价单的行计一项「价未知」（不丢、不当 0）。
 * 怎么印、估不出怎么说归共用费用块（和批量条同一个）。
 */
function SpendConfirmEstimate({ price, planRows, quoted }: { quoted: SpendConfirmRequest['quoted']; price: readonly PriceCandidate[]; planRows: readonly PlanRow[] | undefined }): JSX.Element | null {
  const preview = usePriceCandidates(quoted ? [] : price)
  const items = quoted ?? preview
  const totals = React.useMemo(() => {
    if (!items) return null
    const ofRow = items.map((item, index) => ({ ...item, rowId: price[index]?.rowId }))
    return priceTotalsForDisplay(selectTickedSpendPriceItems(planRows, price, ofRow))
  }, [items, planRows, price])
  return <PriceTotalsEstimate totals={totals} board="cost.batch-card" />
}

/**
 * P4 S3a 多镜确认卡的两块：内容（一句正文 + 规格/主角/清单）进弹窗中间那块滚；
 * 决定栏（费用块 / 冻结项 / 按钮）进外壳的决定栏插槽，恒在不滚出（设计系统 §3.5）。
 */
function multiShotCardParts(props: {
  view: import('./productionContractView').ProductionContractView
  list: MultiShotContractProjection
  message: string
  confirmLabel?: string
  onBackToEdit: () => void
  onTrialFirst: () => void
  cancelLabel: string
  onCancel: () => void
  onConfirm: () => void
  locale: string
  t: (key: string, opts?: Record<string, unknown>) => string
}): { content: JSX.Element; footer: JSX.Element } {
  const { view, list, message, confirmLabel, locale, t } = props
  const formatAmount = (value: number) => approvalPointsText(value, locale, t)
  const firstShotPrice = list.shots[0]?.price
  const trialLabel = firstShotPrice?.known
    ? t('generationCommon.production.batch.trialFirst', { amount: formatAmount(firstShotPrice.amount) })
    : t('generationCommon.production.batch.trialFirstUnknown')
  // 内容：一句正文 + 规格条/主角 chips/汇总/逐镜清单。滚动归弹窗外壳中间那块。
  const content = (
    <div>
      <p className={cn('text-body-sm text-nomi-ink-80 leading-relaxed mb-3 whitespace-pre-line')}>{message}</p>
      <MultiShotContractSummary view={view} />
    </div>
  )
  // 决定栏：不随清单滚。费用块 → 冻结项 → 按钮区。
  const footer = (
    <div className={cn('grid gap-2.5 border-t border-nomi-line pt-3')} data-production-footer>
      {/* 费用块：左「预估合计 + 单镜返工承诺句」 | 右「整批上限 ≤X 点」。 */}
      <div className={cn('flex items-start justify-between gap-4')}>
        <div className={cn('min-w-0 grid gap-0.5')}>
          <span className={cn('text-body-sm font-semibold text-nomi-ink')} data-production-estimate-total>
            {list.knownCount === 0 && list.unknownCount > 0
              ? t('generationCommon.production.batch.estimateTotalUnknown', { count: list.unknownCount })
              : list.unknownCount > 0
                ? t('generationCommon.production.batch.estimateTotalWithUnknown', {
                    amount: formatAmount(list.knownSubtotal),
                    count: list.unknownCount,
                  })
                : t('generationCommon.production.batch.estimateTotal', { amount: formatAmount(list.knownSubtotal) })}
          </span>
          <span className={cn('text-caption text-nomi-ink-60')}>
            {t('generationCommon.production.batch.retryPromise')}
          </span>
        </div>
        <span
          data-production-hard-limit={list.hardLimit === null ? 'unset' : 'set'}
          className={cn(
            'shrink-0 text-body-sm font-semibold tabular-nums text-right',
            list.hardLimit === null ? 'text-nomi-warning' : 'text-nomi-ink',
          )}
        >
          {list.hardLimit === null
            ? t('generationCommon.production.batch.maxSpendUnset')
            : t('generationCommon.production.batch.maxSpend', { amount: formatAmount(list.hardLimit) })}
        </span>
      </div>

      {/* 冻结项一行：确认后不可再改（镜头清单/模型/参考/价格）。 */}
      {list.frozenItems.length ? (
        <div className={cn('text-micro text-nomi-ink-60')} data-production-frozen-items>
          {t('generationCommon.production.batch.frozenLead')}
          {list.frozenItems
            .map((item) => t(`generationCommon.production.batch.frozen.${item}`))
            .join(' · ')}
        </div>
      ) : null}

      {/* 按钮区：左「返回修改」「先试拍第 1 镜」文字链 | 右「取消」次按钮 +「确认生成 N 镜」主按钮。 */}
      <div className={cn('flex items-center justify-between gap-2')}>
        <div className={cn('flex items-center gap-3 min-w-0')}>
          <button
            type="button"
            data-production-action="back-to-edit"
            onClick={props.onBackToEdit}
            className={cn('text-caption text-nomi-ink-60 hover:text-nomi-accent underline underline-offset-2 cursor-pointer')}
          >
            {t('generationCommon.production.batch.backToEdit')}
          </button>
          <button
            type="button"
            data-production-action="trial-first"
            onClick={props.onTrialFirst}
            className={cn('text-caption text-nomi-accent hover:text-nomi-ink underline underline-offset-2 cursor-pointer truncate')}
          >
            {trialLabel}
          </button>
        </div>
        <div className={cn('flex items-center gap-2 shrink-0')}>
          <WorkbenchButton
            className={cn('h-8 px-4 cursor-pointer')}
            data-production-action="ignore"
            onClick={props.onCancel}
          >
            {props.cancelLabel}
          </WorkbenchButton>
          <WorkbenchButton
            className={cn('h-8 px-4 cursor-pointer bg-nomi-ink text-nomi-paper border-nomi-ink hover:bg-nomi-accent hover:text-nomi-paper')}
            data-production-action="confirm"
            onClick={props.onConfirm}
          >
            {confirmLabel || t('generationCommon.production.batch.confirm', { count: list.shots.length })}
          </WorkbenchButton>
        </div>
      </div>
    </div>
  )
  return { content, footer }
}

/**
 * 确认卡画的时候出错：这一张当「没同意」收掉（不发、不扣），说一句，排在后面的卡照常出。
 * 不收的话，错误一路冒到最外层，整个工作台换成「出错了」；等着这张卡的那次生成也永远停在「等待确认」。
 */
class SpendCardBoundary extends React.Component<{ cardKey: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logRendererCrash('spend-confirm-boundary', error, info.componentStack, { boundary: 'spend-confirm' })
    useSpendConfirmStore.getState().resolvePending(false, this.props.cardKey)
    toast(i18n.t('generationCommon.spend.cardFailed'), 'error')
    this.setState({ failed: false })
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * 付费确认卡在整个 app 里唯一的挂载点：画布、列表、分镜、Agent、试用与取回等所有确认请求都经 requestConfirm
 * 进同一个队列，由这里把队首变成画面。工作台根组件静态引入它，不能「用到才加载」：按需加载时，每次打开 Nomi
 * 后第一张卡要先挂起等代码，React 19 揭开挂起内容又固定节流 300ms，用户点了生成、屏幕上 0.3 秒什么都没有。
 * 渲染仍然按需：没有待确认时不挂卡。
 */
export function SpendConfirmHost(): JSX.Element | null {
  const pending = useSpendConfirmStore((state) => state.pending?.cardKey)
  // E2E 专用桥（照 ConfirmDialogHost 既有写法），全 app 只在这一处挂：仅当 localStorage['__nomiE2E']==='1' 时把**真实**
  // requestConfirm 挂到 window，供走查在真 app 里驱动同一条确认管线（见 tests/ux/spend-confirm-a11y.walk.mjs）。
  // 挂在常驻的宿主上（卡本身只在有待确认时才挂）。生产从不置该标志 → 永不暴露，非并行实现。
  React.useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage?.getItem('__nomiE2E') === '1') {
        ;(window as unknown as { __nomiSpendConfirmE2E?: SpendConfirmState['requestConfirm'] }).__nomiSpendConfirmE2E =
          useSpendConfirmStore.getState().requestConfirm
      }
    } catch {
      // localStorage 不可用 → 跳过
    }
  }, [])
  return pending ? <SpendCardBoundary cardKey={pending}><SpendConfirmDialog /></SpendCardBoundary> : null
}
