import i18n from '../../../i18n'
import { requiresGenerationRequote } from '../../../../electron/shared/generationFailureDetect'
import { failedSampleFinalOf } from '../model/sampleFacts'
import { failedRegionEditOf } from '../regionEdit/regionEditRuns'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import type { GenerationRunInputOptions } from '../runner/generationNodeReadiness'
import type { confirmAndRunNode } from '../runner/generationRunController'
import { sampleFinalCredits } from './useSendCost'
import { checkCardPrice, prepareCardPrices, confirmGenerationSpend, describeGenerationCost, generationCostContextForNode, generationSpendNeedsCard, generationSpendsCredits, spendCostKind, withGenerationEtaStats, type CardPrices, type ResendPrice } from './spendConfirm'
import { sameApprovableRequest, withAwaitedFilled } from '../../../../electron/shared/canvas/approvedRequest'
import type { GenerationScopePlan } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { graphAwaiting, upstreamInBatch } from '../runner/approvedCanvasRequest'
import type { RunGraph } from '../runner/runProjectDelivery'
import { priceCandidateOf, type PriceCandidate } from './useNodePricePreview'

/**
 * 创作者在一张卡上看过价、点过头的那几份：节点 → 当时问价的那一份请求。后面再发这几张节点时交出它，现在要发的还是同一份就不再问；
 * 交不出、或者变了，就照现在的价再弹一张。没有「跳过确认」这个开关——少弹一张卡只能拿看过的那一份来换。
 */
export type ShownQuotes = ReadonlyMap<string, PriceCandidate>

/** 这一批每张节点要问的价。同批还没出的上一步按「出好了」算，和点头时封住的那一份（`approveCanvasRequests`）是同一张图。 */
export function planQuotes(plan: Pick<GenerationScopePlan, 'waves' | 'edgesUsed'>, graph: RunGraph, nodeIds: readonly string[] = plan.waves.flat()): PriceCandidate[] {
  return nodeIds.map((nodeId) => {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId)
    return node ? priceCandidateOf(node, graphAwaiting(graph, upstreamInBatch(plan, nodeId))) : { rowId: nodeId, request: null }
  })
}

/** 只抹不影响模型请求的落位信息（节点号、文稿号、物化操作号和客户号）、本地缓存旗标（forceRerun，见 provenance.ts），以及派生上传名单、模型显示名。方案、镜头、画面、生产身份和发给模型的参数仍参与比较。 */
function comparable(candidate: VendorPriceRequest | null | undefined) {
  if (!candidate) return null
  const { vendorKey, request } = candidate
  const {
    nodeId: _nodeId, creationDocumentId: _creationDocumentId,
    materializationOperationId: _materializationOperationId, materializationClientId: _materializationClientId,
    activeAssetUrls: _activeAssetUrls, modelLabel: _modelLabel, forceRerun: _forceRerun, ...extras
  } = request.extras ?? {}
  return { ...request, extras, vendorKey }
}

/** 现在要发的，还是不是他在卡上看过价的那一份。提示词不在问价单里：只改了词不重问，照新词发。 */
export function stillAsShown(shown: PriceCandidate | undefined, now: PriceCandidate): boolean {
  return sameApprovableRequest(comparable(shown?.request), comparable(now.request))
}

/** 卡上那一份里还没出的图，现在有了着落（出好了的地址，或者换成了画布上的节点号）：填进去再比。 */
export function shownWith(shown: PriceCandidate, landed: Readonly<Record<string, string>>): PriceCandidate {
  return shown.request ? { ...shown, request: { ...shown.request, request: withAwaitedFilled(shown.request.request, landed) } } : shown
}

/** 普通单点免弹。改一块、出高清重问的是自己的失败记录，合并卡吻合时沿用原行。 */
export function singleNodeSpendCard(input: {
  project: ProjectExecutionContext
  nodeId: string
  node: GenerationCanvasNode | undefined
  spending: GenerationCanvasNode | undefined
  graph: ComposerGraph
  sampleFinal: GenerationRunInputOptions['sampleFinal']
  regionEdit: GenerationRunInputOptions['regionEdit']
  opts: Parameters<typeof confirmAndRunNode>[1]
}) {
  const { project, nodeId, node, spending, graph, sampleFinal, regionEdit, opts } = input
  const current = (): PriceCandidate => opts.deferredMaterialization?.price ?? (node
    ? priceCandidateOf(node, graph, { sampleFinal: sampleFinal?.request, regionEdit })
    : { rowId: nodeId, request: null })
  const shown = opts.initiator === 'user' && opts.shown?.rowId === nodeId && stillAsShown(opts.shown, current()) ? opts.shown : undefined
  const failure = sampleFinal ? failedSampleFinalOf(node?.runs) : regionEdit ? failedRegionEditOf(node?.runs) : null
  const changedSinceShown = Boolean(opts.shown && !shown) || requiresGenerationRequote(failure?.error)
  const show = !shown && generationSpendNeedsCard([spending], { initiator: opts.initiator, changedSinceShown })
  let approved = shown
  let card: CardPrices | undefined
  return {
    show,
    get quoteId() { return approved?.quoteId },
    checkPrice: () => checkCardPrice(project.binding.projectId, nodeId, approved),
    release: () => card?.release(),
    async resendPrice(secondFinal: boolean): Promise<ResendPrice> {
      // 重发警示也是这次付款的确认卡。若已有单镜或整批批准，用原价，不能趁警示弹出改签新价。
      if (!card && !approved?.quoteId && (secondFinal || generationSpendsCredits([spending]))) {
        const row = current()
        card = await prepareCardPrices(project.binding.projectId, [row], Boolean(opts.rerun || opts.deferredMaterialization))
        approved = card.shown.get(row)
      }
      if (secondFinal && sampleFinal) {
        const { resolution } = sampleFinal.request
        const credits = await sampleFinalCredits(sampleFinal.source, resolution, i18n.language, card?.quoted?.[0]?.price)
        return { secondSampleFinal: { resolution, ...(credits ? { credits } : {}) } }
      }
      return { quoted: card?.quoted }
    },
    async ask(): Promise<boolean> {
      if (shown) return true
      const variant = opts.rerun && i18n.t('generationCommon.spend.generateVariant')
      const kind = node ? spendCostKind(node.kind) : 'image'
      const eta = show && await withGenerationEtaStats(generationCostContextForNode(spending, project.binding.projectId))
      const price = show ? [current()] : []
      const spendGraph = sampleFinal && spending ? { nodes: [spending], edges: [] } : opts.deferredMaterialization?.graph
      return confirmGenerationSpend([spending], {
        project, price, changedSinceShown, initiator: opts.initiator,
        drafts: Boolean(opts.rerun || opts.deferredMaterialization),
        onPriceConfirmed: accepted => { card = accepted; approved = accepted.shown.get(price[0]) },
        ...(spendGraph ? { graph: spendGraph } : {}),
        title: variant || opts.title || i18n.t('generationCommon.spend.startGeneration'),
        message: eta ? describeGenerationCost(1, kind, eta, price) : '',
        confirmLabel: variant || opts.confirmLabel || i18n.t('generationCommon.spend.generate'),
      })
    },
  }
}
