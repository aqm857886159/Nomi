// 这句话里指着哪几样东西。
//
// 句子是唯一的主人：画布上的框、时间轴上的号、输入框里的标签都从草稿里那几条链接读出来。
// 所以删掉标签框就没了，⌘Z 都回来，发出去草稿清空、框和号一起收走，历史里那句话自己带着。
// 这里的 store 只放一眨眼的事：是不是正在指、鼠标停在哪一样上、哪一样在闪、哪个框正被拖着。
import React from 'react'
import type { Editor } from '@tiptap/react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { mentionUrlsInOrder } from '../../assets/promptMentions'
import type { RegionRect } from '../../../../electron/shared/imageRegion'
import { EXTERNAL_FLASH_MS } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { declareStoreLifetime } from '../../project/storeLifetime'
import { useWorkbenchStore } from '../../workbenchStore'
import { nextNumber, parseThingUrl, sameThing, thingUrl, type Thing, type ThingInText } from '../../../../electron/shared/thingLink'

type PointingState = {
  /** 「指一处」按下了：在卡上拖是圈一处，点是指这张卡，点一段是指这一段。 */
  pointing: boolean
  /** 鼠标停着的那一样（标签、框、片段，谁停都算）。 */
  lit: Thing | null
  /** 刚点到、刚过去的那一样，闪一下。 */
  flash: Thing | null
  /** 正被拖的那个框此刻在哪；松手才写进句子（一次撤销）。 */
  live: Readonly<{ url: string; box: RegionRect }> | null
}

/** 输入框里的标签多一颗 ×；历史和回话里没有。 */
export const ThingTagRemoval = React.createContext<((url: string) => void) | null>(null)

const STILL: PointingState = { pointing: false, lit: null, flash: null, live: null }
export const usePointing = create<PointingState>(() => STILL)

let flashTimer: ReturnType<typeof setTimeout> | undefined

export function flashThing(thing: Thing): void {
  clearTimeout(flashTimer)
  usePointing.setState({ flash: thing })
  flashTimer = setTimeout(() => usePointing.setState({ flash: null }), EXTERNAL_FLASH_MS)
}

/** 寿命：指着的是这个项目里的东西，换项目就清。 */
declareStoreLifetime({
  store: 'usePointing',
  fields: { pointing: 'project', lit: 'project', flash: 'project', live: 'project' },
  releaseProject: () => { clearTimeout(flashTimer); usePointing.setState(STILL) },
})

const setPointing = (pointing: boolean): void => usePointing.setState({ pointing })
export const stopPointing = (): void => setPointing(false)
export const startPointing = (): void => setPointing(true)

/** 鼠标停上来、离开。离开只放掉自己点亮的那一样，不碰别人刚点亮的。 */
export const lightThing = (thing: Thing): void => usePointing.setState({ lit: thing })
export const unlightThing = (thing: Thing): void => {
  if (sameThing(usePointing.getState().lit, thing)) usePointing.setState({ lit: null })
}

/** 停着、闪着的是不是它。 */
export function useThingGlow(thing: Thing): Readonly<{ hot: boolean; flash: boolean }> {
  return usePointing(useShallow((state) => ({ hot: sameThing(state.lit, thing), flash: sameThing(state.flash, thing) })))
}

let read: Readonly<{ text: string; things: readonly ThingInText[] }> = { text: '', things: [] }
/** 句子里指着的几样，按先后。每打一个字每张卡都会问一遍，所以同一句话只读一次。 */
export function thingsIn(text: string): readonly ThingInText[] {
  if (read.text !== text) {
    read = { text, things: mentionUrlsInOrder(text).flatMap((url) => { const link = parseThingUrl(url); return link ? [{ ...link, url }] : [] }) }
  }
  return read.things
}

function useThings(match: (thing: Thing) => boolean): readonly ThingInText[] {
  const urls = useWorkbenchStore(useShallow((state) => thingsIn(state.projectAgentDraft).filter((entry) => match(entry.thing)).map((entry) => entry.url)))
  return React.useMemo(() => urls.map((url) => ({ ...parseThingUrl(url)!, url })), [urls])
}
export const useThingsOnNode = (nodeId: string): readonly ThingInText[] =>
  useThings((thing) => (thing.kind === 'node' || thing.kind === 'area') && thing.nodeId === nodeId)
export const useThingsOnClip = (clipId: string): readonly ThingInText[] =>
  useThings((thing) => thing.kind === 'clip' && thing.clipId === clipId)

/** 正写着的那个输入框。改句子一律走它：能撤销，光标也还在原处。 */
let sentence: Editor | null = null
export function connectSentence(editor: Editor): void { sentence = editor }
const liveSentence = (): Editor | null => (sentence && !sentence.isDestroyed ? sentence : null)

/** 指着它的那条链接：句子里已经有它就用同一条（号也是同一个），没有就接着往下数。 */
export function linkInSentence(thing: Thing): string {
  const things = thingsIn(useWorkbenchStore.getState().projectAgentDraft)
  return things.find((entry) => sameThing(entry.thing, thing))?.url ?? thingUrl({ thing, n: nextNumber(things) })
}

/** 指到一样东西：在光标那里写进一枚标签。已经指着它就不重复，让那一枚亮一下。 */
export function pointAt(thing: Thing): void {
  const editor = liveSentence()
  if (!editor) return
  const things = thingsIn(useWorkbenchStore.getState().projectAgentDraft)
  const already = things.find((entry) => sameThing(entry.thing, thing))
  if (already) {
    editor.commands.focus()
    flashThing(already.thing)
    return
  }
  // 还没点进过输入框时光标停在最前面：那就接在句尾。
  const untouched = !editor.isFocused && editor.state.selection.from <= 1
  editor.chain().focus(untouched ? 'end' : undefined).insertAssetMention(linkInSentence(thing)).run()
}

function eachTag(editor: Editor, url: string, visit: (pos: number, size: number) => void): void {
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'assetMention' && node.attrs.url === url) visit(pos, node.nodeSize)
  })
}

/** 框拖好了：句子里那一枚换成新位置，号不变。 */
export function moveArea(entry: ThingInText, box: RegionRect): void {
  const editor = liveSentence()
  if (!editor || entry.thing.kind !== 'area') return
  const url = thingUrl({ thing: { ...entry.thing, box }, n: entry.n })
  const { tr } = editor.state
  eachTag(editor, entry.url, (pos) => tr.setNodeAttribute(pos, 'url', url))
  if (tr.docChanged) editor.view.dispatch(tr)
}

/** 不指它了：拿掉句子里那一枚。 */
export function dropThing(url: string): void {
  const editor = liveSentence()
  if (!editor) return
  const { tr } = editor.state
  const spots: { pos: number; size: number }[] = []
  eachTag(editor, url, (pos, size) => spots.push({ pos, size }))
  for (const { pos, size } of spots.reverse()) tr.delete(pos, pos + size)
  if (tr.docChanged) editor.view.dispatch(tr)
  editor.commands.focus()
  usePointing.setState({ lit: null })
}
