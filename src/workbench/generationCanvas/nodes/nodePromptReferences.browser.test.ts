import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import tailwindConfig from '../../../../tailwind.config'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'
import i18n from '../../../i18n'
import { encodeMention } from '../../assets/promptMentions'

/**
 * 写到名字按 Tab 就连上；字里的头像和画布上的参考是一笔：⌘Z / 重做，字、线、跟着线变的设置、「他删过」的账一起走。
 * 真画布 store + 真提示词框，在 chromium 里按真键。结果经 window 回到 Node 断言。
 */

const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { undoDepth, redoDepth } from '@tiptap/pm/history'
import PromptEditor from './src/workbench/assets/PromptEditor'
import { encodeMention } from './src/workbench/assets/promptMentions'
import './src/i18n'
import { acceptRewrite, getRewriteDocumentId, openRewriteTransaction } from './src/workbench/creation/aiRewrite/rewriteSession'
import { promptTextBetween } from './src/workbench/assets/promptTranslateDoc'
import { currentReferenceMedia } from './src/workbench/generationCanvas/nodes/mentionCandidates'
import { createMentionSearch, createMentionSelect } from './src/workbench/generationCanvas/nodes/useNodeMentionSource'
import { insertSuggestionTrigger } from './src/workbench/assets/promptSuggestionMenu'
import { insertAssetMentionWhenReady } from './src/workbench/assets/insertAssetMentionWhenReady'
import { disconnectByHand, promptPatch } from './src/workbench/generationCanvas/store/canvasAutoReference'
import { removeFromArray } from './src/workbench/generationCanvas/nodes/controls/referenceWrites'
import { nodePromptReferences } from './src/workbench/generationCanvas/nodes/nodePromptReferences'
import { findCanvasChange } from './src/workbench/generationCanvas/events/canvasPatchHistory'
import { emitCanvasGesture } from './src/workbench/generationCanvas/events/canvasEventEmitter'
import { withCanvasGestureContext } from './src/workbench/generationCanvas/events/canvasGestureContext'
import { makeChangeId } from './electron/shared/agentCapabilities/changeId'
import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
import { normalizeStoreSnapshot } from './src/workbench/generationCanvas/store/canvasSnapshotNormalizer'
import { useWorkbenchStore } from './src/workbench/workbenchStore'
import { createProjectSessionTestHarness } from './src/workbench/project/projectSessionTestHarness'
import { canvasSlashMenu, useNodePromptAssist } from './src/workbench/generationCanvas/nodes/nodePromptRewrite'
import { NodePromptOptimizer } from './src/workbench/generationCanvas/nodes/NodePromptOptimizer'
import { NodePromptAssistNotice } from './src/workbench/generationCanvas/nodes/NodePromptAssistNotice'
import { TooltipProvider } from './src/design/tooltip'
import oldCanvas from './tests/fixtures/old-user-data/canvas/v0.24.1-mode-nodes/canvas.json'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const settle = () => sleep(60)
/** 停手，等标签出来。 */
const pause = () => sleep(320)
const urlOf = (id) => 'nomi-local://asset/' + id + '.png'
const store = useGenerationCanvasStore
const access = {
  updateNode: (...args) => store.getState().updateNode(...args),
  connectNodes: (...args) => store.getState().connectNodes(...args),
  latestNode: (id) => store.getState().nodes.find((node) => node.id === id),
}
const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="16"/>')
const image = (id, title, y) => ({ id, kind: 'image', title, categoryId: 'shots', position: { x: 0, y }, status: 'success', result: { id: 'r-' + id, type: 'image', url: urlOf(id), thumbnailUrl: PICTURE, createdAt: 1 } })
const NAMES = { chen: '陈默', rainy: '陈默 · 雨夜.jpg', lin: '林夏 · 定妆', shop: '深夜便利店' }
const called = Object.fromEntries(Object.entries(NAMES).map(([id, title]) => [urlOf(id), title.split(' · ')[0]]))
/** 这张卡是分镜里的哪一镜；不是从分镜来的就没有这两个字段。 */
const shotMeta = (shot) => (shot ? { storyboardDesignId: 'design', shotId: 'shot-a' } : {})
const card = (prompt, shot) => ({
  id: 'film', kind: 'video', title: '镜头', categoryId: 'shots', position: { x: 400, y: 0 }, status: 'idle', prompt,
  meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' }, ...shotMeta(shot) },
})
let cardId = 'film'
const film = () => access.latestNode(cardId)

function Box({ rig }) {
  const nodes = store((state) => state.nodes)
  const edges = store((state) => state.edges)
  const node = nodes.find((candidate) => candidate.id === cardId)
  const media = React.useMemo(() => currentReferenceMedia(node, nodes, edges), [node, nodes, edges])
  const owner = React.useMemo(() => ({
    id: cardId, subscribe: store.subscribe, getSnapshot: () => film().prompt ?? '',
    write: (prompt) => { rig.writes.push(prompt); store.getState().updateNode(cardId, promptPatch(film(), store.getState().nodes, prompt)) },
  }), [])
  const [editor, setEditor] = React.useState(null)
  const assist = useNodePromptAssist({ editor, nodeId: cardId, enabled: true, isVideo: true, getDraft: owner.getSnapshot, shot: () => rig.host.sheet()?.shot ?? '' })
  return React.createElement(React.Fragment, null,
    React.createElement(PromptEditor, {
      owner, placeholder: PLACEHOLDER, onReady: (ready) => { rig.editor = ready; setEditor(ready) }, references: rig.host, mentionReferences: media,
      slashMenu: canvasSlashMenu({ items: [], hasTextModel: true, editor, assist, getDraft: owner.getSnapshot, onPrompt() {} }), ...rig.mentions,
    }),
    React.createElement(NodePromptOptimizer, { assist }), React.createElement(NodePromptAssistNotice, { assist }))
}
const PLACEHOLDER = '写这一镜要画的'

/** 假模型：换掉的只有桌面那一头，渲染层整条路都是真的。 */
const asked = []
const streams = new Map()
window.nomiDesktop = {
  promptLibrary: { textBrain: async () => ({ ok: true, brain: { vendor: 'v', modelKey: 'm' } }) },
  tasks: {
    runTextStream: async ({ streamId, request }) => {
      const emit = (event) => streams.get(streamId)?.(event)
      asked.push({ prompt: request.prompt, reply: async (text) => { emit({ type: 'delta', delta: text }); emit({ type: 'done', result: { id: 't', status: 'succeeded' } }); await settle() } })
      return { streamId }
    },
    onTextEvent: (streamId, listener) => { streams.set(streamId, listener); return () => streams.delete(streamId) },
    cancelTextStream: async (streamId) => { asked.stopped = streamId; return { ok: true } },
  },
}
const project = createProjectSessionTestHarness()

/** 和画布卡同一套 @ 候选、同一个选中动作。 */
const canvasMentions = () => {
  const deps = { node: film(), nodeId: cardId, access, libraryAssets: [], reportFeedback() {}, t: (key) => key }
  return { mentionSearch: createMentionSearch(deps), onMentionSelect: createMentionSelect(deps) }
}

async function mount(prompt, { edges = [], cast = ['chen', 'lin', 'shop'], focus = true, host = {}, shot = '' } = {}) {
  cardId = 'film'
  asked.length = 0; asked.stopped = null
  useWorkbenchStore.setState({ storyboardDesignsByDocumentId: { doc: [{ id: 'design', plan: { title: '', anchors: [], shots: [{ index: 1, shotId: 'shot-a', prompt: shot }] } }] } })
  store.getState().restoreSnapshot({ nodes: [...cast.map((id, index) => image(id, NAMES[id] ?? '布景' + id, index * 100)), card(prompt, shot)], edges: [], groups: [], selectedNodeIds: [] })
  for (const id of edges) store.getState().connectNodes(id, 'film', 'reference')
  return openCard({ focus, host })
}

