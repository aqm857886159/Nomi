import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

/**
 * 字里的头像和画布上的参考是一笔：提示词框里按 ⌘Z / 重做，字、线、跟着线变的设置、「连过没有」的账一起走。
 * 真画布 store + 真提示词框，在 chromium 里按真键。结果经 window 回到 Node 断言。
 */

const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { undoDepth, redoDepth } from '@tiptap/pm/history'
import PromptEditor from './src/workbench/assets/PromptEditor'
import { encodeMention } from './src/workbench/assets/promptMentions'
import { commitWithReferences } from './src/workbench/assets/promptReferenceHistory'
import { acceptRewrite, getRewriteDocumentId, openRewriteTransaction } from './src/workbench/creation/aiRewrite/rewriteSession'
import { promptTextBetween } from './src/workbench/assets/promptTranslateDoc'
import { currentReferenceMedia } from './src/workbench/generationCanvas/nodes/mentionCandidates'
import { nodePromptReferences } from './src/workbench/generationCanvas/nodes/nodePromptReferences'
import { findCanvasChange } from './src/workbench/generationCanvas/events/canvasPatchHistory'
import { emitCanvasGesture } from './src/workbench/generationCanvas/events/canvasEventEmitter'
import { withCanvasGestureContext } from './src/workbench/generationCanvas/events/canvasGestureContext'
import { makeChangeId } from './electron/shared/agentCapabilities/changeId'
import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const settle = () => sleep(60)
const urlOf = (id) => 'nomi-local://asset/' + id + '.png'
const store = useGenerationCanvasStore
const access = {
  updateNode: (...args) => store.getState().updateNode(...args),
  connectNodes: (...args) => store.getState().connectNodes(...args),
  latestNode: (id) => store.getState().nodes.find((node) => node.id === id),
}
const image = (id, title, y) => ({ id, kind: 'image', title, categoryId: 'shots', position: { x: 0, y }, status: 'success', result: { id: 'r-' + id, type: 'image', url: urlOf(id), createdAt: 1 } })
const card = (prompt) => ({
  id: 'film', kind: 'video', title: '镜头', categoryId: 'shots', position: { x: 400, y: 0 }, status: 'idle', prompt,
  meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' } },
})
const film = () => access.latestNode('film')

function Box({ rig }) {
  const nodes = store((state) => state.nodes)
  const edges = store((state) => state.edges)
  const node = nodes.find((candidate) => candidate.id === 'film')
  const media = React.useMemo(() => currentReferenceMedia(node, nodes, edges), [node, nodes, edges])
  const owner = React.useMemo(() => ({
    id: 'film', subscribe: store.subscribe, getSnapshot: () => film().prompt ?? '',
    write: (prompt) => { rig.writes.push(prompt); store.getState().updateNode('film', { prompt }) },
  }), [])
  return React.createElement(PromptEditor, {
    owner, placeholder: '', onReady: (editor) => { rig.editor = editor }, references: rig.host, mentionReferences: media,
    slashMenu: { host: 'canvas', items: [], onSelect() {} },
  })
}

async function mount(prompt, edges = []) {
  document.body.innerHTML = ''
  const element = document.createElement('div')
  document.body.appendChild(element)
  store.getState().restoreSnapshot({ nodes: [image('chen', '陈默', 0), image('lin', '林夏', 100), image('shop', '便利店', 200), card(prompt)], edges: [], groups: [], selectedNodeIds: [] })
  for (const id of edges) store.getState().connectNodes(id, 'film', 'reference')
  const rig = { editor: null, writes: [], host: nodePromptReferences('film', access) }
  flushSync(() => createRoot(element).render(React.createElement(Box, { rig })))
  await settle()
  rig.editor.commands.focus('end')
  await settle()
  return rig
}

/** 这一刻的全部真相：字、线（编号和先后都算）、跟着线变的设置、编辑器还能退 / 重做几步、能从画布退几步。 */
const read = (rig) => ({
  prompt: film().prompt,
  shown: rig.editor.getText({ blockSeparator: '\\n' }),
  chips: Array.from(rig.editor.view.dom.querySelectorAll('[data-asset-mention],[data-mention-url]')).length,
  edges: store.getState().edges.map((edge) => ({ ...edge })),
  meta: film().meta,
  undo: undoDepth(rig.editor.state),
  redo: redoDepth(rig.editor.state),
})

