// 执行计划画布原位预览(harness S2b,获批样张方案 A):
// 波次徽标盖在节点左上角(① 先跑、②③ 等前置),被拦节点标 ⚠;顶部确认条一句话+价格+两个键。
// 外挂 overlay,不喂 GenerationCanvas/BaseGenerationNode 两个白名单巨壳(R12);
// 确认条挂在舞台层(与导航簇平级),徽标走 React Flow 自带 ViewportPortal 按 flow 坐标落点(框架随平移缩放走),
// 只读 zoom 做反向缩放,徽标不随缩放变大。
//
// F15 三缺补齐：
//   F11 价格——顶条显本波预估额度（解不出标「价格未知」，未知≠0）。
//   F10/F12 被拦可点下一步——⚠ 不再是裸符号：等待类（等定妆/等上游）走中性色 + 一句人话原因 + 点击聚焦
//     那张要处理的卡（去定妆/去生成上游）；真失败/环走 danger 色。
import React from 'react'
import { useViewport, ViewportPortal } from '@xyflow/react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { IconListCheck } from '@tabler/icons-react'
import { DecisionBar } from '../../../design'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { waveIndexByNode, type GenerationScopeBlockReason } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodes/nodeSizing'
import { useBatchPlanPreviewStore } from './batchPlanPreview'
import { useBatchPlanCost } from './useBatchPlanCost'
import { priceTotalsText } from '../spend/sendCostFormat'
import { SendCostTotalsAmount } from '../spend/SendCostAmount'
import { useSendCostUnit } from '../spend/sendCostUnitStore'

/** 等待类 blocked（在等一个还没做的前置，非失败）→ 中性/accent-soft 徽标；结构错误（环）→ danger。 */
function isWaitingReason(reason: GenerationScopeBlockReason): boolean {
  return reason === 'unfrozen-anchor' || reason === 'missing-upstream'
}

/** unfrozen-anchor blocked 项 → 那张要去定妆的锚节点 id（sourceTitle 在 detail 里，但我们要的是节点，走边找）。 */
function anchorToFreezeForBlocked(
  blockedNodeId: string,
  edges: ReturnType<typeof useGenerationCanvasStore.getState>['edges'],
  nodes: ReturnType<typeof useGenerationCanvasStore.getState>['nodes'],
): string | null {
  // 该镜头的入边里，source 是「未定妆视觉锚」的那条。plan.edgesUsed 不含未冻结锚边，故直接扫 edges。
  for (const edge of edges) {
    if (edge.target !== blockedNodeId) continue
    const source = nodes.find((node) => node.id === edge.source)
    const meta = source?.meta as Record<string, unknown> | undefined
    if (meta?.referenceSheet === true) return edge.source
  }
  return null
}