/** 参考那一排第几格的 ×。 */
const removeTile = (index) => removeFromArray({
  node: film(), archMode: null, latestNode: access.latestNode, updateNode: access.updateNode,
  getLatestMeta: () => film().meta, storeDisconnectEdge: store.getState().disconnectEdge,
}, 'referenceImageUrls', index)

/** 打开 cardId 这张卡的提示词框，画布上有什么就是什么。上一张先收掉。 */
let opened = null
async function openCard({ focus = true, host = {} } = {}) {
  opened?.unmount()
  document.body.innerHTML = ''
  const element = document.createElement('div')
  document.body.appendChild(element)
  const rig = { editor: null, writes: [], mentions: canvasMentions(), host: { ...nodePromptReferences(cardId, access, called), ...host } }
  opened = createRoot(element)
  flushSync(() => opened.render(React.createElement(TooltipProvider, null,
    React.createElement('button', { id: 'before' }, '前'), React.createElement(Box, { rig }), React.createElement('button', { id: 'after' }, '后'))))
  await settle()
  if (focus) rig.editor.commands.focus('end')
  await settle()
  return rig
}

/** 看得见的标签写着什么；没有是空的。 */
const tag = (rig) => Array.from(rig.editor.view.dom.querySelectorAll('[data-reference-tag]')).filter((part) => part.checkVisibility()).map((part) => part.innerText.replace(/\\n/g, '')).join('｜')

/** 灰着接在后面的那段字；键帽在的话末尾带着「tab」。 */
const words = (rig) => Array.from(rig.editor.view.dom.querySelectorAll('[data-board="write.words"]')).filter((part) => part.checkVisibility()).map((part) => part.innerText.replace(/\\n/g, '')).join('｜')
const height = (rig) => rig.editor.view.dom.getBoundingClientRect().height
const clickN = async () => { await window.clickOn('[data-board="write.n"]'); await settle() }
const notice = () => document.querySelector('[data-notice]')?.getAttribute('data-notice') ?? ''
/** 整段蓝底的「/帮写 …」。 */
const command = (rig) => rig.editor.view.dom.querySelector('[data-prompt-command]')?.textContent ?? ''
const hint = (rig) => rig.editor.view.dom.querySelector('[data-command-hint]')?.getAttribute('data-command-hint') ?? ''

/** 这一刻的全部真相：字、线（编号和先后都算）、跟着线变的设置、编辑器还能退 / 重做几步、能从画布退几步。 */
const read = (rig) => ({
  prompt: film().prompt,
  shown: rig.editor.getText({ blockSeparator: '\\n' }),
  chips: Array.from(rig.editor.view.dom.querySelectorAll('[data-asset-mention],[data-mention-url]')).length,
  edges: store.getState().edges.map((edge) => ({ ...edge })),
  meta: film().meta,
  undo: undoDepth(rig.editor.state),
  redo: redoDepth(rig.editor.state),
  tag: tag(rig),
  words: words(rig),
  at: rig.editor.isFocused ? '框里' : document.activeElement?.id || document.activeElement?.closest('[data-board]')?.getAttribute('data-board') || '别处',
})

const press = async (key) => { await window.pressKey(key); await settle() }
const type = async (text) => { for (const char of text) await window.typeText(char) }

const undo = async (rig) => { rig.editor.commands.undo(); await settle() }
const redo = async (rig) => { rig.editor.commands.redo(); await settle() }

/** 字里的 url 换回名字，断言好读。 */
const chip = (id) => encodeMention(urlOf(id))

/** 本镜写好的字。 */
const SHOT = '全景，深夜便利店的玻璃门。陈默推开玻璃门，他看见林夏。镜头从店内透过门框向前推近到门外干燥的地面。'

