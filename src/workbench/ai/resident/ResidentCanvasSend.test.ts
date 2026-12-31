import { focusCanvasVersion } from '../../generationCanvas/agent/canvasVersionFocus'
import React from 'react'
import { formatAgentContextSnapshot } from '../../../../electron/shared/agentContextSnapshot'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaneComposerContext } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { encodeMention } from '../../assets/promptMentions'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import type { AgentPanelV4Data } from '../v4/useAgentPanelV4Data'
import { useAgentPanelV4Actions } from '../v4/useAgentPanelV4Actions'
import { useResidentComposerContext } from './ResidentComposerContext'

const lane = vi.hoisted(() => {
  const owner = { subscriptionId: 'work', binding: { projectId: 'project', immutableProjectUuid: 'uuid' } }
  const address = { workspaceId: 'work', laneName: 'main', sessionId: 'chat' }
  return {
    say: vi.fn(), context: () => owner, conversation: () => address, prepareInput: async () => address,
    workspace: () => owner, subscribe: () => () => undefined, projection: () => ({ lane: 'main', parts: [] }),
  }
})
vi.mock('../lane/laneClient', () => ({ laneClient: lane }))
vi.mock('../../generationCanvas/agent/canvasSystemPrompt', () => ({ buildStaticAgentSystemPrompt: () => 'canvas' }))
vi.mock('../../generationCanvas/agent/proposalUndo', () => ({ getCommittedProposal: () => null }))
vi.mock('../../generationCanvas/store/generationCanvasStore', async () => {
  const { create } = await import('zustand')
  return { useGenerationCanvasStore: create(() => ({ projectId: 'project', edges: [], persistRevision: 8 })) }
})
vi.mock('../../workbenchStore', async () => {
  const { create } = await import('zustand')
  return { useWorkbenchStore: create(() => ({
    activeDocumentId: 'doc', persistRevision: 1, selectedTimelineClipIds: [], projectAgentRecoveredDrafts: [],
    workbenchDocuments: [{ id: 'doc', title: 'Script', updatedAt: 1, contentJson: { type: 'doc', content: [] } }],
    projectAgentApprovalPolicy: { mode: 'request' }, creationActiveSkill: null, selectedLibraryPrompt: null,
    projectAgentReferences: [], projectAgentDraftIntent: null, projectAgentDraftDisplayText: null,
  })) }
})

const fixture = (id: string): GenerationCanvasNode => {
  const history = [3, 2].map(versionNo => ({
    id: `${id}-v${versionNo}`, versionNo, type: 'image' as const, createdAt: versionNo,
    url: `nomi-local://asset/project/${id}-${versionNo}.png`, thumbnailUrl: `nomi-local://asset/project/${id}-${versionNo}-small.png`,
  }))
  return { id, title: 'Shot 03', kind: 'image', position: { x: 1, y: 1 }, result: history[0], history }
}

const canvas = useGenerationCanvasStore
let renderer: ReturnType<typeof createReactTestRenderer>
let actions: ReturnType<typeof useAgentPanelV4Actions>
let chips: ReturnType<typeof useResidentComposerContext>
const data = { context: { full: false }, running: false, snapshot: { workspaceId: 'work', lanes: [lane.conversation()], active: { lane: 'main' } } } as unknown as AgentPanelV4Data
function Panel() {
  actions = useAgentPanelV4Actions('generation', data, () => undefined)
  chips = useResidentComposerContext('generation', [], key => key, () => undefined, actions.canvasDraft)
  return null
}
function draw() {
  renderer.render(React.createElement(Panel))
  renderer.flushPassiveEffects()
  return chips.filter(chip => chip.kind === 'node')
}
const sent = (index = 0) => lane.say.mock.calls[index][2] as LaneComposerContext
const subjects = (index = 0) => sent(index).contextSnapshot?.handles.filter(handle => handle.kind === 'canvasNode' && handle.intentRole === 'subject')
const send = () => actions.send(useWorkbenchStore.getState().projectAgentDraft)

beforeEach(() => {
  renderer = createReactTestRenderer()
  lane.say.mockReset().mockResolvedValue({ ok: true })
  useWorkbenchStore.setState({ projectAgentDraft: 'Brighten this', projectAgentDraftRevision: 0, projectAgentAdmissionId: null, projectAgentAttachments: [] })
  canvas.setState({ nodes: [fixture('first'), fixture('second')], selectedNodeIds: ['second'], projectId: 'project' })
})
afterEach(() => {
  renderer.close()
  canvas.setState({ selectedNodeIds: [] })
})

