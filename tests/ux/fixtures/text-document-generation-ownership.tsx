// Original text editor, generation action and graph schema. Only the supplier is controlled.
import React from 'react'
import { createRoot } from 'react-dom/client'
import type { Editor } from '@tiptap/react'
import { NomiPreviewHost } from '../../../src/design/previewHost'
import TextDocumentNode from '../../../src/workbench/generationCanvas/nodes/render/TextDocumentNode'
import { useGenerationCanvasStore } from '../../../src/workbench/generationCanvas/store/generationCanvasStore'
import { generationCanvasSnapshotSchema } from '../../../src/workbench/generationCanvas/model/generationCanvasSchema'
import { createProjectSessionTestHarness } from '../../../src/workbench/project/projectSessionTestHarness'
import { generateText } from '../../../src/workbench/generationCanvas/runner/textActions'
import { docToPlainText } from '../../../src/workbench/generationCanvas/runner/textGenerationDocument'
import { captureApprovedGenerationInputs } from '../../../src/workbench/generationCanvas/runner/runProjectDelivery'
import { runGenerationNode } from '../../../src/workbench/generationCanvas/runner/generationRunController'
import '@mantine/core/styles.css'

const session = createProjectSessionTestHarness()
const target = await session.open('rewrite-review')
const store = useGenerationCanvasStore.getState()
store.restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
const text = store.addNode({ kind: 'text', prompt: 'rewrite selected phrase' })
const image = store.addNode({ kind: 'image', prompt: 'illustrate text' })
store.writeNodeBody(text.id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep OLD tail' }] }] })
store.updateNode(text.id, { meta: { modelVendor: 'v', modelKey: 'm', textGenMode: 'rewrite' } })
store.connectNodes(text.id, image.id, 'reference')
let mount = 0
let savedGraph = ''
let check: ReturnType<typeof captureApprovedGenerationInputs>
const bodiesSeen: string[] = []
// Observe the same persisted-change boundary as project saving; JSON/schema round trip is controlled storage.
useGenerationCanvasStore.subscribe((state, previous) => {
  const node = state.nodes.find(candidate => candidate.id === text.id)
  const seen = `${docToPlainText(node?.contentJson)}${node?.result ? ' + result' : ''}`
  if (bodiesSeen.at(-1) !== seen) bodiesSeen.push(seen)
  if (state.persistRevision === previous.persistRevision) return
  savedGraph = JSON.stringify(generationCanvasSnapshotSchema.parse(state))
})

function snapshot() {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find(candidate => candidate.id === text.id)!
  return {
    bodiesSeen: [...bodiesSeen],
    text: docToPlainText(node.contentJson), selection: node.meta?.textGenSelection, result: node.result,
    appliedRun: node.runs?.find(run => run.resultId === node.result?.id),
  }
}

Object.assign(window, { textOwnership: {
  snapshot,
  /**
   * Select a phrase through the editor's own selection command, the same path the product uses to place a
   * selection. Native keyboard selection is not used here: right after focus ProseMirror writes its remembered
   * selection back to the screen from a setTimeout(…, 20), and it only reads native caret moves on the
   * asynchronous selectionchange event, so under load that timer lands between a key press and its read and
   * erases the keys (2026-10-24 trace: three Shift+ArrowRight moves undone, selection "" / "eep" instead of "OLD").
   */
  select(phrase: string) {
    const editor = (document.querySelector('.ProseMirror') as (HTMLElement & { editor?: Editor }) | null)?.editor
    if (!editor) throw new Error('text editor is not mounted')
    const ranges: Array<{ from: number; to: number }> = []
    editor.state.doc.descendants((child, pos) => {
      const index = child.isText ? (child.text ?? '').indexOf(phrase) : -1
      if (index >= 0) ranges.push({ from: pos + index, to: pos + index + phrase.length })
    })
    if (ranges.length !== 1) throw new Error(`expected exactly one "${phrase}" in the text node, found ${ranges.length}`)
    editor.commands.setTextSelection(ranges[0])
    return { screen: window.getSelection()?.toString() ?? '', stored: snapshot().selection }
  },
  async generate() {
    check = captureApprovedGenerationInputs([text.id, image.id])
    await runGenerationNode(text.id, {
      target,
      assertApprovedInputs: check,
      executor: (node, context) => generateText(node, {
        ...context,
        runTextStream: async (_vendor, _request, _project, { onDelta }) => {
          onDelta?.('NEW')
          return { id: 'rewrite-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'NEW' } }] } }
        },
      }),
    })
  },
  reopen() {
    const saved = generationCanvasSnapshotSchema.parse(JSON.parse(savedGraph))
    useGenerationCanvasStore.getState().restoreSnapshot(saved)
    mount += 1
    root.render(<App key={mount} />)
  },
  validate() {
    try { check(useGenerationCanvasStore.getState(), image.id); return { accepted: true } }
    catch (error) { return { accepted: false, error: String(error) } }
  },
} })

function App() {
  const node = useGenerationCanvasStore(state => state.nodes.find(candidate => candidate.id === text.id)!)
  return <NomiPreviewHost><div style={{ width: 600, height: 400 }}><TextDocumentNode node={node} /></div></NomiPreviewHost>
}
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