const scenarios = {
  /** 用户原话那条路：一个字一个字写到名字，停手，按一下。 */
  async typeName() {
    const rig = await mount('雨里的')
    await type('陈默')
    const rushed = read(rig)
    await pause()
    const offered = read(rig)
    await press('Tab')
    const linked = read(rig)
    await undo(rig); await pause()
    const undone = read(rig)
    await redo(rig)
    const redone = read(rig)
    await type('回头')
    return { rushed, offered, linked, undone, redone, typed: read(rig) }
  },
  async ignoreTag() {
    const rig = await mount('')
    await type('陈默'); await pause()
    const offered = read(rig)
    await type('回头'); await settle()
    const typed = read(rig)
    await pause()
    return { offered, typed, later: read(rig) }
  },
  async linkAll() {
    const rig = await mount('')
    await type('林夏看着陈默'); await pause()
    const before = read(rig)
    await press('Shift+Tab')
    const linked = read(rig)
    await undo(rig)
    const undone = read(rig)
    await redo(rig)
    return { before, linked, undone, redone: read(rig) }
  },
  /** 字早写好的卡：没点进去也有一颗，没有键帽；点进去按一下全连。 */
  async writtenBefore() {
    const rig = await mount('陈默和林夏站在便利店门口', { focus: false })
    await pause()
    const opened = read(rig)
    rig.editor.commands.focus('start'); await pause()
    const focused = read(rig)
    await press('Tab')
    return { opened, focused, linked: read(rig) }
  },
  async clickTag() {
    const rig = await mount('陈默和林夏站在门口', { focus: false })
    await pause()
    rig.editor.view.dom.querySelector('[data-reference-tag]').click(); await settle()
    return { clicked: read(rig) }
  },
  /** 没建议时 Tab / Shift+Tab 照旧跳控件，字不变。 */
  async nothingToOffer() {
    const rig = await mount('外面在下雨'); await pause()
    await press('Tab')
    const forward = read(rig)
    rig.editor.commands.focus('end'); await pause()
    await press('Shift+Tab')
    return { forward, back: read(rig) }
  },
  /** 手比标签快：第一下只叫出来，第二下才连。 */
  async fasterThanTag() {
    const rig = await mount('')
    await type('陈默')
    await window.pressKey('Tab'); await settle()
    const first = read(rig)
    await press('Tab')
    return { first, second: read(rig) }
  },
  /** 按住不放：连一次就停，焦点也不跳走。 */
  async holdTab() {
    const rig = await mount('')
    await type('陈默'); await pause()
    await window.holdKey('Tab', 6); await settle()
    return { held: read(rig) }
  },
  async escape() {
    const rig = await mount('')
    await type('陈默'); await pause()
    await press('Escape'); await pause()
    const closed = read(rig)
    await press('Tab')
    return { closed, left: read(rig) }
  },
  /** 组字时不出、不抢键；字上屏以后才出。 */
  async composing() {
    const rig = await mount('雨里的')
    await window.compose('陈默'); await pause()
    const composing = read(rig)
    await window.commit('陈默'); await pause()
    const committed = read(rig)
    await window.compose('ta'); await pause()
    // 输入法开着时的 Tab 归输入法（选词），不归标签。
    const key = new KeyboardEvent('keydown', { key: 'Tab', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })
    rig.editor.view.dom.dispatchEvent(key); await settle()
    const again = { ...read(rig), taken: key.defaultPrevented }
    await window.commit('他')
    return { composing, committed, again, after: read(rig) }
  },
  async full() {
    const extra = Array.from({ length: 30 }, (_, index) => 'x' + index)
    const rig = await mount('', { cast: ['chen', ...extra], edges: extra })
    const before = read(rig)
    await type('陈默'); await pause()
    const offered = read(rig)
    await press('Tab')
    return { before, offered, pressed: read(rig) }
  },
  /** 连上最后一张，光标再点到另一个名字后面：念的是眼前这颗标签，不是上一句。 */
  async spoken() {
    const extra = Array.from({ length: 29 }, (_, index) => 'x' + index)
    const rig = await mount('陈默看着', { cast: ['chen', 'lin', ...extra], edges: extra })
    const said = () => document.querySelector('[role=status]').textContent
    await type('林夏'); await pause()
    const offered = said()
    await press('Tab'); await pause()
    const linked = said()
    rig.editor.commands.setTextSelection(3); await pause()
    return { offered, linked, full: said(), tag: tag(rig) }
  },
  async paste() {
    const rig = await mount('')
    await window.paste('陈默和林夏站在门口'); await pause()
    const pasted = read(rig)
    await press('Tab')
    return { pasted, linked: read(rig) }
  },
  async finishLongName() {
    const rig = await mount('走进')
    await type('深夜便'); await pause()
    const offered = read(rig)
    await press('Tab')
    const linked = read(rig)
    await undo(rig)
    return { offered, linked, undone: read(rig) }
  },
  async numberedImage() {
    const rig = await mount('', { edges: ['lin', 'chen'] })
    await type('镜头对着图2'); await pause()
    const offered = read(rig)
    await press('Tab')
    return { offered, linked: read(rig) }
  },
  /** 线本来就在、只补头像。 */
  async chipOnly() {
    const rig = await mount('', { edges: ['chen'] })
    await type('陈默'); await pause()
    const before = read(rig)
    await press('Tab')
    const linked = read(rig)
    await undo(rig)
    return { before, linked, undone: read(rig) }
  },
  /** 有一张没真连上：整笔放回去，字也不动。 */
  async halfLanded() {
    const rig = await mount('', { host: { connect: (images) => { store.getState().connectNodes(images[0].key, 'film', 'reference'); return [] } } })
    await type('陈默'); await pause()
    const before = read(rig)
    await press('Tab')
    return { before, pressed: read(rig) }
  },
  async sameName() {
    const rig = await mount('', { cast: ['chen', 'rainy', 'lin'] })
    await type('陈默'); await pause()
    await press('Tab'); await pause()
    const linked = read(rig)
    const trigger = rig.editor.view.dom.querySelector('[data-board="tab.swap"]')
    if (!trigger) throw new Error('有同名的两张，头像上没有「换一张」')
    // 停在头像上出大图，挂在提示词框外面，不被框切掉；菜单开着时让开，换完也不许自己冒出来。
    const preview = () => Array.from(document.querySelectorAll('[data-storyboard-mention-preview]')).map((big) => big.closest('.ProseMirror') ? '被框切掉' : '整张')
    await window.hoverOn('[data-board="tab.swap"]'); await pause()
    const previews = [preview()]
    await window.clickOn('[data-board="tab.swap"]'); await pause()
    previews.push(preview())
    const rows = Array.from(document.querySelectorAll('[role=menuitemradio]')).map((row) => (row.getAttribute('aria-checked') === 'true' ? '✓' : '') + row.textContent)
    await window.clickOn('[data-menu-item=rainy]'); await pause()
    previews.push(preview())
    const swapped = read(rig)
    await undo(rig)
    return { linked, rows, previews, swapped, undone: read(rig) }
  },
  /** 打 @ 选一张：列表里 Tab 和回车一样；列表开着时不出标签。 */
  async pickFromList() {
    const rig = await mount('')
    await type('看着@陈默'); await pause()
    const listed = read(rig)
    await press('Tab')
    const linked = read(rig)
    await undo(rig)
    const undone = read(rig)
    await redo(rig)
    return { listed, linked, undone, redone: read(rig) }
  },
  /** 点 +：替他打的那个 @ 不留痕。没点进过框里，头像接在他写完的字后面。 */
  async plusThenPick() {
    const rig = await mount('看着', { focus: false })
    const before = read(rig)
    insertSuggestionTrigger(rig.editor, '@'); await pause()
    const listed = Boolean(document.querySelector('[data-mention-list]'))
    await press('Enter')
    const linked = read(rig)
    await undo(rig)
    return { before: { ...before, at: '框里' }, listed, linked, undone: read(rig) }
  },
  async plusThenLeave() {
    const rig = await mount('看着', { focus: false })
    insertSuggestionTrigger(rig.editor, '@'); await settle()
    await press('Escape')
    const closed = read(rig)
    insertSuggestionTrigger(rig.editor, '@'); await type('zz'); await settle()
    await press('Escape')
    const typed = read(rig)
    await type('@'); await settle()
    await press('Escape')
    return { closed, typed, own: read(rig) }
  },
  /** 上传、从别的项目复制：等到手那一刻才落参考，和头像算一步。 */
  async pickLater() {
    const rig = await mount('看着')
    const before = read(rig)
    insertAssetMentionWhenReady(rig.editor, sleep(50).then(() => ({ url: urlOf('chen'), index: () => rig.mentions.onMentionSelect({ key: 'canvas:chen', group: 'canvas', url: urlOf('chen'), label: '陈默' }) })))
    await sleep(120)
    const linked = read(rig)
    await undo(rig)
    return { before, linked, undone: read(rig) }
  },
  async deleteChip() {
    const rig = await mount('陈默' + chip('chen') + '乙' + chip('lin') + '丙' + chip('shop'), { edges: ['chen', 'lin', 'shop'] })
    await pause()
    const before = read(rig)
    rig.editor.commands.setTextSelection(4); await settle()
    await press('Backspace'); await pause()
    const deleted = read(rig)
    await undo(rig); await pause()
    const undone = read(rig)
    await redo(rig); await pause()
    const redone = read(rig)
    // 名字删了再写一遍，才再提。
    await press('Backspace'); await press('Backspace')
    await type('陈默'); await pause()
    return { before, deleted, undone, redone, rewritten: read(rig) }
  },
  /** 同一张图字里还有另一枚头像，删一枚不断线。 */
  async deleteOneOfTwo() {
    const rig = await mount('陈默' + chip('chen') + '转身，' + '陈默' + chip('chen'), { edges: ['chen'] })
    await press('Backspace')
    return { once: read(rig) }
  },
  /** 剪下一段贴到后面：头像换了位置，连线来的、上传来的参考都还在。 */
  async movePassage() {
    const rig = await mount('陈默' + chip('chen') + '和' + chip('up') + '回头。' + '林夏' + chip('lin'), { edges: ['chen', 'lin'] })
    store.getState().updateNode('film', { meta: { ...film().meta, referenceImageUrls: [urlOf('up')] } }); await settle()
    const media = () => currentReferenceMedia(film(), store.getState().nodes, store.getState().edges).map((item) => item.url)
    const look = () => ({ ...read(rig), media: media() })
    const clip = (type, data) => rig.editor.view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }))
    const before = look()
    const data = new DataTransfer()
    rig.editor.commands.setTextSelection({ from: 1, to: 9 }); await settle()
    clip('cut', data); await settle()
    const cut = look()
    rig.editor.commands.focus('end'); await settle()
    clip('paste', data); await settle()
    const moved = look()
    await undo(rig)
    const undoneOnce = look()
    await undo(rig)
    const undone = look()
    await redo(rig); await redo(rig)
    const redone = look()
    // 贴第二遍：参考早就在了，不多连一条。
    clip('paste', data); await settle()
    return { before, cut, moved, undoneOnce, undone, redone, twice: look() }
  },
  /** 在画布上删线、叉参考那一排的格子（连线来的、上传来的），再回框里 ⌘Z / 重做。 */
  async removeOutside() {
    const removals = {
      line: () => disconnectByHand([store.getState().edges.find((edge) => edge.source === 'chen').id]),
      tile: () => removeTile(0),
      upload: () => removeTile(2),
    }
    const seen = {}
    for (const [name, remove] of Object.entries(removals)) {
      const rig = await mount('陈默' + chip('chen') + '乙' + chip('lin') + '丙' + chip('up'), { edges: ['chen', 'lin'] })
      store.getState().updateNode('film', { meta: { ...film().meta, referenceImageUrls: [urlOf('up')] } }); await settle()
      const before = read(rig)
      const media = () => currentReferenceMedia(film(), store.getState().nodes, store.getState().edges).map((item) => item.url)
      const all = media()
      remove(); await settle()
      const removed = { ...read(rig), media: media() }
      await undo(rig)
      const undone = { ...read(rig), media: media() }
      await redo(rig)
      const redone = { ...read(rig), media: media() }
      await undo(rig)
      seen[name] = { before: { ...before, media: all }, removed, undone, redone, again: { ...read(rig), media: media() } }
    }
    return seen
  },
  async outsideRewrite() {
    const rig = await mount('陈默' + chip('chen') + '回头', { edges: ['chen'] })
    const before = read(rig)
    store.getState().updateNode('film', { prompt: '他回头看了一眼' })
    await settle()
    const rewritten = read(rig)
    await undo(rig)
    return { before, rewritten, undone: read(rig) }
  },
  async acceptedRewrite() {
    const rig = await mount('陈默' + chip('chen') + '回头', { edges: ['chen'] })
    const before = read(rig)
    const { view } = rig.editor
    const { state } = view
    const [from, to] = [1, state.doc.content.size - 1]
    view.dispatch(openRewriteTransaction(state, {
      id: 1, documentId: getRewriteDocumentId(state), from, to, original: promptTextBetween(state.doc, from, to), promptIntent: 'video',
      status: 'result', requirement: { text: '别提名字', instruction: '别提名字', skill: null }, result: '他回头看了一眼', failure: null, failureRaw: null,
    }))
    if (!acceptRewrite(view)) throw new Error('这一笔没有采纳')
    await settle()
    const rewritten = read(rig)
    await undo(rig)
    return { before, rewritten, undone: read(rig) }
  },
  /** 助手先改过便利店那张卡；之后在陈默这儿连一张、退回来，那笔助手改动还能单独退。 */
  async unrelatedAgentChange() {
    const rig = await mount('')
    store.getState().captureHistory()
    withCanvasGestureContext({ source: 'agent', txnId: 'txn_p1', proposalId: 'p1', suppressUndoBarriers: true }, () => {
      store.getState().updateNode('shop', { title: '深夜的便利店' })
      emitCanvasGesture([{ type: 'agent.txn.committed', payload: { proposalId: 'p1', changeId: makeChangeId('canvas', 'p1'), objectIds: ['shop'] } }])
    })
    await type('陈默'); await pause()
    await press('Tab')
    const linked = read(rig)
    await undo(rig)
    await redo(rig)
    return { linked, after: findCanvasChange(makeChangeId('canvas', 'p1')) }
  },
  async typeAfterLink() {
    const rig = await mount('')
    await type('陈默'); await pause()
    const before = read(rig)
    await press('Tab')
    const linked = read(rig)
    await type('他'); await settle()
    const typed = read(rig)
    store.getState().undo(); await settle()
    const once = read(rig)
    store.getState().undo(); await settle()
    return { before, linked, typed, once, twice: read(rig) }
  },
  /** 0.24.1 真实存盘的画布，一张张点开写过字的卡。只把几张图的卡名改成字里写到的，好让标签真的出。 */
  async oldProject() {
    const names = { 'src-cat': '橘猫', 'src-first-frame': '海边', 'src-paste': '天空', 'src-character': '男角色', 'src-plan-firstlast': '人物' }
    const nodes = oldCanvas.nodes.map((node) => ({ ...node, title: names[node.title] ?? node.title }))
    store.getState().restoreSnapshot(normalizeStoreSnapshot({ ...oldCanvas, nodes }))
    const all = () => JSON.stringify({ nodes: store.getState().nodes, edges: store.getState().edges })
    const cards = []
    for (const node of nodes.filter((candidate) => candidate.prompt)) {
      cardId = node.id
      const before = all()
      const rig = await openCard(); await pause()
      cards.push({ tag: tag(rig), written: node.prompt, prompt: film().prompt, shown: rig.editor.getText(), writes: rig.writes.length, untouched: all() === before })
    }
    const lines = (edges) => edges.map((edge) => [edge.id, edge.source, edge.target].join(' '))
    return { cards, lines: lines(store.getState().edges), savedLines: lines(oldCanvas.edges) }
  },
  /** 空卡片：这一镜写好的字灰着，按一下填上，写到的两张一起连。 */
  async blankCard() {
    const rig = await mount('', { shot: SHOT, focus: false })
    const idle = { ...read(rig), placeholder: Boolean(rig.editor.view.dom.querySelector('[data-placeholder="' + PLACEHOLDER + '"]')), asked: asked.length }
    rig.editor.commands.focus('end'); await settle()
    const focused = read(rig)
    // 图刚存进项目，小头像换了个文件画：还是那张图，这一下照样收下。
    store.setState((state) => ({ nodes: state.nodes.map((node) => node.kind === 'image' ? { ...node, result: { ...node.result, thumbnailUrl: PICTURE + '#stored' } } : node) }))
    await press('Tab')
    const filled = read(rig)
    await undo(rig); await settle()
    const undone = read(rig)
    await redo(rig)
    const redone = read(rig)
    await undo(rig); await settle()
    await press('Tab')
    return { idle, focused, filled, undone, redone, again: read(rig) }
  },
  async blankCardTyped() {
    const rig = await mount('', { shot: SHOT })
    const before = height(rig)
    await type('他'); await settle()
    const typed = { ...read(rig), jump: height(rig) - before }
    await press('Backspace'); await settle()
    const emptied = read(rig)
    await press('Escape'); await settle()
    const closed = { ...read(rig), placeholder: Boolean(rig.editor.view.dom.querySelector('[data-placeholder="' + PLACEHOLDER + '"]')) }
    await press('Tab')
    return { typed, emptied, closed, left: read(rig) }
  },
  async blankUnknownShot() {
    const rig = await mount('')
    await pause()
    return { idle: { ...read(rig), placeholder: Boolean(rig.editor.view.dom.querySelector('[data-placeholder="' + PLACEHOLDER + '"]')) } }
  },
  /** 组字的时候灰字藏起来，不打断输入法。 */
  async blankComposing() {
    const rig = await mount('', { shot: SHOT })
    await window.compose('lin'); await settle()
    const composing = read(rig)
    await window.commit('林'); await settle()
    return { composing, committed: read(rig) }
  },
  /** 接本镜的字：写到哪儿、接出什么。 */
  async nextClause() {
    const seen = {}
    for (const written of ['深夜的风。镜头从店', '全景，', '全景，深夜便利店的玻璃门。', '林夏推开玻璃门', '他透过玻璃门', '镜头', '深夜便利店的']) {
      const rig = await mount('', { shot: SHOT, cast: ['lin'] })
      await type(written); await pause()
      seen[written] = words(rig)
    }
    const rig = await mount('', { shot: SHOT })
    await type('镜头从店')
    const rushed = read(rig)
    await pause()
    const offered = read(rig)
    await press('Tab')
    const taken = read(rig)
    await undo(rig)
    return { seen, rushed, offered, taken, undone: read(rig), asked: asked.length }
  },
  /** 点一下 N 就写；写出来的灰着接在后面，按 Tab 才进提示词。 */
  async clickToWrite() {
    const rig = await mount('陈默推开', { shot: SHOT, focus: false }); await pause()
    const idle = asked.length
    await clickN()
    const running = { ...read(rig), asked: asked.length, prompt: asked[0]?.prompt }
    await asked[0].reply('玻璃门，看见林夏。')
    const written = read(rig)
    await press('Tab')
    const taken = read(rig)
    await undo(rig)
    return { idle, running, card: film().prompt, written, taken, undone: read(rig) }
  },
  /** 写的时候又打字：这一次不算，也不碍着他。 */
  async typeWhileWriting() {
    const rig = await mount('陈默', { shot: SHOT })
    await clickN()
    await type('走来'); await settle()
    const typed = { ...read(rig), notice: notice(), stopped: Boolean(asked.stopped) }
    await asked[0].reply('推门。')
    return { typed, late: { ...read(rig), notice: notice() } }
  },
  async stopWriting() {
    const stop = async (how) => {
      const rig = await mount('陈默', { shot: SHOT })
      await clickN(); await how()
      const stopped = Boolean(asked.stopped)
      await asked[0].reply('推门。')
      return { stopped, late: { ...read(rig), notice: notice() } }
    }
    return { clicked: await stop(clickN), escaped: await stop(() => press('Escape')) }
  },
  /** 没接受就接着打：灰字没了，没写进去。 */
  async ignoreWritten() {
    const rig = await mount('陈默', { shot: SHOT })
    await clickN(); await asked[0].reply('推门。')
    const written = read(rig)
    await type('走来'); await settle()
    return { written, typed: { ...read(rig), notice: notice() } }
  },
  /** 空框、又查不到是哪一镜：没有可接的，请他说一句。 */
  async writeFromNothing() {
    const rig = await mount('')
    await clickN()
    return { command: command(rig), hint: hint(rig), asked: asked.length, card: film().prompt }
  },
  /** 手打「/帮写 」、用输入法写要求、回车才跑。 */
  async command() {
    const rig = await mount('陈默推开玻璃门')
    await type(' /帮写'); await settle()
    const half = command(rig)
    await type(' '); await settle()
    const opened = { command: command(rig), hint: hint(rig), card: film().prompt }
    await window.compose('换成黄昏'); await settle()
    const composing = { command: command(rig), asked: asked.length }
    await window.commit('换成黄昏'); await pause()
    const wanted = { command: command(rig), hint: hint(rig), asked: asked.length, card: film().prompt, list: Boolean(document.querySelector('[role=listbox]')), tag: tag(rig) }
    await press('Enter')
    const running = { command: command(rig), asked: asked.length, prompt: asked[0]?.prompt, card: film().prompt }
    await asked[0].reply('黄昏里，陈默推开玻璃门')
    const result = { ...read(rig), diff: Array.from(rig.editor.view.dom.querySelectorAll('kbd')).map((key) => key.textContent) }
    await press('Tab')
    const taken = read(rig)
    await undo(rig)
    return { half, opened, composing, wanted, running, result, taken, undone: read(rig) }
  },
  async commandLeft() {
    const rig = await mount('陈默走来')
    await type(' /帮写 黄昏'); await settle()
    const opened = command(rig)
    await press('Escape')
    const escaped = { ...read(rig), command: command(rig), asked: asked.length }
    await type('/帮写 '); await press('Backspace')
    const backspaced = { ...read(rig), command: command(rig) }
    await type('read/write '); await settle()
    const path = command(rig)
    await type('/write '); await settle()
    return { opened, escaped, backspaced, path, english: command(rig) }
  },
  /** 列表里选「帮写」：往框里填「/帮写 」，不调模型。 */
  async commandFromList() {
    const rig = await mount('')
    await type('/'); await pause()
    const rows = Array.from(document.querySelectorAll('[role=option]')).map((row) => row.textContent)
    await press('Tab')
    return { rows, command: command(rig), hint: hint(rig), asked: asked.length, card: film().prompt, at: read(rig).at }
  },
  async typeAfterLinkInBox() {
    const rig = await mount('')
    await type('陈默'); await pause()
    await press('Tab')
    await type('他'); await settle()
    await undo(rig)
    const once = read(rig)
    await undo(rig)
    const twice = read(rig)
    await undo(rig)
    return { once, twice, thrice: read(rig) }
  },
}
window.run = async (name) => {
  try { await project.open('p1'); return { value: await scenarios[name]() } } catch (error) { return { error: String(error?.stack ?? error) } }
}
`
let browser: Browser
let page: Page
/** 页面里没人接住的错：React 整棵树会跟着没，断言却只说「读不到」。 */
const crashes: string[] = []
const run = async (name: string) => {
  const { value, error } = await page.evaluate((scenario) => (window as unknown as { run: (name: string) => Promise<{ value: unknown; error?: string }> }).run(scenario), name) as { value: Record<string, Snapshot> & { rows: string[] }; error?: string }
  if (error) throw new Error(error)
  expect(crashes, '页面自己崩了').toEqual([])
  return value
}
type Snapshot = { prompt: string; shown: string; chips: number; edges: { id: string; source: string; order?: number }[]; meta: Record<string, unknown>; undo: number; redo: number; tag: string; words: string; at: string }
/** 除了「还能退几步」和标签出没出来，两个时刻一模一样。 */
const truth = ({ undo: _undo, redo: _redo, tag: _tag, words: _words, ...rest }: Snapshot) => rest
const sources = (moment: Snapshot) => moment.edges.map((edge) => edge.source)
const chip = (id: string) => encodeMention(`nomi-local://asset/${id}.png`)