describe('the visible canvas subject reaches the lane', () => {
  it('freezes the second same-named card and its main version before asynchronous admission', async () => {
    const visible = draw()
    const sending = send()
    canvas.setState({ nodes: [fixture('first')], selectedNodeIds: ['first'] })
    expect(await sending).toBe(true)
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: ['second'] })
    expect(subjects()).toEqual([expect.objectContaining({
      targetId: 'second', revision: '8', canvasResult: { resultId: 'second-v3', versionNo: 3 },
    })])
    expect(visible).toMatchObject([{ id: 'canvas-node:second', label: 'Shot 03', versionNo: 3 }])
    expect(sent().approvalPolicy).toEqual({ mode: 'request' })
  })

  it('omits only the removed subject, keeps a manual @ source and resets after admission', async () => {
    const source = canvas.getState().nodes[1].result!
    const url = 'nomi-local://asset/project/assets/reference.png'
    const ids = ['missing', 'second', 'first', 'second']
    canvas.setState({ selectedNodeIds: ids })
    useWorkbenchStore.setState({
      projectAgentDraft: `Compare ${encodeMention(url)}`,
      projectAgentAttachments: [{
        id: 'view', assetId: 'asset', contentHash: 'a'.repeat(64), version: 1, fileName: 'ref.png',
        sizeBytes: 20, contentType: 'image/png', kind: 'image', status: 'ready', url,
        referenceNode: { nodeId: 'second', resultId: source.id, originalUrl: source.url! },
      }],
    })
    const visible = draw()
    expect(visible.map(chip => chip.id)).toEqual(['canvas-node:second', 'canvas-node:first'])
    visible[0].onRemove()
    expect(await send()).toBe(true)
    expect(canvas.getState().selectedNodeIds).toEqual(ids)
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: ['first'] })
    expect(subjects()?.map(handle => handle.targetId)).toEqual(['first'])
    expect(sent().contextSnapshot?.handles).toContainEqual(expect.objectContaining({ targetId: 'second', intentRole: 'source' }))
    expect(sent().attachments).toHaveLength(1)
    expect(draw().map(chip => chip.id)).toEqual(['canvas-node:second', 'canvas-node:first'])
  })

  it('can use the same card as both a named source and a versioned subject', async () => {
    const source = canvas.getState().nodes[1].result!
    const url = 'nomi-local://asset/project/assets/reference.png'
    useWorkbenchStore.setState({
      projectAgentDraft: `Use ${encodeMention(url)} on this one`,
      projectAgentAttachments: [{
        id: 'view', assetId: 'asset', contentHash: 'a'.repeat(64), version: 1, fileName: 'ref.png',
        sizeBytes: 20, contentType: 'image/png', kind: 'image', status: 'ready', url,
        referenceNode: { nodeId: 'second', resultId: source.id, originalUrl: source.url! },
      }],
    })
    draw()
    expect(await send()).toBe(true)
    expect(sent().contextSnapshot?.handles.filter(item => item.kind === 'canvasNode')).toMatchObject([
      { targetId: 'second', intentRole: 'subject', canvasResult: { resultId: 'second-v3', versionNo: 3 } },
      { targetId: 'second', intentRole: 'source' },
    ])
  })

  it('does not forward selections left by the previous project or an old remove handler', async () => {
    const [old] = draw()
    canvas.setState({ projectId: 'detached', selectedNodeIds: ['first'] })
    expect(draw()).toEqual([])
    expect(await send()).toBe(true)
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: [] })
    canvas.setState({ projectId: 'project', selectedNodeIds: ['second'] })
    old.onRemove()
    expect(draw()).toMatchObject([{ id: 'canvas-node:second' }])
  })

  it('allows an ordinary question with no hidden selection, including a stale chip after a blank click', async () => {
    const [old] = draw()
    old.onRemove()
    expect(await send()).toBe(true)
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: [] })
    expect(subjects()).toEqual([])
    expect(canvas.getState().selectedNodeIds).toEqual(['second'])
    canvas.setState({ selectedNodeIds: [] })
    old.onRemove()
    useWorkbenchStore.setState({ projectAgentDraft: 'Question' })
    expect(draw()).toEqual([])
    expect(await send()).toBe(true)
    expect(sent(1).target).toEqual({ kind: 'canvas', nodeIds: [] })
    expect(subjects(1)).toEqual([])
  })

  it('previews version 2 without changing primary 3 and does not follow a new selection after send', async () => {
    const node = canvas.getState().nodes[1]
    focusCanvasVersion(node, { identity: 'second-v2', versionNo: 2 })
    expect(draw()).toMatchObject([{ versionNo: 2, cover: node.history![1].thumbnailUrl }])
    expect(canvas.getState().nodes[1].result?.id).toBe('second-v3')
    const sending = send()
    canvas.setState({ selectedNodeIds: ['first'] })
    expect(await sending).toBe(true)
    expect(subjects()).toMatchObject([{ targetId: 'second', canvasResult: { resultId: 'second-v2', versionNo: 2 } }])
    canvas.setState({ selectedNodeIds: ['second'] })
    expect(draw()).toMatchObject([{ versionNo: 3 }])
  })

  it('does not switch to the primary after a chosen version disappears before send', async () => {
    const [first, second] = canvas.getState().nodes
    focusCanvasVersion(second, { identity: 'second-v2', versionNo: 2 })
    canvas.setState({ nodes: [first, { ...second, history: [second.result!] }] })
    const [missing] = draw()
    expect(missing).toMatchObject({ label: 'Shot 03', versionNo: 2, deleted: true })
    expect(missing.cover).toBeUndefined()
    expect(await send()).toBe(false)
    expect(lane.say).not.toHaveBeenCalled()
    missing.onRemove()
    expect(await send()).toBe(true)
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: [] })
  })

  it('admits a large selection without removing chips and tells the model how to read the rest', async () => {
    const nodes = Array.from({ length: 15 }, (_, n) => fixture(`gen-v2-image-2345678901234567-${n}`))
    const ids = nodes.map(node => node.id)
    canvas.setState({ nodes, selectedNodeIds: ids })
    expect(draw()).toHaveLength(15)
    expect(await send()).toBe(true)
    expect(formatAgentContextSnapshot(sent().contextSnapshot)).toContain('15 selected; first 12 shown. Use look_at_canvas')
    expect(sent().target).toEqual({ kind: 'canvas', nodeIds: ids.slice(0, 12) })
    expect(subjects()?.map(handle => handle.targetId)).toEqual(ids.slice(0, 12))
    expect(canvas.getState().selectedNodeIds).toEqual(ids)
  })
})
