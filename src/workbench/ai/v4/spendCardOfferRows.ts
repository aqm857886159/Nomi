// 付费确认拆开之后（2026-11-15，设计卡 docs/plan/2026-11-15-spend-ask-split.md），这一次出价的那一组镜头住在对话里、
// 挂在 Agent 那一条生成记录下面；确认条（输入框上方）只剩共同参数 + 两颗按钮。两处读的是同一份投影（`projectSpendCard`）：
// 确认条体（`AgentPanelV4SpendCardBody`）拿到投影后把行数据放进这里，对话里那一组（`GenerationReceiptPointers`）按出价号读出来。
//
// 为什么是一只每面板一份的小 store、而不是从面板外壳往下传：外壳只把确认条体当一整块塞进介入槽（它不认识行），
// 而那一组要画在对话流里另一个位置；同一份事实不在两处各算一遍，也不为它改外壳。每面板一份（context 给），
// 两个面板（主窗 / 弹出窗）各说各的那一笔，不串。
import React from 'react'
import { createStore, type StoreApi } from 'zustand/vanilla'
import { useStore } from 'zustand'
import type { NodePointerSubject } from '../pointer/nodePointerModel'
import type { SpendCardAsk, SpendCardPointer } from './agentPanelSpendCard'
import type { GenerationOffer } from './agentPanelV4Types'

/** 这一次出价的号：对话里那一条生成记录带着同一个号（`receipt.generation`）。 */
export type SpendOfferRows = GenerationOffer & Readonly<{
  pointers: readonly SpendCardPointer[]
  /** 主按钮这一下要交的那几条和它们一共多少（卡上写着的那个数）；正在发出 / 失败时没有。 */
  asking?: SpendCardAsk
  /** 一下动作在路上：行尾「不生成 ×」/「恢复」置灰。 */
  busy: boolean
  onExclude: (shotId: string) => void
  onRestore: (shotId: string) => void
}>

type SpendOfferRowsState = Readonly<{
  offer: SpendOfferRows | null
  /** 最后一次问他的那几条和那个数。卡收掉以后还在：下面那句「都发出去了，扣约」说的就是他点头时看着的数，不另算。 */
  asked: (SpendCardAsk & GenerationOffer) | null
}>

export type SpendOfferRowsStore = StoreApi<SpendOfferRowsState>

export function createSpendOfferRowsStore(): SpendOfferRowsStore {
  return createStore<SpendOfferRowsState>()(() => ({ offer: null, asked: null }))
}

/** 面板给；缺席（确认条体单独画在实验室里、没有对话流）= 不放、读到的永远是空。 */
export const SpendOfferRowsContext = React.createContext<SpendOfferRowsStore | null>(null)

const EMPTY_STORE = createSpendOfferRowsStore()

/** 确认条体挂着时把这一次出价的行放进去，换了 / 卸了就拿掉（只拿掉自己放的那一份）。 */
export function usePublishSpendOfferRows(offer: SpendOfferRows): void {
  const store = React.useContext(SpendOfferRowsContext)
  React.useLayoutEffect(() => {
    if (!store) return undefined
    store.setState({
      offer,
      ...(offer.asking ? { asked: { ...offer.asking, operationId: offer.operationId, ...(offer.presentationId ? { presentationId: offer.presentationId } : {}) } } : {}),
    })
    return () => {
      if (store.getState().offer === offer) store.setState({ offer: null })
    }
  }, [store, offer])
}

/** 两处说的是不是同一回出价。有一边没记哪一回（升级前的对话），就只比单号。 */
export function sameOffer(left: GenerationOffer, right: GenerationOffer): boolean {
  return left.operationId === right.operationId
    && (!left.presentationId || !right.presentationId || left.presentationId === right.presentationId)
}

/** 对话里那一组读：这一次出价此刻的行；挂着的是别的一回就是空。 */
export function useSpendOfferRows(operationId: string, presentationId?: string): SpendOfferRows | null {
  const store = React.useContext(SpendOfferRowsContext) ?? EMPTY_STORE
  return useStore(store, (state) => (state.offer && sameOffer(state.offer, { operationId, presentationId }) ? state.offer : null))
}

/** 他点头时看着的那几条和那个数（只认这一次出价的）。 */
export function useSpendAsked(operationId: string, presentationId?: string): SpendCardAsk | null {
  const store = React.useContext(SpendOfferRowsContext) ?? EMPTY_STORE
  return useStore(store, (state) => (state.asked && sameOffer(state.asked, { operationId, presentationId }) ? state.asked : null))
}

/** 一行要指的那个节点（还没落到画布上的那一镜 nodeId 是空串：指向元素画中性占位、不可点）。 */
export function spendOfferSubject(pointer: SpendCardPointer): NodePointerSubject {
  return {
    nodeId: pointer.nodeId,
    fallbackLabel: { shot: pointer.shotRef },
    removed: pointer.removed,
    ...(pointer.hostFailure ? { hostFailure: pointer.hostFailure } : {}),
    ...(pointer.hostStatus ? { hostStatus: pointer.hostStatus } : {}),
    ...(pointer.outcome ? { outcome: pointer.outcome } : {}),
    ...(pointer.note ? { note: pointer.note } : {}),
    ...(pointer.noteModel ? { noteModel: pointer.noteModel } : {}),
  }
}