beforeAll(async () => {
  browser = await chromium.launch()
  page = await browser.newPage()
  page.on('pageerror', (error) => crashes.push(error.message))
  const cdp = await page.context().newCDPSession(page)
  await page.exposeFunction('pressKey', (key: string) => page.keyboard.press(key))
  await page.exposeFunction('typeText', (text: string) => page.keyboard.insertText(text))
  await page.exposeFunction('hoverOn', (selector: string) => page.locator(selector).first().hover())
  await page.exposeFunction('clickOn', (selector: string) => page.locator(selector).first().click())
  await page.exposeFunction('holdKey', async (key: string, times: number) => {
    for (let count = 0; count < times; count += 1) await page.keyboard.down(key)
    await page.keyboard.up(key)
  })
  await page.exposeFunction('compose', (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }))
  await page.exposeFunction('commit', (text: string) => cdp.send('Input.insertText', { text }))
  await page.exposeFunction('paste', (text: string) => page.evaluate((plain) => {
    const data = new DataTransfer()
    data.setData('text/plain', plain)
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text))
  // 键帽在不在、标签藏没藏都是样式管的：用真样式看。
  const css = await postcss([tailwindcss({ ...tailwindConfig, content: ['src/workbench/assets/*.{ts,tsx}', 'src/design/*.tsx'] })]).process('@tailwind base; @tailwind utilities;', { from: undefined })
  await openProductPage(page, { styles: [css.css], scripts: [await bundleProduct(HARNESS)] })
}, 120_000)
afterAll(async () => { await browser?.close() })