export function BatchPlanOverlay() {
  const { t, i18n } = useTranslation()
  const [costUnit] = useSendCostUnit()
  const plan = useBatchPlanPreviewStore((state) => state.plan)
  const cancel = useBatchPlanPreviewStore((state) => state.cancel)
  const confirm = useBatchPlanPreviewStore((state) => state.confirm)
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  // 只读 zoom 给徽标做反向缩放（ViewportPortal 里的东西随缩放变大，徽标要保持定大）；位置交给框架，不再自己算。
  const { zoom } = useViewport()
  const planIds = React.useMemo(() => (plan ? plan.waves.flat() : []), [plan])
  const cost = useBatchPlanCost(planIds)
  if (!plan) return null

  const waveByNode = waveIndexByNode(plan)
  const blockedById = new Map(plan.blocked.map((item) => [item.nodeId, item]))
  const planCount = plan.waves.flat().length
  const firstWaveCount = plan.waves[0]?.length ?? 0

  // 点被拦徽标 → 聚焦「要处理的那张卡」：等定妆 → 选中并居中那张锚卡；其余 → 选中被拦镜头本身。
  // 走 FOCUS_GENERATION_NODE_EVENT（GenerationCanvas 监听：选中 + 居中，与副本角标「跳到源节点」同一机制）。
  const focusForBlocked = (blockedNodeId: string, reason: GenerationScopeBlockReason): void => {
    const target =
      reason === 'unfrozen-anchor'
        ? anchorToFreezeForBlocked(blockedNodeId, edges, nodes) ?? blockedNodeId
        : blockedNodeId
    // 事件 handler 自己会切分类 + 选中 + 居中，这里只派发（别重复 selectNode，免得跨分类时闪一下）。
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId: target } }))
    }
  }

  // 合计怎么印只有一处（`priceTotalsText`：单一单位同发送键、多单位「 + 」连、有估不出或下限前加「≥」），
  // 怎么画也只有一处（`SendCostTotalsAmount`：每段同发送键那一格，积分带硬币）。
  const costText = cost === null ? null : priceTotalsText(cost, i18n.language, costUnit, t)
  const costUnknownLine = costText?.amount && costText.unknownCount > 0
    ? t('generationCommon.batchPlan.estCostUnknownCount', { count: costText.unknownCount })
    : ''

  const detailLabel =
    t('generationCommon.batchPlan.firstWave', { count: firstWaveCount }) +
    (plan.blocked.length > 0 ? t('generationCommon.batchPlan.blocked', { count: plan.blocked.length }) : '')

  return (
    <div className={cn('absolute inset-0 z-40 pointer-events-none')} data-batch-plan-overlay>
      <ViewportPortal>
        {nodes.map((node) => {
          const wave = waveByNode.get(node.id)
          const blockedInfo = blockedById.get(node.id)
          if (!wave && !blockedInfo) return null
          const waiting = blockedInfo ? isWaitingReason(blockedInfo.reason) : false
          return (
            <button
              type="button"
              key={node.id}
              className={cn(
                'absolute flex h-6 min-w-6 items-center justify-center rounded-full px-1',
                'text-micro font-medium border',
                blockedInfo
                  ? waiting
                    // 等待类：不穿红衣——中性 accent-soft，可点（去处理那张卡）。
                    ? 'bg-nomi-accent-soft text-nomi-accent border-transparent cursor-pointer pointer-events-auto'
                    // 真失败/环：danger。
                    : 'bg-workbench-danger-soft text-workbench-danger border-workbench-danger cursor-pointer pointer-events-auto'
                  : 'bg-nomi-accent-soft text-nomi-accent border-transparent pointer-events-none',
              )}
              // flow 坐标 = 节点左上角；居中压在角上，再按 1/zoom 反向缩放保持定大。
              style={{ left: node.position.x, top: node.position.y, transform: `translate(-50%, -50%) scale(${1 / zoom})` }}
              data-batch-wave-badge={node.id}
              title={blockedInfo ? blockedInfo.detail : t('generationCommon.batchPlan.waveTitle', { wave })}
              onClick={blockedInfo ? () => focusForBlocked(node.id, blockedInfo.reason) : undefined}
              onPointerDown={(event) => event.stopPropagation()}
              disabled={!blockedInfo}
            >
              {blockedInfo ? (waiting ? '⏳' : '⚠') : wave}
            </button>
          )
        })}
      </ViewportPortal>
      <div
        className={cn(
          // 舞台顶部居中，最宽 = 舞台宽 − 24px（左右各留 12px）；放不下时只让中间那句说明省略。
          'pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 w-max max-w-[calc(100%-24px)]',
          'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-nomi border border-nomi-line bg-nomi-paper py-2 px-3 shadow-nomi-md',
        )}
      >
        <IconListCheck size={16} className={cn('shrink-0 text-nomi-accent')} aria-hidden />
        <span className={cn('shrink-0 text-body-sm font-medium text-nomi-ink whitespace-nowrap')}>
          {t('generationCommon.batchPlan.summary', { count: planCount, waves: plan.waves.length })}
        </span>
        <span className={cn('min-w-[10rem] flex-auto line-clamp-2 text-caption text-nomi-ink-60')} title={detailLabel} data-batch-plan-detail>
          {detailLabel}
        </span>
        {costText ? (
          // 价格那一格不被挤（#1982）：整格 shrink-0；里面是合计一行 + 估不出小字一行。
          <span className={cn('flex shrink-0 flex-col')}>
            <span
              className={cn(
                'inline-flex items-center gap-1 text-caption whitespace-nowrap',
                costText.amount ? 'text-nomi-ink-60' : 'text-nomi-ink-40',
              )}
              data-batch-plan-cost
            >
              {costText.amount !== null ? (
                <>
                  {t('generationCommon.batchPlan.estCost')}
                  <span className={cn('inline-flex items-center gap-1')} data-batch-plan-cost-amount>
                    <SendCostTotalsAmount parts={costText.parts} />
                  </span>
                </>
              ) : (
                t('generationCommon.batchPlan.estCostUnknown')
              )}
            </span>
            {costUnknownLine ? (
              <span className={cn('text-micro text-nomi-ink-40 whitespace-nowrap')} data-batch-plan-cost-unknown>
                {costUnknownLine}
              </span>
            ) : null}
          </span>
        ) : null}
        <DecisionBar
          inline
          className="shrink-0"
          cancelLabel={t('generationCommon.batchPlan.cancel')}
          onCancel={cancel}
          primaryLabel={t('generationCommon.batchPlan.generate')}
          onPrimary={() => void confirm()}
          primaryDisabled={planCount === 0}
        />
      </div>
    </div>
  )
}
