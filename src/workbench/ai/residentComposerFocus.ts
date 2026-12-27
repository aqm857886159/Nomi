import React from 'react'
import { create } from 'zustand'
import { logRendererWarn } from '../../desktop/rendererLog'
import { declareStoreLifetime } from '../project/storeLifetime'

/**
 * 「把光标放进常驻 Agent 的输入框」的一次请求。Mod+J、点开顶栏 Nomi 入口、面板头部三选一、
 * 空态起手句都走这一扇门。
 *
 * 输入框只有它的主人（ProjectAgentResidentShell，手里有编辑器实例）聚焦得了，请求方不认识输入框长什么样。
 * 之前外壳在页面里按标签名找 `#project-agent-resident textarea`：10-12 输入框换成 TipTap 之后页里没有 textarea，
 * 找不到就什么也不做，Mod+J 打开 Agent 后焦点一直留在 BODY（docs/fixes/2026-10-27-agent-composer-focus.root-cause.json）。
 *
 * 为什么是一份小状态而不是直接调：收起时面板挂在看不见的容器里，形态切过去要等下一次提交才挪到可见处，
 * 按下那一帧聚焦必然落空。请求留着，主人每帧试一次，焦点真的进了编辑器才算数；试满 COMPOSER_FOCUS_FRAME_BUDGET
 * 帧还不行就丢掉并记一条日志——不在用户已经去点别处之后再把焦点抢回来。
 */
type ResidentComposerFocusState = { request: ComposerFocusRequest | null }

/** 一次请求。`select`：光标不放句末，把框里的这个词选上（空态「改成我的」：选中「牙膏」，打字就换掉）。每次都是新对象，新旧请求按身份分。 */
type ComposerFocusRequest = { readonly select?: string }

export const useResidentComposerFocusStore = create<ResidentComposerFocusState>(() => ({ request: null }))

/**
 * 寿命：`request` 是 project——它是「这个项目的面板该拿焦点」；切到别的项目后还没取走的请求不该落到新项目的面板上。
 * 切项目 / 关项目时清回 null。
 * @internal 只给测试用
 */
export const residentComposerFocusStoreLifetime = declareStoreLifetime({
  store: 'useResidentComposerFocusStore',
  fields: { request: 'project' },
  releaseProject: () => useResidentComposerFocusStore.setState({ request: null }),
})

/** 约半秒（60fps）。形态切换后面板一两帧内就挪到可见处；再久说明面板根本没挂出来，别再等。 */
export const COMPOSER_FOCUS_FRAME_BUDGET = 30

export function requestResidentComposerFocus(select?: string): void {
  useResidentComposerFocusStore.setState({ request: { select } })
}

/** 主人落焦点用到的那一点编辑器能力（TipTap 的 Editor 结构上满足它）。 */
type FocusableEditor = {
  isDestroyed: boolean
  view: { hasFocus(): boolean; focus(): void }
  commands: { focus(position: 'end'): unknown; setTextSelection(range: { from: number; to: number }): unknown }
  state: { doc: { descendants(visit: (node: { text?: string }, position: number) => boolean | void): void } }
}

/** 这个词在框里的位置；框里没有这个词就是 null。 */
function rangeOf(editor: FocusableEditor, word: string): { from: number; to: number } | null {
  let range: { from: number; to: number } | null = null
  editor.state.doc.descendants((node, position) => {
    const at = range ? -1 : node.text?.indexOf(word) ?? -1
    if (at >= 0) range = { from: position + at, to: position + at + word.length }
    return !range
  })
  return range
}

/**
 * 把光标放进编辑器：点名了一个词就把它选上；没点名，已经在里面就不动光标，否则放到句末。返回焦点真的进了编辑器没有（view.hasFocus()），
 * 不是「调过 focus 了」——面板还在看不见的容器里时调了也落不上，要返回 false 让请求留到下一帧。
 * commands.focus 在桌面上要等一帧才真聚焦（TipTap 内部用 requestAnimationFrame），所以接着同步调一次 view.focus()。
 */
export function focusComposerEditor(editor: FocusableEditor | null, select?: string): boolean {
  if (!editor || editor.isDestroyed) return false
  const word = select ? rangeOf(editor, select) : null
  if (word) editor.commands.setTextSelection(word)
  else if (editor.view.hasFocus()) return true
  else editor.commands.focus('end')
  editor.view.focus()
  return editor.view.hasFocus()
}

/**
 * 输入框的主人调。有请求且 `focus` 就绪时每帧调一次 `focus`；它返回 true（焦点真的进了编辑器）才清掉请求。
 * 新请求顶掉旧请求：旧的那一轮停下，新的从头计帧。
 */
export function useResidentComposerFocusRequest(focus: ((select?: string) => boolean) | null): void {
  const pending = useResidentComposerFocusStore((state) => state.request)
  React.useEffect(() => {
    if (pending === null || !focus) return undefined
    let attempts = 0
    let frame = 0
    const attempt = () => {
      if (useResidentComposerFocusStore.getState().request !== pending) return
      if (focus(pending.select)) {
        useResidentComposerFocusStore.setState({ request: null })
        return
      }
      attempts += 1
      if (attempts < COMPOSER_FOCUS_FRAME_BUDGET) {
        frame = requestAnimationFrame(attempt)
        return
      }
      useResidentComposerFocusStore.setState({ request: null })
      logRendererWarn('resident-composer-focus-expired', { attempts })
    }
    frame = requestAnimationFrame(attempt)
    return () => cancelAnimationFrame(frame)
  }, [focus, pending])
}