describe('写到名字按 Tab 就连上', () => {
  it('停手才出标签；按一下，线、头像、参考一起来；⌘Z 一次全退，标签还能再出；重做全回来', async () => {
    const { rushed, offered, linked, undone, redone, typed } = await run('typeName')
    expect(rushed.tag).toBe('')
    expect(offered).toMatchObject({ prompt: '雨里的陈默', tag: '连上tab', edges: [] })
    expect(linked).toMatchObject({ prompt: `雨里的陈默${chip('chen')}`, chips: 1, tag: '', at: '框里' })
    expect(sources(linked)).toEqual(['chen'])
    expect(truth(undone)).toEqual(truth(offered))
    expect(undone.tag).toBe('连上tab')
    expect(truth(redone)).toEqual(truth(linked))
    expect(typed.prompt).toBe(`雨里的陈默${chip('chen')}回头`)
  })
  it('不理它接着打字，它就没了，什么都没写进项目', async () => {
    const { offered, typed, later } = await run('ignoreTag')
    expect(offered.tag).toBe('连上tab')
    expect([typed.tag, later.tag]).toEqual(['', ''])
    expect(later).toMatchObject({ prompt: '陈默回头', edges: [], meta: offered.meta })
  })
  it('还有别的没连：「全部 2 张」，Shift+Tab 一下全连；一次全退、一次全回来', async () => {
    const { before, linked, undone, redone } = await run('linkAll')
    expect(before.tag).toBe('连上tab｜全部 2 张⇧ tab')
    expect(linked.prompt).toBe(`林夏${chip('lin')}看着陈默${chip('chen')}`)
    // 标签停在「陈默」后面，参考那一排照字里的先后：林夏在前。
    expect(sources(linked)).toEqual(['lin', 'chen'])
    expect(linked.undo).toBe(before.undo + 1)
    expect(truth(undone)).toEqual(truth(before))
    expect(truth(redone)).toEqual(truth(linked))
  })
  it('字早写好的卡：没点进去就有一颗，没有键帽，也没写进项目；点进去一下全连', async () => {
    const { opened, focused, linked } = await run('writtenBefore')
    expect(opened).toMatchObject({ tag: '连上 3 张', prompt: '陈默和林夏站在便利店门口', edges: [], undo: 0 })
    expect(focused.tag).toBe('连上 3 张tab')
    expect(linked.prompt).toBe(`陈默${chip('chen')}和林夏${chip('lin')}站在便利店${chip('shop')}门口`)
    expect(sources(linked)).toEqual(['chen', 'lin', 'shop'])
  })
  it('老项目（0.24.1 真实存盘）打开点进去：标签只是出来，字、线、每张卡一个字节不变', async () => {
    const { cards, lines, savedLines } = await run('oldProject') as unknown as { cards: { tag: string; written: string; prompt: string; shown: string; writes: number; untouched: boolean }[]; lines: string[]; savedLines: string[] }
    expect(cards.filter((card) => card.tag).length).toBeGreaterThan(3)
    for (const card of cards) expect(card, card.written).toMatchObject({ prompt: card.written, shown: card.written, writes: 0, untouched: true })
    expect(lines).toEqual(savedLines)
  })
  it('不点进框里，直接点那颗标签也行', async () => {
    const { clicked } = await run('clickTag')
    expect(sources(clicked)).toEqual(['chen', 'lin'])
  })
  it('贴进来一段：末尾一颗全管', async () => {
    const { pasted, linked } = await run('paste')
    expect(pasted.tag).toBe('连上 2 张tab')
    expect(sources(linked)).toEqual(['chen', 'lin'])
  })
  it('没建议时 Tab、Shift+Tab 照旧去别的控件，字不变', async () => {
    const { forward, back } = await run('nothingToOffer')
    expect(forward).toMatchObject({ at: 'write.n', prompt: '外面在下雨' })
    expect(back).toMatchObject({ at: 'before', prompt: '外面在下雨' })
  })
  it('手比标签快：第一下只叫出标签，第二下才连，焦点一直在框里', async () => {
    const { first, second } = await run('fasterThanTag')
    expect(first).toMatchObject({ tag: '连上tab', edges: [], at: '框里' })
    expect(second).toMatchObject({ chips: 1, at: '框里' })
  })
  it('按住 Tab 不放：只连一次，焦点不跳走', async () => {
    const { held } = await run('holdTab')
    expect(held).toMatchObject({ chips: 1, at: '框里' })
    expect(sources(held)).toEqual(['chen'])
  })
  it('Esc 收起，名字还在就不再出；再按 Tab 跳走', async () => {
    const { closed, left } = await run('escape')
    expect(closed).toMatchObject({ tag: '', at: '框里', edges: [] })
    expect(left).toMatchObject({ at: 'write.n', edges: [] })
  })
  it('组字时不出，Tab 归输入法；字上屏停手才出；再组字就藏起来，不打断输入法', async () => {
    const { composing, committed, again, after } = await run('composing')
    expect(composing.tag).toBe('')
    expect(committed).toMatchObject({ tag: '连上tab', prompt: '雨里的陈默' })
    expect(again).toMatchObject({ tag: '', taken: false, edges: [] })
    expect(after.prompt).toBe('雨里的陈默他')
  })
  it('收满了：说满了，没有键帽；按 Tab 不连，也不跳走', async () => {
    const { before, offered, pressed } = await run('full')
    expect(offered.tag).toMatch(/^已满 \d+ 张$/)
    expect(sources(pressed)).toEqual(sources(before))
    expect(pressed).toMatchObject({ at: '框里', prompt: '陈默' })
  })
  it('读屏念的是眼前这颗标签：按 Tab 连上、已连上、已满', async () => {
    expect(await run('spoken')).toEqual({ offered: '按 Tab 连上 林夏', linked: '已连上 林夏', full: '参考已满 30 张', tag: '已满 30 张' })
  })
  it('长名字写到一半：补全剩下的字，头像也连上，一次全退', async () => {
    const { offered, linked, undone } = await run('finishLongName')
    expect(offered.tag).toBe('利店tab')
    expect(linked.prompt).toBe(`走进深夜便利店${chip('shop')}`)
    expect(sources(linked)).toEqual(['shop'])
    expect(truth(undone)).toEqual(truth(offered))
  })
  it('写「图2」：换成第二张参考图的名字和头像，张数不变', async () => {
    const { offered, linked } = await run('numberedImage')
    expect(offered.tag).toBe('陈默tab')
    expect(linked.prompt).toBe(`镜头对着陈默${chip('chen')}`)
    expect(sources(linked)).toEqual(['lin', 'chen'])
  })
  it('有一张没真连上：线放回去，字也不动', async () => {
    const { before, pressed } = await run('halfLanded')
    expect(truth(pressed)).toEqual(truth(before))
  })
  it('打 @ 选一张：Tab 就是回车；线、参考、头像算一步，⌘Z 一次全退；列表开着不出标签', async () => {
    const { listed, linked, undone, redone } = await run('pickFromList')
    expect(listed).toMatchObject({ tag: '', edges: [] })
    expect(linked).toMatchObject({ prompt: `看着${chip('chen')}`, at: '框里' })
    expect(sources(linked)).toEqual(['chen'])
    expect(undone).toMatchObject({ prompt: '看着@陈默', edges: [] })
    expect(truth(redone)).toEqual(truth(linked))
  })
  it('点 + 选一张：头像接在写完的字后面，⌘Z 一次全退，那个替他打的 @ 不留', async () => {
    const { before, listed, linked, undone } = await run('plusThenPick')
    expect(listed).toBe(true)
    expect(linked.prompt).toBe(`看着${chip('chen')}`)
    expect(sources(linked)).toEqual(['chen'])
    expect(linked.undo).toBe(before.undo + 1)
    expect(truth(undone)).toEqual(truth(before))
  })
  it('点 + 又不选：框里不留 @，接着打的字留着；他自己打的 @ 不动', async () => {
    const { closed, typed, own } = await run('plusThenLeave')
    expect(closed).toMatchObject({ prompt: '看着', undo: 0, edges: [] })
    expect(typed.prompt).toBe('看着zz')
    expect(own.prompt).toBe('看着zz@')
  })
  it('要等一会儿才到手的那张（上传、从别的项目复制）：也是一步', async () => {
    const { before, linked, undone } = await run('pickLater')
    expect(linked.prompt).toBe(`看着${chip('chen')}`)
    expect(sources(linked)).toEqual(['chen'])
    expect(truth(undone)).toEqual(truth(before))
  })
  it('同名两张只连一张；点头像换成另一张，字、线、参考一起换，张数不变；⌘Z 换回来', async () => {
    const { linked, rows, previews, swapped, undone } = await run('sameName')
    expect(previews).toEqual([['整张'], [], []])
    expect(sources(linked)).toEqual(['chen'])
    expect(rows).toEqual(['✓陈默', '陈默 · 雨夜'])
    expect(swapped.prompt).toBe(`陈默${chip('rainy')}`)
    expect(sources(swapped)).toEqual(['rainy'])
    expect(truth(undone)).toEqual(truth(linked))
  })
})