/** 和按 Tab 同一条路：先连线、记账，再在名字后面放头像。 */
function link(rig, ids) {
  commitWithReferences(rig.editor.view, rig.host, () => {
    for (const id of ids) store.getState().connectNodes(id, 'film', 'reference')
    store.getState().updateNode('film', { meta: { ...film().meta, autoReferenced: ids } })
  }, (tr) => {
    for (const id of ids) {
      const name = access.latestNode(id).title
      let at = -1
      tr.doc.descendants((node, pos) => { if (at < 0 && node.isText && node.text.includes(name)) at = pos + node.text.indexOf(name) + name.length })
      tr.insert(at, rig.editor.schema.nodes.assetMention.create({ url: urlOf(id) }))
    }
  })
}

const undo = async (rig) => { rig.editor.commands.undo(); await settle() }
const redo = async (rig) => { rig.editor.commands.redo(); await settle() }

const scenarios = {
  async linkTwo() {
    const rig = await mount('陈默和林夏站在便利店门口')
    const before = read(rig)
    link(rig, ['chen', 'lin'])
    await settle()
    const linked = read(rig)
    await undo(rig)
    const undone = read(rig)
    await redo(rig)
    return { before, linked, undone, redone: read(rig) }
  },
  async chipOnly() {
    const rig = await mount('陈默回头', ['chen'])
    const before = read(rig)
    link(rig, ['chen'])
    await settle()
    const linked = read(rig)
    await undo(rig)
    return { before, linked, undone: read(rig) }
  },
  async deleteChip() {
    const rig = await mount('甲' + encodeMention(urlOf('chen')) + '乙' + encodeMention(urlOf('lin')) + '丙' + encodeMention(urlOf('shop')), ['chen', 'lin', 'shop'])
    const before = read(rig)
    rig.editor.commands.setTextSelection(3)
    await window.pressKey('Backspace')
    await settle()
    const deleted = read(rig)
    await undo(rig)
    const undone = read(rig)
    await redo(rig)
    return { before, deleted, undone, redone: read(rig) }
  },
  async outsideRewrite() {
    const rig = await mount('陈默' + encodeMention(urlOf('chen')) + '回头', ['chen'])
    const before = read(rig)
    store.getState().updateNode('film', { prompt: '他回头看了一眼' })
    await settle()
    const rewritten = read(rig)
    await undo(rig)
    return { before, rewritten, undone: read(rig) }
  },
  async acceptedRewrite() {
    const rig = await mount('陈默' + encodeMention(urlOf('chen')) + '回头', ['chen'])
    const before = read(rig)
    const { view } = rig.editor
    const { state } = view
    const [from, to] = [1, state.doc.content.size - 1]
    view.dispatch(openRewriteTransaction(state, {
      id: 1, documentId: getRewriteDocumentId(state), from, to, original: promptTextBetween(state.doc, from, to), promptIntent: 'video',
      status: 'result', requirement: null, result: '他回头看了一眼', failure: null, failureRaw: null,
    }))
    if (!acceptRewrite(view)) throw new Error('这一笔没有采纳')
    await settle()
    const rewritten = read(rig)
    await undo(rig)
    return { before, rewritten, undone: read(rig) }
  },
  /** 助手先改过便利店那张卡；之后在陈默这儿连一张、退回来，那笔助手改动还能单独退。 */
  async unrelatedAgentChange() {
    const rig = await mount('陈默回头')
    store.getState().captureHistory()
    withCanvasGestureContext({ source: 'agent', txnId: 'txn_p1', proposalId: 'p1', suppressUndoBarriers: true }, () => {
      store.getState().updateNode('shop', { title: '深夜便利店' })
      emitCanvasGesture([{ type: 'agent.txn.committed', payload: { proposalId: 'p1', changeId: makeChangeId('canvas', 'p1'), objectIds: ['shop'] } }])
    })
    link(rig, ['chen'])
    await settle()
    await undo(rig)
    await redo(rig)
    return { after: findCanvasChange(makeChangeId('canvas', 'p1')) }
  },
  async typeAfterLink() {
    const rig = await mount('陈默回头')
    await window.typeText('看')
    await settle()
    const before = read(rig)
    link(rig, ['chen'])
    await settle()
    const linked = read(rig)
    await window.typeText('他')
    await settle()
    const typed = read(rig)
    store.getState().undo(); await settle()
    const once = read(rig)
    store.getState().undo(); await settle()
    return { before, linked, typed, once, twice: read(rig) }
  },
  async typeAfterLinkInBox() {
    const rig = await mount('陈默回头')
    await window.typeText('看')
    link(rig, ['chen'])
    await window.typeText('他')
    await settle()
    await undo(rig)
    const once = read(rig)
    await undo(rig)
    const twice = read(rig)
    await undo(rig)
    return { once, twice, thrice: read(rig) }
  },
}
window.run = async (name) => {
  try { return { value: await scenarios[name]() } } catch (error) { return { error: String(error?.stack ?? error) } }
}
`
let browser: Browser
let page: Page
const run = async (name: string) => {
  const { value, error } = await page.evaluate((scenario) => (window as unknown as { run: (name: string) => Promise<{ value: unknown; error?: string }> }).run(scenario), name) as { value: Record<string, Snapshot>; error?: string }
  if (error) throw new Error(error)
  return value
}
type Snapshot = { prompt: string; shown: string; chips: number; edges: { id: string; source: string; order?: number }[]; meta: Record<string, unknown>; undo: number; redo: number }
/** 除了「还能退几步」，两个时刻一模一样。 */
const truth = ({ undo: _undo, redo: _redo, ...rest }: Snapshot) => rest

beforeAll(async () => {
  browser = await chromium.launch()
  page = await browser.newPage()
  await page.exposeFunction('pressKey', (key: string) => page.keyboard.press(key))
  await page.exposeFunction('typeText', (text: string) => page.keyboard.insertText(text))
  await openProductPage(page, { scripts: [await bundleProduct(HARNESS)] })
}, 120_000)
afterAll(async () => { await browser?.close() })

describe('提示词框里的一步，带着画布上的参考', () => {
  it('连两张：⌘Z 一次字、线、跟着变的设置、账全退；重做一次全回来，线还是原来那两条', async () => {
    const { before, linked, undone, redone } = await run('linkTwo')
    expect(linked.edges.map((edge) => edge.source)).toEqual(['chen', 'lin'])
    expect(linked.meta.autoReferenced).toEqual(['chen', 'lin'])
    expect(linked.undo).toBe(before.undo + 1)
    expect(truth(undone)).toEqual(truth(before))
    expect([undone.undo, undone.redo]).toEqual([before.undo, 1])
    expect(truth(redone)).toEqual(truth(linked))
  })
  it('线本来就在、只补头像：⌘Z 只退头像', async () => {
    const { before, linked, undone } = await run('chipOnly')
    expect(linked.edges).toEqual(before.edges)
    expect(truth(undone)).toEqual(truth(before))
    expect(undone.edges).toHaveLength(1)
  })
  it('删掉三枚里的第一枚：线断；⌘Z 回来仍排第一；重做再断', async () => {
    const { before, deleted, undone, redone } = await run('deleteChip')
    expect(before.edges.map((edge) => edge.source)).toEqual(['chen', 'lin', 'shop'])
    expect(deleted.edges.map((edge) => edge.source)).toEqual(['lin', 'shop'])
    expect(deleted.undo).toBe(before.undo + 1)
    expect(truth(undone)).toEqual(truth(before))
    expect(undone.redo).toBe(1)
    expect(truth(redone)).toEqual(truth(deleted))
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
    const { after } = await run('unrelatedAgentChange')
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
    expect(once.edges).toHaveLength(1)
    expect(once.shown).not.toContain('他')
    expect(twice.edges).toHaveLength(0)
    expect(twice.prompt).toBe('陈默回头看')
    expect(thrice.prompt).toBe('陈默回头')
  })
})
