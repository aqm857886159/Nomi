// 助手替他开好了「改一块」，在等他点头的那几问。
//
// 点头只有一个动作：图上写字框的发送键，或对话栏那一格的「生成」，两处按的是同一下（`sendRegionEdit`），
// 发的都是他此刻看到的框和那句话——助手开口以后他又挪了框、改了字，发的就是改过的。没有他这一下，谁也发不出去。
import { create } from 'zustand'
import type { ModelOption } from '../../../config/models'
import { declareStoreLifetime } from '../../project/storeLifetime'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { VendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import { confirmAndRunNode } from '../runner/generationRunController'
import type { GenerationRunOutcome } from '../runner/generationRunOutcome'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { RegionEditRequest } from './regionEdit'
import { regionDraftKey } from './regionEditSession'

export type RegionEditAsk = Readonly<{
  id: string
  nodeId: string
  /** 问的是哪一版：主图换了，这一问就作废。 */
  draftKey: string
  /** 开口那一刻的目录：对话栏那一格照它挑模型、问价，和写字框一样。 */
  options: readonly ModelOption[]
  readMappings: VendorMappingsReader
  /** 他已经点了头、正在发：这时收不回。 */
  sending: boolean
  answer: (outcome: GenerationRunOutcome) => void
}>

export const useRegionEditAsks = create<{ asks: readonly RegionEditAsk[] }>(() => ({ asks: [] }))
declareStoreLifetime({
  store: 'useRegionEditAsks',
  fields: { asks: 'project' },
  releaseProject: () => { for (const { id } of useRegionEditAsks.getState().asks) answerRegionEditAsk(id, 'unavailable') },
})

export function answerRegionEditAsk(id: string, outcome: GenerationRunOutcome): void {
  const ask = useRegionEditAsks.getState().asks.find((item) => item.id === id)
  if (!ask) return
  useRegionEditAsks.setState((state) => ({ asks: state.asks.filter((item) => item !== ask) }))
  ask.answer(outcome)
}

/** 不改了：他点了「取消」，或者助手那头改口了。正在发的那一笔不归这里收。 */
export function declineRegionEditAsk(id: string): void {
  if (!useRegionEditAsks.getState().asks.find((item) => item.id === id)?.sending) answerRegionEditAsk(id, 'declined')
}

export const isRegionEditAsked = (nodeId: string): boolean => useRegionEditAsks.getState().asks.some((ask) => ask.nodeId === nodeId)

/** 开口问，等到他点头（开跑了）、不要了，或者那一版不在了。 */
export function askRegionEdit(input: Omit<RegionEditAsk, 'nodeId' | 'draftKey' | 'sending' | 'answer'> & { node: GenerationCanvasNode }): Promise<GenerationRunOutcome> {
  const { node, ...ask } = input
  const draftKey = regionDraftKey(node)
  return new Promise((resolve) => {
    const stop = useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.nodes === previous.nodes) return
      const current = state.nodes.find((item) => item.id === node.id)
      const pending = useRegionEditAsks.getState().asks.find((item) => item.id === ask.id)
      if (!pending?.sending && (!current || regionDraftKey(current) !== draftKey)) answerRegionEditAsk(ask.id, 'unavailable')
    })
    const answer = (outcome: GenerationRunOutcome): void => { stop(); resolve(outcome) }
    useRegionEditAsks.setState((state) => ({ asks: [...state.asks, { ...ask, nodeId: node.id, draftKey, sending: false, answer }] }))
  })
}

export type RegionEditSendBinding = Readonly<{
  draftKey?: string
  askId?: string
}>

/**
 * 他按下去的那一下。助手正问着这张，这一下就是回答。
 * 点击那一刻同步绑定原项目（经 confirmAndRunNode 入口签发）、原问及原图版本；
 * 异步画圈返回后若项目已切、原图版本已换或提问已取消，直接终止，绝不退回手动发送。
 */
export async function sendRegionEdit(
  nodeId: string,
  requestOrBuild: RegionEditRequest | (() => Promise<RegionEditRequest>),
  binding?: RegionEditSendBinding,
): Promise<GenerationRunOutcome> {
  const currentAtClick = useGenerationCanvasStore.getState().nodes.find((item) => item.id === nodeId)
  const expectedDraftKey = binding?.draftKey ?? (currentAtClick ? regionDraftKey(currentAtClick) : undefined)
  const clickedAsk = binding?.askId
    ? useRegionEditAsks.getState().asks.find((ask) => ask.id === binding.askId)
    : useRegionEditAsks.getState().asks.find((ask) => ask.nodeId === nodeId && (!expectedDraftKey || ask.draftKey === expectedDraftKey))
  if (binding?.askId && !clickedAsk) return 'declined'
  const id = clickedAsk?.id
  let askClosedOutcome: GenerationRunOutcome | null = null
  const unsubscribeAsks = id
    ? useRegionEditAsks.subscribe((state) => {
        if (!state.asks.some((ask) => ask.id === id) && askClosedOutcome === null) {
          const live = useGenerationCanvasStore.getState().nodes.find((item) => item.id === nodeId)
          askClosedOutcome = !live || (expectedDraftKey && regionDraftKey(live) !== expectedDraftKey) ? 'unavailable' : 'declined'
        }
      })
    : undefined

  const claimSending = (): GenerationRunOutcome | null => {
    const live = useGenerationCanvasStore.getState().nodes.find((item) => item.id === nodeId)
    if (expectedDraftKey && (!live || regionDraftKey(live) !== expectedDraftKey)) return 'unavailable'
    if (!id) return null
    const pending = useRegionEditAsks.getState().asks.find((ask) => ask.id === id)
    if (!pending) return askClosedOutcome ?? 'declined'
    if (pending.draftKey !== (live ? regionDraftKey(live) : expectedDraftKey)) return 'unavailable'
    useRegionEditAsks.setState((state) => ({ asks: state.asks.map((ask) => (ask.id === id ? { ...ask, sending: true } : ask)) }))
    return null
  }

  const answer = (outcome: GenerationRunOutcome): void => { if (id) answerRegionEditAsk(id, outcome) }
  // 「开跑了」只认 onStarted：提交前就停下的那几种，不能对助手说成已经发出去、正在扣钱。
  let missed: GenerationRunOutcome = 'unavailable'
  try {
    let regionEditOption: RegionEditRequest | (() => Promise<RegionEditRequest | GenerationRunOutcome>)
    if (typeof requestOrBuild === 'function') {
      regionEditOption = async () => {
        const built = await requestOrBuild()
        const aborted = claimSending()
        if (aborted) {
          missed = aborted
          return aborted
        }
        return built
      }
    } else {
      const aborted = claimSending()
      if (aborted) {
        missed = aborted
        return aborted
      }
      regionEditOption = requestOrBuild
    }
    const outcome = await confirmAndRunNode(nodeId, { initiator: 'user', regionEdit: regionEditOption, onStarted: () => answer('started') })
    if (outcome === 'declined') missed = outcome
    return outcome
  } finally {
    unsubscribeAsks?.()
    answer(missed)
  }
}