describe('提示词框里的一步，带着画布上的参考', () => {
  it('线本来就在、只补头像：⌘Z 只退头像', async () => {
    const { before, linked, undone } = await run('chipOnly')
    expect(before.tag).toBe('连上tab')
    expect(linked).toMatchObject({ chips: 1, edges: before.edges })
    expect(truth(undone)).toEqual(truth(before))
    expect(undone.edges).toHaveLength(1)
  })
  it('删掉三枚里的第一枚：线断，名字还在也不再提；⌘Z 回来仍排第一；重做再断；名字删了重写才再提', async () => {
    const { before, deleted, undone, redone, rewritten } = await run('deleteChip')
    expect(sources(before)).toEqual(['chen', 'lin', 'shop'])
    expect(sources(deleted)).toEqual(['lin', 'shop'])
    expect(deleted).toMatchObject({ undo: before.undo + 1, tag: '' })
    expect(deleted.meta.autoReferenced).toEqual(['chen'])
    expect(truth(undone)).toEqual(truth(before))
    expect(undone.redo).toBe(1)
    expect(truth(redone)).toEqual(truth(deleted))
    expect(rewritten).toMatchObject({ tag: '连上tab', prompt: `陈默乙${chip('lin')}丙${chip('shop')}` })
  })
  it('同一张图字里有两枚头像：删一枚不断线', async () => {
    const { once } = await run('deleteOneOfTwo')
    expect(once.chips).toBe(1)
    expect(sources(once)).toEqual(['chen'])
  })
  it('剪下一段贴到后面：头像换了位置，线和参考还在，先后不变；一步一步都退得回去', async () => {
    const { before, cut, moved, undoneOnce, undone, redone, twice } = await run('movePassage') as unknown as Record<string, Snapshot & { media: string[] }>
    const url = (id: string) => `nomi-local://asset/${id}.png`
    expect(before!.media).toEqual(['chen', 'lin', 'up'].map(url))
    expect(cut!.media).toEqual([url('lin')])
    expect(moved!.prompt).toBe(`林夏${chip('lin')}陈默${chip('chen')}和${chip('up')}回头。`)
    expect(moved!.media).toEqual(before!.media)
    // 「他删过」的账清空了是一张空单子，和从没记过一样。
    const same = ({ meta, ...rest }: Snapshot) => ({ ...truth({ meta, ...rest }), meta: { ...meta, autoReferenced: meta.autoReferenced ?? [] } })
    expect({ edges: moved!.edges, meta: same(moved!).meta }).toEqual({ edges: before!.edges, meta: same(before!).meta })
    expect(same(undoneOnce!)).toEqual(same(cut!))
    expect(same(undone!)).toEqual(same(before!))
    expect(same(redone!)).toEqual(same(moved!))
    expect({ media: twice!.media, edges: twice!.edges }).toEqual({ media: before!.media, edges: before!.edges })
  })
  it('在框外删线、叉格子：框里 ⌘Z 头像和参考一起回来，先后不变；重做一起再没', async () => {
    const seen = await run('removeOutside') as unknown as Record<string, Record<string, Snapshot & { media: string[] }>>
    const url = (id: string) => `nomi-local://asset/${id}.png`
    for (const [name, gone, left] of [['line', 'chen', ['lin', 'up']], ['tile', 'chen', ['lin', 'up']], ['upload', 'up', ['chen', 'lin']]] as const) {
      const { before, removed, undone, redone, again } = seen[name]!
      expect(before!.media, name).toEqual(['chen', 'lin', 'up'].map(url))
      expect(removed!.media, name).toEqual(left.map(url))
      expect(removed!.prompt, name).toBe(before!.prompt.replace(chip(gone), ''))
      expect(removed!.undo, name).toBe(before!.undo + 1)
      expect(truth(undone!), name).toEqual(truth(before!))
      expect(truth(redone!), name).toEqual(truth(removed!))
      expect(truth(again!), name).toEqual(truth(before!))
    }
  })
  it('助手整段换字：线不动，框里退回这一笔线也不动', async () => {
    const { before, rewritten, undone } = await run('outsideRewrite')
    expect(rewritten.prompt).toBe('他回头看了一眼')
    expect(rewritten.edges).toEqual(before.edges)
    expect(undone.prompt).toBe(before.prompt)
    expect(undone.edges).toEqual(before.edges)
  })
  it('采纳改写把头像写没了：线不动', async () => {
    const { before, rewritten, undone } = await run('acceptedRewrite')
    expect(rewritten.prompt).toBe('他回头看了一眼')
    expect(rewritten.edges).toEqual(before.edges)
    expect(truth(undone)).toEqual(truth(before))
  })
  it('框里退回、重做，不把更早的助手改动说成「后来又被改过」', async () => {
    const { linked, after } = await run('unrelatedAgentChange')
    expect(sources(linked)).toEqual(['chen'])
    expect(after).toMatchObject({ conflictingEventTypes: [], conflictingObjectIds: [] })
  })
  it('连完接着打字：画布上第一次 ⌘Z 只退那个字，第二次才退整步', async () => {
    const { before, linked, typed, once, twice } = await run('typeAfterLink')
    expect(typed.prompt).toContain('他')
    expect({ prompt: once.prompt, edges: once.edges }).toEqual({ prompt: linked.prompt, edges: linked.edges })
    expect({ prompt: twice.prompt, edges: twice.edges }).toEqual({ prompt: before.prompt, edges: before.edges })
  })
  it('框里也一样：前后打的字不并进这一步', async () => {
    const { once, twice, thrice } = await run('typeAfterLinkInBox')
    expect(once).toMatchObject({ prompt: `陈默${chip('chen')}`, chips: 1 })
    expect(twice).toMatchObject({ prompt: '陈默', edges: [] })
    expect(thrice.prompt).toBe('')
  })
})

describe('写到一半按 Tab，接上这一镜写好的字', () => {
  const SHOT = '全景，深夜便利店的玻璃门。陈默推开玻璃门，他看见林夏。镜头从店内透过门框向前推近到门外干燥的地面。'
  const FILLED = `全景，深夜便利店${chip('shop')}的玻璃门。陈默${chip('chen')}推开玻璃门，他看见林夏${chip('lin')}。镜头从店内透过门框向前推近到门外干燥的地面。`
  type Box = Snapshot & { jump: number; placeholder: boolean; asked: number }
  it('空卡片：灰着这一镜的字，没写进项目；点进去按一下填上，写到的三张一起连；⌘Z 一次全退，再按又填上', async () => {
    const { idle, focused, filled, undone, redone, again } = await run('blankCard') as unknown as Record<string, Box>
    expect(idle).toMatchObject({ words: SHOT, prompt: '', edges: [], placeholder: false, asked: 0 })
    expect(focused.words).toBe(`${SHOT}tab`)
    expect(filled).toMatchObject({ prompt: FILLED, words: '', at: '框里' })
    expect(sources(filled!)).toEqual(['shop', 'chen', 'lin'])
    // 这一镜的字改由他自己写：和打一个字再删掉一样，这个记号留着。
    expect(truth(undone!)).toEqual({ ...truth(focused!), meta: { ...focused!.meta, overriddenFields: ['prompt'] } })
    expect(undone!.words).toBe(`${SHOT}tab`)
    expect(truth(redone!)).toEqual(truth(filled!))
    expect(truth(again!)).toEqual(truth(redone!))
  })
  it('空卡片直接打字：灰字让开、框不跳；删空了又回来；Esc 收起换回原来那句提示，Tab 照旧跳走', async () => {
    const { typed, emptied, closed, left } = await run('blankCardTyped') as unknown as Record<string, Box>
    expect(typed).toMatchObject({ words: '', prompt: '他', jump: 0 })
    expect(emptied!.words).toBe(`${SHOT}tab`)
    expect(closed).toMatchObject({ words: '', placeholder: true, at: '框里' })
    expect(left).toMatchObject({ at: 'write.n', prompt: '' })
  })
  it('查不到是哪一镜的空卡片：还是原来那句提示', async () => {
    const { idle } = await run('blankUnknownShot')
    expect(idle).toMatchObject({ words: '', placeholder: true })
  })
  it('空卡片里组字：灰字藏起来，字照样上屏', async () => {
    const { composing, committed } = await run('blankComposing')
    expect(composing!.words).toBe('')
    expect(committed!.prompt).toBe('林')
  })
  it('只有这一小句和本镜一字不差才接，接到下一个标点；对不上、太短、不止一处都不接', async () => {
    const { seen, rushed, offered, taken, undone, asked } = await run('nextClause') as unknown as Record<string, Snapshot> & { seen: Record<string, string>; asked: number }
    expect(seen).toEqual({
      '深夜的风。镜头从店': '内透过门框向前推近到门外干燥的地面。tab',
      '全景，': '深夜便利店的玻璃门。tab',
      '全景，深夜便利店的玻璃门。': '陈默推开玻璃门，tab',
      '林夏推开玻璃门': '', '他透过玻璃门': '', '镜头': '',
      '深夜便利店的': '玻璃门。tab',
    })
    expect(rushed!.words).toBe('')
    expect(taken).toMatchObject({ prompt: '镜头从店内透过门框向前推近到门外干燥的地面。', words: '', at: '框里' })
    expect(truth(undone!)).toEqual(truth(offered!))
    expect(asked).toBe(0)
  })
})

describe('帮写：点一下 N 就写，要求打在同一个框里', () => {
  it('不点不调模型；点一下，写出来的灰着接在后面，按 Tab 才进提示词，写到的图一起连', async () => {
    const { idle, running, card, written, taken, undone } = await run('clickToWrite') as unknown as { idle: number; card: string; running: Snapshot & { asked: number } } & Record<string, Snapshot>
    expect(idle).toBe(0)
    expect(running.asked).toBe(1)
    expect(running.prompt).toContain('镜头从店内透过门框')
    expect(card).toBe('陈默推开')
    expect(written).toMatchObject({ prompt: '陈默推开', words: '玻璃门，看见林夏。tab' })
    expect(taken).toMatchObject({ prompt: `陈默推开玻璃门，看见林夏${chip('lin')}。`, words: '' })
    expect(sources(taken!)).toEqual(['lin'])
    expect(undone).toMatchObject({ prompt: '陈默推开', edges: [] })
  })
  it('正在写时又打字：这一次停掉，晚到的字不写进来', async () => {
    const { typed, late } = await run('typeWhileWriting') as unknown as Record<string, Snapshot & { notice: string; stopped: boolean }>
    expect(typed).toMatchObject({ prompt: '陈默走来', stopped: true, notice: 'stale' })
    expect(late).toMatchObject({ prompt: '陈默走来', words: '' })
  })
  it('正在写时再点一下 N、或按 Esc：停，晚到的字不出来', async () => {
    const results = await run('stopWriting') as unknown as Record<'clicked' | 'escaped', { stopped: boolean; late: Snapshot & { notice: string } }>
    for (const how of ['clicked', 'escaped'] as const) {
      expect(results[how].stopped, how).toBe(true)
      expect(results[how].late, how).toMatchObject({ prompt: '陈默', words: '', notice: '' })
    }
  })
  it('写出来的不要：接着打字它就没了，什么都没写进去', async () => {
    const { written, typed } = await run('ignoreWritten') as unknown as Record<string, Snapshot & { notice: string }>
    expect(written!.words).toBe('推门。tab')
    expect(typed).toMatchObject({ prompt: '陈默走来', words: '', notice: '' })
  })
  const hint = i18n.t('generationCommon.optimizer.commandHint', { lng: 'zh-CN' })
  it('空框又查不到是哪一镜：点 N 是请他说一句，不调模型', async () => {
    expect(await run('writeFromNothing')).toEqual({ command: '/帮写 ', hint, asked: 0, card: '' })
  })
  it('「/帮写 换成黄昏」：整段蓝底，用输入法写，回车才跑；要求一个字都不进提示词；按 Tab 收下', async () => {
    const { half, opened, composing, wanted, running, result, taken, undone } = await run('command') as unknown as Record<string, Snapshot & Record<string, unknown>> & { half: string }
    expect(half).toBe('')
    expect(opened).toMatchObject({ command: '/帮写 ', hint, card: '陈默推开玻璃门 ' })
    expect(composing).toEqual({ command: '/帮写 换成黄昏', asked: 0 })
    expect(wanted).toMatchObject({ command: '/帮写 换成黄昏', hint: '', asked: 0, card: '陈默推开玻璃门 ', list: false, tag: '' })
    expect(running).toMatchObject({ command: '', asked: 1, card: '陈默推开玻璃门 ' })
    expect(running!.prompt).toContain('换成黄昏')
    expect(result).toMatchObject({ prompt: '陈默推开玻璃门 ', diff: ['tab'] })
    expect(taken!.prompt).toBe('黄昏里，陈默推开玻璃门 ')
    expect(undone!.prompt).toBe('陈默推开玻璃门 ')
  })
  it('Esc、删到头都收掉这一段，不留字、不调模型；网址和路径里的不算；英文叫法也认', async () => {
    const { opened, escaped, backspaced, path, english } = await run('commandLeft') as unknown as Record<string, Snapshot & Record<string, unknown>> & Record<string, string>
    expect(opened).toBe('/帮写 黄昏')
    expect(escaped).toMatchObject({ prompt: '陈默走来 ', command: '', asked: 0 })
    expect(backspaced).toMatchObject({ prompt: '陈默走来 ', command: '' })
    expect(path).toBe('')
    expect(english).toBe('/write ')
  })
  it('「/」列表里选「帮写」：往框里填「/帮写 」，等他说', async () => {
    const { rows, ...rest } = await run('commandFromList') as unknown as { rows: string[] }
    expect(rows[0]).toContain('帮写')
    expect(rest).toEqual({ command: '/帮写 ', hint, asked: 0, card: '', at: '框里' })
  })
})
