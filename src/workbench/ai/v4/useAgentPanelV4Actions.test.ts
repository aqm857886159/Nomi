import React from 'react'
import { createReactTestRenderer } from './testReactRenderer'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { projectActionFailure, useAgentPanelV4Actions, type AgentPanelV4Actions } from './useAgentPanelV4Actions'
import { LANE_COMPOSER_CONTEXT_LIMITS } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import { buildStoryboardReference } from '../resident/residentReferences'
import { LaneCommandFailure } from '../lane/laneCommandFailure'
import type { AgentPanelV4Data } from './useAgentPanelV4Data'
import type { ProjectAgentCommittedProposalRecord } from '../../../../electron/shared/projectAgentProposalReceipt'
import type { LanePart } from '../../../../electron/shared/agentLane/laneContracts'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../../../../electron/shared/agentLane/laneReceiptAuthority'
import type { RecoveredAgentDraft } from '../projectAgentDraftRecovery'
import { draftsOfConversation, takeRecoveredAgentDraft } from '../projectAgentDraftRecovery'
import type { LaneDraftIntent } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import type { ComposerAttachment } from '../composer/composerAttachmentTypes'
import { encodeMention } from '../../assets/promptMentions'
import i18n from '../../../i18n'

const fixture = vi.hoisted(() => {
  const state = {
    projectAgentDraft: '', projectAgentDraftRevision: 0, projectAgentAdmissionId: null as string | null, projectAgentReferences: [] as import('../../workbenchStore').ProjectAgentReference[], projectAgentDraftIntent: null as LaneDraftIntent | null, projectAgentDraftDisplayText: null, projectAgentRecoveredDrafts: [] as RecoveredAgentDraft[], projectAgentAttachments: [] as ComposerAttachment[],
    activeDocumentId: 'doc-1', persistRevision: 1,
    storyboardDesignsByDocumentId: {} as Record<string, Array<{ id: string; title: string }>>,
    activeStoryboardId: null as string | null,
    workbenchDocuments: [{ id: 'doc-1', title: 'Current document', updatedAt: 42,
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一句。' }] }] } }],
    creationActiveSkill: null as { key: string; contentHash?: string } | null, selectedLibraryPrompt: null as { id: string; prompt?: string } | null,
    projectAgentApprovalPolicy: { mode: 'request' },
    setProjectAgentDraft(text: string) { state.projectAgentDraft = text; state.projectAgentDraftRevision++ },
    // 真店里这个 setter 一次清掉同一个引用槽的两半（`workbenchStore.setCreationActiveSkill`）。
    setCreationActiveSkill(skill: { key: string; contentHash?: string } | null) {
      state.creationActiveSkill = skill
      state.selectedLibraryPrompt = null
      state.projectAgentDraftRevision++
    },
    setProjectAgentAttachments(update: (current: ComposerAttachment[]) => ComposerAttachment[]) {
      state.projectAgentAttachments = update(state.projectAgentAttachments)
      state.projectAgentDraftRevision++
    },
    setProjectAgentApprovalPolicy: vi.fn(),
  }
  return { state, owner: { subscriptionId: 'workspace-a', binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a' } } as { subscriptionId: string; binding?: { projectId?: string; immutableProjectUuid: string } } | null, say: vi.fn(), models: vi.fn(),
    prepareInput: vi.fn(), setPolicy: vi.fn(),
    cancelQueued: vi.fn(), abort: vi.fn(), createLane: vi.fn(), selectLane: vi.fn(), confirm: vi.fn(), targetSession: 'session-other', operationId: 'op-1',
    full: false, running: false, compact: vi.fn(), editSummary: vi.fn(),
    record: null as ProjectAgentCommittedProposalRecord | null, undo: vi.fn(), projection: { lane: 'main', parts: [] as LanePart[] } }
})
vi.mock('../../generationCanvas/agent/availableModels', async importOriginal => ({
  ...await importOriginal<typeof import('../../generationCanvas/agent/availableModels')>(), listAvailableModelsForAgent: fixture.models,
}))
vi.mock('react-i18next', async importOriginal => ({
  ...await importOriginal<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string, detail?: { excess?: number }) => key === 'runtime.attachments.sendLimit' ? [key, detail?.excess].join(' ') : key }),
}))
function actionLanes() {
  return [{ laneName: fixture.projection.lane, sessionId: 'session-main' }, { laneName: 'other', sessionId: fixture.targetSession }]
}
function actionProjection() {
  return { ...fixture.projection, running: fixture.running, operationId: fixture.running ? fixture.operationId : undefined }
}
vi.mock('../../../design/confirmDialogStore', () => ({ confirmDialog: fixture.confirm }))
vi.mock('../lane/laneClient', () => ({ laneClient: { context: () => fixture.owner, say: fixture.say,
  setPolicy: fixture.setPolicy,
  prepareInput: () => fixture.prepareInput(),
  conversation: () => fixture.owner ? { workspaceId: (fixture.owner as { subscriptionId: string }).subscriptionId, laneName: fixture.projection.lane, sessionId: 'session-main' } : null,
  lanes: actionLanes, createLane: fixture.createLane, selectLane: fixture.selectLane,
  workspace: () => ({ workspaceId: fixture.owner?.subscriptionId, active: actionProjection(), lanes: actionLanes() }),
  projection: actionProjection, cancelQueued: fixture.cancelQueued, abort: fixture.abort,
  compact: fixture.compact, editSummary: fixture.editSummary } }))
vi.mock('../../workbenchStore', () => ({ useWorkbenchStore: Object.assign(
  (selector: (state: typeof fixture.state) => unknown) => selector(fixture.state), { getState: () => fixture.state, setState: (patch: Partial<typeof fixture.state> | ((state: typeof fixture.state) => Partial<typeof fixture.state>)) => Object.assign(fixture.state, typeof patch === 'function' ? patch(fixture.state) : patch) },
) }))
vi.mock('../../generationCanvas/store/generationCanvasStore', () => ({ useGenerationCanvasStore: {
  getState: () => ({ persistRevision: 1, nodes: [], selectedNodeIds: [] }),
} }))
vi.mock('../../generationCanvas/agent/proposalUndo', () => ({ getCommittedProposal: () => fixture.record, runProposalUndo: fixture.undo }))
vi.mock('../../generationCanvas/agent/canvasSystemPrompt', () => ({ buildStaticAgentSystemPrompt: () => 'generation domain prompt' }))

const onFull = vi.fn()
function mountActions(
  surface: 'creation' | 'generation' | 'storyboard' = 'generation',
  renderer?: ReturnType<typeof createReactTestRenderer>,
  latest?: { current?: AgentPanelV4Actions; refresh?: () => void },
  active: Partial<AgentPanelV4Data['snapshot']['active']> = {},
  more: Partial<AgentPanelV4Data> = {},
) {
  let actions!: AgentPanelV4Actions
  function Consumer() {
    actions = useAgentPanelV4Actions(surface, {
      context: { full: fixture.full },
      running: fixture.running,
      snapshot: { workspaceId: 'workspace-a', lanes: actionLanes(), active: { lane: fixture.projection.lane, queues: [{ entryId: 'queued-1' }], ...active } },
      ...more,
    } as unknown as AgentPanelV4Data, onFull)
    if (latest) latest.current = actions
    return null
  }
  if (renderer) {
    const refresh = () => {
      renderer.render(React.createElement(Consumer))
      renderer.flushPassiveEffects()
    }
    if (latest) latest.refresh = refresh
    refresh()
  } else renderToStaticMarkup(React.createElement(Consumer))
  return actions
}
function deferred() {
  let resolve!: (result: { ok: true }) => void
  const promise = new Promise<{ ok: true }>(done => { resolve = done })
  return { promise, resolve }
}
function currentAddress() {
  if (!fixture.owner) throw Object.assign(new Error('agent_lane_closed'), { laneCode: 'agent_lane_closed' })
  return { workspaceId: (fixture.owner as { subscriptionId: string }).subscriptionId, laneName: fixture.projection.lane, sessionId: 'session-main' }
}
beforeEach(() => {
  fixture.owner = { subscriptionId: 'workspace-a', binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a' } }
  fixture.state.projectAgentDraft = 'keep this draft'
  fixture.state.projectAgentAdmissionId = null
  fixture.state.projectAgentDraftRevision = 0
  fixture.state.projectAgentAttachments = []
  fixture.state.projectAgentReferences = []
  fixture.state.storyboardDesignsByDocumentId = {}
  fixture.state.activeStoryboardId = null
  fixture.state.projectAgentRecoveredDrafts = []
  fixture.state.projectAgentDraftIntent = null
  fixture.state.projectAgentDraftDisplayText = null
  fixture.state.creationActiveSkill = null
  fixture.state.selectedLibraryPrompt = null
  fixture.state.projectAgentApprovalPolicy = { mode: 'request' }
  fixture.state.setProjectAgentApprovalPolicy.mockReset().mockImplementation(policy => { fixture.state.projectAgentApprovalPolicy = policy })
  fixture.setPolicy.mockReset()
  fixture.say.mockReset()
  fixture.models.mockReset().mockResolvedValue([])
  fixture.prepareInput.mockReset().mockImplementation(async () => currentAddress())
  fixture.cancelQueued.mockReset()
  fixture.abort.mockReset()
  fixture.confirm.mockReset()
  fixture.targetSession = 'session-other'
  fixture.operationId = 'op-1'
  fixture.selectLane.mockReset().mockResolvedValue({ ok: true })
  fixture.createLane.mockReset().mockImplementation(async (lane: string) => { fixture.projection = { ...fixture.projection, lane }; return { ok: true } })
  fixture.full = false
  fixture.running = false
  onFull.mockReset()
  fixture.record = null
  fixture.projection = { lane: 'main', parts: [] }
  fixture.undo.mockReset().mockResolvedValue(undefined)
})

describe('切换花费权限', () => {
  it('直接生成已写盘但回执晚到，随即撤回失败仍显示直接生成和失败原因', async () => {
    const renderer = createReactTestRenderer()
    const latest: { current?: AgentPanelV4Actions; refresh?: () => void } = {}
    const receipt = deferred()
    fixture.running = true
    fixture.setPolicy.mockReturnValueOnce(receipt.promise)
      .mockResolvedValueOnce({ ok: false, code: 'agent_lane_execute_failed', diagnostic: 'disk full' })
    const actions = mountActions('generation', renderer, latest)
    actions.setPermission('direct', '480p')
    await vi.waitFor(() => expect(fixture.setPolicy).toHaveBeenCalledOnce())
    actions.setPermission('request')
    receipt.resolve({ ok: true })
    await vi.waitFor(() => expect(latest.current?.failure).toBeTruthy())
    latest.refresh!()
    expect(fixture.setPolicy.mock.calls).toEqual([[{ mode: 'direct' }, '480p'], [{ mode: 'request' }, undefined]])
    expect(latest.current?.permission).toBe('direct')
    expect(latest.current?.error).not.toBe('')
    renderer.close()
  })

  it('撤回排队期间保留草稿，面板卸载不丢失同一项目的撤回', async () => {
    const renderer = createReactTestRenderer()
    const receipt = deferred()
    fixture.setPolicy.mockReturnValueOnce(receipt.promise).mockResolvedValueOnce({ ok: true })
    fixture.say.mockResolvedValue({ ok: true })
    const actions = mountActions('generation', renderer)
    actions.setPermission('direct', '720p')
    await vi.waitFor(() => expect(fixture.setPolicy).toHaveBeenCalledOnce())
    actions.setPermission('request')
    const sent = await actions.send('keep this draft')
    renderer.close()
    receipt.resolve({ ok: true })
    await vi.waitFor(() => expect(fixture.setPolicy).toHaveBeenCalledTimes(2))
    expect(sent).toBe(false)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    await vi.waitFor(() => expect(fixture.state.setProjectAgentApprovalPolicy.mock.calls)
      .toEqual([[{ mode: 'direct' }], [{ mode: 'request' }]]))
  })

  it('新项目已读到直接生成时仍落实上个面板的撤回，不重放旧授权或旧回执', async () => {
    const renderer = createReactTestRenderer()
    const receipt = deferred()
    fixture.setPolicy.mockReturnValueOnce(receipt.promise).mockResolvedValue({ ok: true })
    const actions = mountActions('generation', renderer)
    actions.setPermission('direct', '480p')
    await vi.waitFor(() => expect(fixture.setPolicy).toHaveBeenCalledOnce())
    actions.setPermission('request')
    actions.setPermission('direct', '720p')
    renderer.close()
    fixture.owner = { subscriptionId: 'workspace-b', binding: { projectId: 'project-b', immutableProjectUuid: 'uuid-b' } }
    fixture.state.projectAgentApprovalPolicy = { mode: 'direct' }
    receipt.resolve({ ok: true })
    await vi.waitFor(() => expect(fixture.state.setProjectAgentApprovalPolicy).toHaveBeenCalledWith({ mode: 'request' }))
    expect(fixture.setPolicy.mock.calls).toEqual([[{ mode: 'direct' }, '480p'], [{ mode: 'request' }, undefined]])
    expect(fixture.state.setProjectAgentApprovalPolicy).toHaveBeenCalledOnce()
  })
})

describe('composer sends commit local cleanup only after current admission', () => {
  it('preserves a new skill selection made while the captured send awaits admission', async () => {
    let release!: (address: ReturnType<typeof currentAddress>) => void
    fixture.prepareInput.mockReturnValue(new Promise(resolve => { release = resolve }))
    fixture.state.creationActiveSkill = { key: 'original' }
    fixture.say.mockResolvedValue({ ok: true })
    const sending = mountActions().send('keep this draft')
    const next = { key: 'next', name: 'Next' }
    fixture.state.creationActiveSkill = next
    release(currentAddress())
    expect(await sending).toBe(true)
    expect(fixture.state.creationActiveSkill).toBe(next)
  })
  it('要发的图没了：草稿和两个附件原样留着，错误说得出是哪一张', async () => {
    const attachment = (assetId: string, fileName: string) => ({ id: assetId, assetId, version: 1, contentHash: 'h', url: `nomi-local://asset/p/${fileName}`,
      fileName, contentType: 'image/png', sizeBytes: 1, kind: 'image' as const, status: 'ready' as const })
    const attachments = [attachment('kept', '女主.png'), attachment('lost', '海边.png')]
    fixture.state.projectAgentAttachments = attachments
    fixture.say.mockResolvedValue({ ok: false, code: 'agent_lane_attachment_gone', diagnostic: 'agent_lane_attachment_gone', assetIds: ['lost'] })
    const renderer = createReactTestRenderer()
    const latest = { current: undefined as AgentPanelV4Actions | undefined }
    expect(await mountActions('generation', renderer, latest).send('keep this draft')).toBe(false)
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    expect(fixture.state.projectAgentAttachments).toBe(attachments)
    renderer.flushPassiveEffects()
    expect(latest.current?.failure).toMatchObject({ localizedReason: 'agentPanelV4.attachmentsGone', identity: { class: 'user', code: 'lane.agent_lane_attachment_gone' } })
    renderer.close()
  })
  it('没了几张就点名几张：头两个写名字，多了说个数；中英各一句', () => {
    const attachments = ['海边.png', '女主.png', '街角.png'].map((fileName, index) => ({ assetId: `a${index}`, fileName }))
    const reason = (ids: string[], lng: string, code: 'agent_lane_attachment_gone' | 'agent_lane_attachment_unread' = 'agent_lane_attachment_gone') =>
      projectActionFailure(new LaneCommandFailure(code, code, ids), (key, options) => i18n.t(key, { ...options, lng }), attachments).localizedReason
    expect(reason(['a0'], 'zh-CN')).toBe('「海边.png」不在项目里了。移掉它或换一个，再发。')
    expect(reason(['a0'], 'en')).toBe('No longer in the project: 海边.png. Remove or replace, then send.')
    expect(reason(['a0', 'a1', 'a2'], 'zh-CN')).toContain('「海边.png、女主.png 等 3 个」')
    expect(reason(['a0', 'a1', 'a2'], 'en')).toContain('海边.png, 女主.png and 1 more')
    expect(reason(['a1'], 'zh-CN', 'agent_lane_attachment_unread')).toContain('「女主.png」没读到')
    // 对不上名字（主进程报了一个输入框里没有的）：说一句不点名的，不留空引号。
    expect(reason(['other'], 'zh-CN')).toBe(i18n.t('agentLaneError.agent_lane_attachment_gone', { lng: 'zh-CN' }))
  })
  it('keeps current admission separate from a restored historical target', async () => {
    fixture.state.projectAgentDraftIntent = { target: { kind: 'document', documentId: 'original', anchor: { kind: 'whole-document' } }, systemPrompt: 'Original template' }
    fixture.say.mockResolvedValue({ ok: true })
    expect(await mountActions().send('keep this draft')).toBe(true)
    expect(fixture.say.mock.calls[0][2]).toMatchObject({ target: { kind: 'canvas' },
      restoredIntent: { target: { kind: 'document', documentId: 'original' }, systemPrompt: 'Original template' } })
  })
  it('does not send an A draft into B after input preparation resolves', async () => {
    let release!: (address: ReturnType<typeof currentAddress>) => void
    const originalAddress = currentAddress()
    fixture.prepareInput.mockReturnValue(new Promise(resolve => { release = resolve }))
    fixture.say.mockResolvedValue({ ok: true })
    const sending = mountActions().send('keep this draft')
    fixture.projection.lane = 'other'
    release(originalAddress)
    expect(await sending).toBe(false)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it('keeps a new draft separate when a queued input is withdrawn', async () => {
    const result = { ok: true, cancelQueued: 'cancelled', restoredInput: [{ text: 'old queued instruction', skillKey: 'old-skill' }] }
    const finished = Promise.resolve(result)
    fixture.cancelQueued.mockReturnValue(finished)
    mountActions().queueAction(0, 'withdraw')
    await finished
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    expect(fixture.state.projectAgentRecoveredDrafts).toMatchObject([{ text: 'old queued instruction',
      projectUuid: 'uuid-a', conversation: { laneName: 'main', sessionId: 'session-main' }, skill: { key: 'old-skill' } }])
    expect(fixture.say).not.toHaveBeenCalled()
  })

  it('keeps a late withdrawal with its original project and conversation', async () => {
    let resolve!: (value: { ok: true; restoredInput: { text: string }[] }) => void
    const pending = new Promise<{ ok: true; restoredInput: { text: string }[] }>(done => { resolve = done })
    fixture.abort.mockReturnValue(pending)
    mountActions().stop()
    fixture.owner = { subscriptionId: 'workspace-b', binding: { immutableProjectUuid: 'uuid-b' } }
    fixture.projection.lane = 'other'
    fixture.state.setProjectAgentDraft('B unsent input')
    resolve({ ok: true, restoredInput: [{ text: 'A withdrawn input' }] })
    await pending
    expect(fixture.state.projectAgentDraft).toBe('B unsent input')
    expect(fixture.state.projectAgentRecoveredDrafts).toMatchObject([{ text: 'A withdrawn input', projectUuid: 'uuid-a',
      conversation: { laneName: 'main', sessionId: 'session-main' } }])
    takeRecoveredAgentDraft(fixture.state.projectAgentRecoveredDrafts[0].id, 'uuid-b', { laneName: 'other', sessionId: 'session-main' })
    expect(fixture.state.projectAgentDraft).toBe('B unsent input')
  })

  it('taking back one of several inputs swaps the complete current draft without merging or sending', async () => {
    fixture.state.creationActiveSkill = { key: 'current-skill' }
    const currentAttachment = { id: 'current-file', fileName: 'current.txt', status: 'error' } as ComposerAttachment
    fixture.state.projectAgentAttachments = [currentAttachment]
    const pending = Promise.resolve({ ok: true, restoredInput: [
      { text: 'First', skillKey: 'first', skillSnapshot: { name: 'first', contentHash: 'hash-1' } },
      { text: 'Second', skillKey: 'second' },
    ] })
    fixture.abort.mockReturnValue(pending)
    mountActions().stop()
    await pending
    const first = fixture.state.projectAgentRecoveredDrafts[0]
    takeRecoveredAgentDraft(first.id, 'uuid-a', { laneName: 'main', sessionId: 'session-main' })
    expect(fixture.state.projectAgentDraft).toBe('First')
    expect(fixture.state.creationActiveSkill).toEqual({ key: 'first', contentHash: 'hash-1' })
    expect(fixture.state.projectAgentAttachments).toEqual([])
    expect(fixture.state.projectAgentRecoveredDrafts).toMatchObject([
      { text: 'Second', skill: { key: 'second' } },
      { text: 'keep this draft', skill: { key: 'current-skill' }, attachments: [currentAttachment] },
    ])
    expect(fixture.say).not.toHaveBeenCalled()
  })

  it('restores the selected skill and pinned version along with an empty composer input', async () => {
    fixture.state.projectAgentDraft = ''
    const finished = Promise.resolve({ ok: true, restoredInput: [{ text: 'old queued instruction', skillKey: 'old-skill',
      skillSnapshot: { name: 'old-skill', contentHash: 'old-hash' } }] })
    fixture.abort.mockReturnValue(finished)
    mountActions().stop()
    await finished
    expect(fixture.state.projectAgentDraft).toBe('old queued instruction')
    expect(fixture.state.creationActiveSkill).toEqual({ key: 'old-skill', contentHash: 'old-hash' })
  })

  it('never calls listAvailableModelsForAgent or transmits availableModels over lane IPC on send', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    const actions = mountActions()
    expect(await actions.send('first')).toBe(true)
    expect(fixture.say.mock.calls[0][2]).not.toHaveProperty('availableModels')
    expect(await actions.send('second', { choice: 'secondary' })).toBe(true)
    expect(fixture.say.mock.calls[0][1]).toBe('primary')
    expect(fixture.say.mock.calls[1][1]).toBe('secondary')
    expect(fixture.say.mock.calls[1][2]).not.toHaveProperty('availableModels')
    expect(fixture.models).not.toHaveBeenCalled()
  })

  it('agent file boundary: preserves all oversized draft attachments, sends exactly the limit and keeps storyboard bounds', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    fixture.state.activeStoryboardId = 'plan-0'
    fixture.state.storyboardDesignsByDocumentId = {
      'doc-1': Array.from({ length: LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlans + 20 }, (_, i) => ({
        id: `plan-${i}`,
        title: `Plan-${i}-${'T'.repeat(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlanTitleLength + 40)}`,
      })),
    }
    fixture.state.projectAgentReferences = Array.from({ length: LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardShotIds + 20 }, (_, i) =>
      buildStoryboardReference(`Shot ${i + 1}`, {
        documentId: 'doc-1',
        designId: 'plan-0',
        shot: { index: i + 1, shotId: `shot-${i}` },
      }))
    fixture.state.projectAgentAttachments = Array.from({ length: LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments + 10 }, (_, i) => ({
      id: `att-${i}`,
      status: 'ready' as const,
      assetId: `asset-${i}`,
      version: 1,
      contentHash: `hash-${i}`,
      sizeBytes: 1024,
      fileName: `img-${i}.png`,
      url: `nomi-local://asset/project-a/img-${i}.png`,
      contentType: 'image/png',
      kind: 'image' as const,
    }))
    const renderer = createReactTestRenderer()
    const latest: { current?: AgentPanelV4Actions; refresh?: () => void } = {}
    const actions = mountActions('creation', renderer, latest)
    const before = fixture.state.projectAgentAttachments
    expect(await actions.send('update storyboard')).toBe(false)
    renderer.flushPassiveEffects()
    expect(latest.current?.failure?.localizedReason).toBe('runtime.attachments.sendLimit 10')
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentAttachments).toBe(before)
    fixture.state.projectAgentAttachments = before.slice(0, -1)
    latest.refresh!()
    expect(latest.current?.failure?.localizedReason).toBe('runtime.attachments.sendLimit 9')
    fixture.state.projectAgentAttachments = before.slice(0, LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments)
    latest.refresh!()
    expect(latest.current?.failure).toBeNull()
    expect(latest.current?.error).toBe('')
    expect(fixture.say).not.toHaveBeenCalled()
    expect(await actions.send('update storyboard')).toBe(true)
    const context = fixture.say.mock.calls[0][2]
    expect(context.storyboardTarget.plans).toHaveLength(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlans)
    expect(context.storyboardTarget.plans[0].title).toHaveLength(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlanTitleLength)
    expect(context.storyboardTarget.shotIds).toHaveLength(LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardShotIds)
    expect(context.attachments).toHaveLength(LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments)
    expect(fixture.state.projectAgentAttachments).toHaveLength(0)
    expect(fixture.state.projectAgentReferences).toHaveLength(20)
    renderer.close()
  })

  it('preserves structured LaneCommandFailure identity, raw diagnostic, and localizedReason in projectActionFailure', () => {
    const projected = projectActionFailure(
      new LaneCommandFailure('agent_lane_invalid_command', 'agent_lane_invalid_command'),
      (key) => key,
    )
    expect(projected).toEqual({
      localizedReason: 'agentLaneError.agent_lane_invalid_command',
      raw: 'agent_lane_invalid_command',
      identity: { class: 'ours', code: 'lane.agent_lane_invalid_command' },
    })

    const withDiagnostic = projectActionFailure(
      new LaneCommandFailure('agent_lane_closed', 'no workspace open'),
      (key) => key,
    )
    expect(withDiagnostic).toEqual({
      localizedReason: 'agentLaneError.agent_lane_closed',
      raw: 'agent_lane_closed: no workspace open',
      identity: { class: 'ours', code: 'lane.agent_lane_closed' },
    })

    const unknownExecute = projectActionFailure(
      new LaneCommandFailure('agent_lane_execute_failed', 'opaque internal detail'),
      (key) => key,
    )
    expect(unknownExecute.localizedReason).toBe('agentResident.sendFailed')
    expect(unknownExecute.raw).toBe('opaque internal detail')
    expect(unknownExecute.identity).toEqual({ class: 'unknown', code: 'lane.agent_lane_execute_failed' })
  })

  // 站在画布上发消息：文稿前提照样带（owner 给，整篇锚），target 仍是画布。2026-09-17 之前这里
  // 只在创作/分镜面才填前提，于是画布上的 write_script 在 lane 里连渲染层都没到就被判「目标陈旧」。
  it('sends the document preconditions from the session port on the generation surface', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    const actions = mountActions()
    expect(await actions.send('在文稿末尾加一句')).toBe(true)
    const context = fixture.say.mock.calls[0][2]
    expect(context.documentId).toBe('doc-1')
    expect(context.target).toEqual({ kind: 'canvas', nodeIds: [] })
    expect(context.preconditions).toEqual({ document: { revision: 42, contentHash: expect.stringMatching(/^fnv1a-/) } })
    expect(context.contextSnapshot.handles[0]).toMatchObject({ kind: 'document', targetId: 'doc-1', locator: { anchor: { kind: 'whole-document' } } })
  })

  // 技能是**这条消息的引用**，不是常驻开关：发出去就该跟着走，留在 composer 上等于
  // 告诉用户「以后每条都得挂着它」（2026-09-10 反馈）。失败那条路不摘，重发不用重选。
  it('releases the skill reference once the message is admitted', async () => {
    fixture.state.creationActiveSkill = { key: 'workbench-storyboard-planner' }
    fixture.say.mockResolvedValue({ ok: true })
    expect(await mountActions().send('plan the opening')).toBe(true)
    expect(fixture.say.mock.calls[0][2].skillKey).toBe('workbench-storyboard-planner')
    expect(fixture.state.creationActiveSkill).toBeNull()
    expect(fixture.state.selectedLibraryPrompt).toBeNull()
  })

  it.each(['negative-ack', 'exception'])('keeps the skill reference when the send fails with %s', async kind => {
    fixture.state.creationActiveSkill = { key: 'workbench-storyboard-planner' }
    if (kind === 'exception') fixture.say.mockRejectedValue(new Error('lane down'))
    else fixture.say.mockResolvedValue({ ok: false, code: 'agent_lane_execute_failed', diagnostic: 'lane down' })
    expect(await mountActions().send('plan the opening')).toBe(false)
    expect(fixture.state.creationActiveSkill).toEqual({ key: 'workbench-storyboard-planner' })
  })

  it('S24: preserves a newly edited draft even when the user retypes the same text before admission', async () => {
    fixture.state.projectAgentDraft = 'same text'
    const pending = deferred()
    fixture.say.mockReturnValue(pending.promise)
    const actions = mountActions()
    const sending = actions.send('same text')
    fixture.state.setProjectAgentDraft('new thought')
    fixture.state.setProjectAgentDraft('same text')
    pending.resolve({ ok: true })
    expect(await sending).toBe(true)
    expect(fixture.state.projectAgentDraft).toBe('same text')
  })

  it('S24: preserves a newly selected skill and prompt while the captured send is admitted', async () => {
    const original = { key: 'original-skill' }
    fixture.state.creationActiveSkill = original
    const ack = deferred()
    fixture.say.mockReturnValue(ack.promise)
    const sent = mountActions().send('keep this draft')
    const replacement = { key: 'next-skill' }
    fixture.state.creationActiveSkill = replacement
    fixture.state.selectedLibraryPrompt = { id: 'next-prompt' }
    ack.resolve({ ok: true })
    expect(await sent).toBe(true)
    expect(fixture.say.mock.calls[0][2].skillKey).toBe('original-skill')
    expect(fixture.state.creationActiveSkill).toBe(replacement)
    expect(fixture.state.selectedLibraryPrompt).toEqual({ id: 'next-prompt' })
  })

  it('S21: replay carries only the original selector and leaves the new composer untouched', async () => {
    fixture.state.creationActiveSkill = { key: 'unsent-skill' }
    fixture.state.projectAgentAttachments = [{ id: 'upload-next', status: 'uploading' } as ComposerAttachment]
    fixture.say.mockResolvedValue({ ok: true })
    const originalSkill = fixture.state.creationActiveSkill
    const replay = mountActions().send as (text: string, options: { retryFromEntryId: string }) => Promise<boolean>
    expect(await replay('Retry', { retryFromEntryId: 'original-input' })).toBe(true)
    expect(fixture.say.mock.calls[0][2]).toMatchObject({ retryFromEntryId: 'original-input', attachments: [] })
    expect(fixture.say.mock.calls[0][2].skillKey).toBeUndefined()
    expect(fixture.state.creationActiveSkill).toBe(originalSkill)
    expect(fixture.state.projectAgentAttachments).toHaveLength(1)
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it('preserves the draft and sends nothing when input preparation fails', async () => {
    fixture.prepareInput.mockRejectedValue(new LaneCommandFailure('agent_lane_closed', 'closed'))
    expect(await mountActions().send('keep this draft')).toBe(false)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it.each(['negative-ack', 'exception'])('returns false and keeps the draft on %s', async kind => {
    if (kind === 'exception') fixture.say.mockRejectedValue(new Error('missing skill'))
    else fixture.say.mockResolvedValue({ ok: false, code: 'agent_lane_execute_failed', diagnostic: 'missing skill' })
    expect(await mountActions().send('keep this draft')).toBe(false)
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it('retains a pending draft then returns true and clears it on ACK', async () => {
    const ack = deferred()
    fixture.say.mockReturnValue(ack.promise)
    const sent = mountActions().send('keep this draft')
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    ack.resolve({ ok: true })
    expect(await sent).toBe(true)
    expect(fixture.state.projectAgentDraft).toBe('')
  })

  it('does not clear text the user edited while admission was pending', async () => {
    const ack = deferred()
    fixture.say.mockReturnValue(ack.promise)
    const sent = mountActions().send('keep this draft')
    fixture.state.projectAgentDraft = 'next unsent thought'
    ack.resolve({ ok: true })
    expect(await sent).toBe(true)
    expect(fixture.state.projectAgentDraft).toBe('next unsent thought')
  })

  it('does not acknowledge a late old-workspace send or clear the new workspace draft', async () => {
    const ack = deferred()
    fixture.say.mockReturnValue(ack.promise)
    const sent = mountActions().send('keep this draft')
    fixture.owner = { subscriptionId: 'workspace-b' }
    ack.resolve({ ok: true })
    expect(await sent).toBe(false)
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it('returns false before sending empty text or uploading attachments', async () => {
    expect(await mountActions().send('  ')).toBe(false)
    fixture.state.projectAgentAttachments = [{ id: 'pending', status: 'uploading' } as ComposerAttachment]
    expect(await mountActions().send('keep this draft')).toBe(false)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
  })

  it('选了不自动又装满了：这句不发、草稿留着，请他先整理；助手还在回话时照样能排队', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    fixture.full = true
    expect(await mountActions().send('keep this draft')).toBe(false)
    expect(onFull).toHaveBeenCalledTimes(1)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    fixture.running = true
    expect(await mountActions().send('keep this draft')).toBe(true)
    expect(onFull).toHaveBeenCalledTimes(1)
  })

  it('整理没成：从点下去到说出原因，中间没有一刻像是做完了；再点一次、这回成了，原因就收走', async () => {
    let answer!: (result: { ok: false; code: string; diagnostic: string } | { ok: true }) => void
    fixture.compact.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const renderer = createReactTestRenderer()
    const seen: string[] = []
    const latest = { set current(now: AgentPanelV4Actions) { seen.push(now.tidying ? '整理中' : now.tidyFailure ? '没成' : '空'); shown = now } }
    let shown!: AgentPanelV4Actions
    mountActions('generation', renderer, latest as { current?: AgentPanelV4Actions })
    shown.tidy.onTidy('')
    await vi.waitFor(() => expect(seen.at(-1)).toBe('整理中'))
    answer({ ok: false, code: 'agent_lane_tidy_failed', diagnostic: 'bad request' })
    await vi.waitFor(() => expect(seen.at(-1)).toBe('没成'))
    expect(seen.slice(seen.indexOf('整理中'))).not.toContain('空')
    shown.tidy.onTidy('')
    await vi.waitFor(() => expect(seen.at(-1)).toBe('整理中'))
    answer({ ok: true })
    await vi.waitFor(() => expect(seen.at(-1)).toBe('空'))
    renderer.close()
  })

  it('改要点没存成：说得出原因，还给他接着改', async () => {
    fixture.editSummary.mockResolvedValueOnce({ ok: false, code: 'agent_lane_execute_failed', diagnostic: 'disk is full' }).mockResolvedValue({ ok: true })
    const actions = mountActions()
    expect(await actions.editNotes('s1', '主角：阿川')).toBe(false)
    expect(await actions.editNotes('s1', '主角：阿川')).toBe(true)
    expect(fixture.editSummary).toHaveBeenLastCalledWith('s1', '主角：阿川', expect.objectContaining({ approvalPolicy: { mode: 'request' } }), expect.objectContaining({ sessionId: 'session-main' }))
  })

  it('sends an explicit interrupted-entry reference without changing the user instruction', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    expect(await mountActions().send('继续', { continueFromEntryId: 'stopped-entry' })).toBe(true)
    expect(fixture.say).toHaveBeenCalledWith('继续', 'primary', expect.objectContaining({ continueFromEntryId: 'stopped-entry' }), expect.objectContaining({ sessionId: 'session-main' }))
    fixture.say.mockClear()
    expect(await mountActions().send('继续')).toBe(true)
    expect(fixture.say.mock.calls[0][2]).not.toHaveProperty('continueFromEntryId')
  })
})


describe('exact receipt undo admission', () => {
  function ready() {
    fixture.record = { proposalId: 'receipt-1', hostApprovalId: 'approval-1', hostActionHash: 'a'.repeat(64),
      summary: 'Created', stepLabels: ['Created'], compensation: [{ kind: 'delete-nodes', nodeIds: ['n1'] }],
      watchNodes: [], reconciliationOk: true }
    fixture.projection.parts = [
      { kind: 'host-note', noteType: LANE_RECEIPT_AUTHORITY_NOTE, data: { receiptProposalId: 'receipt-1',
        approvalId: 'approval-1', actionHash: 'a'.repeat(64), toolCallId: 'call-1' }, sequence: 0, entrySeq: 1, contentIndex: 0 },
      { kind: 'tool', toolCall: {
        toolCallId: 'call-1', title: 'nomi_canvas_write', name: 'nomi_canvas_write', kind: 'other',
        status: 'completed', rawInput: {}, content: [{ type: 'content', content: { type: 'text', text: 'Created' } }],
      }, sequence: 1, entrySeq: 2, contentIndex: 0 },
    ]
    return mountActions()
  }
  it('hands the current exact record to the existing compensating transaction', () => {
    ready().undoTool('call-1')
    expect(fixture.undo).toHaveBeenCalledExactlyOnceWith(fixture.record)
  })
  it.each(['wrong-call', 'new-receipt', 'cleared', 'new-lane', 'new-workspace'])('cannot undo from stale %s', kind => {
    const actions = ready()
    if (kind === 'new-receipt') fixture.record = { ...fixture.record!, proposalId: 'receipt-2' }
    if (kind === 'cleared') fixture.record = null
    if (kind === 'new-lane') fixture.projection.lane = 'other'
    if (kind === 'new-workspace') fixture.owner = { subscriptionId: 'workspace-b' }
    actions.undoTool(kind === 'wrong-call' ? 'other-call' : 'call-1')
    expect(fixture.undo).not.toHaveBeenCalled()
  })
})


describe('independent recovery review probes', () => {
  it('keeps restored selectors separate from the current admission surface', async () => {
    fixture.state.projectAgentDraftIntent = { target: { kind: 'timeline', clipIds: ['old-clip'] }, systemPrompt: 'OLD_TEMPLATE' } as never
    fixture.say.mockResolvedValue({ ok: true })
    expect(await mountActions().send('keep this draft')).toBe(true)
    const context = fixture.say.mock.calls[0][2]
    expect(context.target).toEqual({ kind: 'canvas', nodeIds: [] })
    expect(context.restoredIntent).toMatchObject({ target: { kind: 'timeline', clipIds: ['old-clip'] }, systemPrompt: 'OLD_TEMPLATE' })
  })
  it('does not refill an intentionally cleared composer after a late cancellation ACK', async () => {
    fixture.state.projectAgentDraft = ''
    const ack = deferred()
    fixture.abort.mockReturnValue(ack.promise)
    mountActions().stop()
    fixture.state.setProjectAgentDraft('new thought')
    fixture.state.setProjectAgentDraft('')
    ack.resolve({ ok: true, restoredInput: [{ text: 'old queued input' }] } as never)
    await ack.promise
    expect(fixture.state.projectAgentDraft).toBe('')
    expect(fixture.state.projectAgentRecoveredDrafts).toMatchObject([{ text: 'old queued input' }])
  })
  it('does not label a now-accepted draft as unsent after take-back during input admission', async () => {
    fixture.state.projectAgentRecoveredDrafts = [{ id: 'recovered-a', projectUuid: 'uuid-a', conversation: { laneName: 'main', sessionId: 'session-main' }, text: 'Recovered A', displayText: null, skill: null, template: null, attachments: [], references: [], intent: null }]
    let release!: (address: ReturnType<typeof currentAddress>) => void
    const originalAddress = currentAddress()
    fixture.prepareInput.mockReturnValue(new Promise(resolve => { release = resolve }))
    fixture.say.mockResolvedValue({ ok: true })
    const sending = mountActions().send('keep this draft')
    takeRecoveredAgentDraft('recovered-a', 'uuid-a', { laneName: 'main', sessionId: 'session-main' })
    const afterTake = fixture.state.projectAgentDraft
    release(originalAddress)
    expect(await sending).toBe(true)
    expect(fixture.state.projectAgentDraft).toBe(afterTake === 'keep this draft' ? '' : 'Recovered A')
    expect(fixture.state.projectAgentRecoveredDrafts.some(entry => entry.text === 'keep this draft')).toBe(false)
    if (afterTake === 'keep this draft') expect(fixture.state.projectAgentRecoveredDrafts.some(entry => entry.id === 'recovered-a')).toBe(true)
  })
})


describe('F12 stop cancels pending input admission', () => {
  it('keeps the draft and never sends after Stop during input preparation wait', async () => {
    let release!: (address: ReturnType<typeof currentAddress>) => void
    const originalAddress = currentAddress()
    fixture.prepareInput.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    fixture.say.mockResolvedValue({ ok: true })
    fixture.abort.mockResolvedValue({ ok: true })
    const actions = mountActions()
    const sending = actions.send('keep this draft')
    actions.stop()
    release(originalAddress)
    expect(await sending).toBe(false)
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    expect(fixture.state.projectAgentAdmissionId).toBeNull()
    expect(await actions.send('keep this draft')).toBe(true)
  })

  it('does not let an old visible conversation Stop cancel another workspace admission', async () => {
    let release!: (address: ReturnType<typeof currentAddress>) => void
    const originalAddress = currentAddress()
    fixture.prepareInput.mockReturnValue(new Promise(resolve => { release = resolve }))
    fixture.abort.mockResolvedValue({ ok: true })
    const actions = mountActions()
    const sending = actions.send('keep this draft')
    fixture.owner = { subscriptionId: 'workspace-b', binding: { immutableProjectUuid: 'uuid-b' } }
    fixture.state.projectAgentAdmissionId = 'new-workspace-admission'
    actions.stop()
    release(originalAddress)
    expect(await sending).toBe(false)
    expect(fixture.state.projectAgentAdmissionId).toBe('new-workspace-admission')
    expect(fixture.say).not.toHaveBeenCalled()
  })
})


describe('随包片子那段对话里他说的第一句：另起一段', () => {
  beforeEach(() => { fixture.projection = { lane: '冬禾护手霜', parts: [] }; fixture.say.mockResolvedValue({ ok: true }) })

  it('新开一段再发，护手霜那段不添他的话；发完输入框清空', async () => {
    expect(await mountActions().send('keep this draft')).toBe(true)
    expect(fixture.createLane).toHaveBeenCalledExactlyOnceWith('agentPanelV4.newConversation')
    expect(fixture.say).toHaveBeenCalledOnce()
    expect(fixture.projection.lane).toBe('agentPanelV4.newConversation')
    expect(fixture.state.projectAgentDraft).toBe('')
  })

  it('普通对话里照旧接着说，不新开', async () => {
    fixture.projection = { lane: 'main', parts: [] }
    expect(await mountActions().send('keep this draft')).toBe(true)
    expect(fixture.createLane).not.toHaveBeenCalled()
  })

  it.each([
    ['开新对话没成', async () => ({ ok: false, code: 'agent_lane_failed', diagnostic: 'agent_lane_failed' })],
    ['等的时候换了项目', async (lane: string) => {
      fixture.projection = { lane, parts: [] }
      fixture.owner = { subscriptionId: 'workspace-b', binding: { projectId: 'project-b', immutableProjectUuid: 'uuid-b' } }
      return { ok: true }
    }],
  ])('%s：一句都不发，字还在输入框里', async (_name, createLane) => {
    fixture.createLane.mockImplementation(createLane)
    await mountActions().send('keep this draft')
    expect(fixture.say).not.toHaveBeenCalled()
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    expect(fixture.state.projectAgentAdmissionId).toBeNull()
  })
})

it('F12: an old cancelled send finally never clears the next same-conversation admission', async () => {
  let releaseOld!: (address: ReturnType<typeof currentAddress>) => void, releaseNew!: (address: ReturnType<typeof currentAddress>) => void
  const originalAddress = currentAddress()
  fixture.prepareInput.mockReturnValueOnce(new Promise(resolve => { releaseOld = resolve }))
    .mockReturnValueOnce(new Promise(resolve => { releaseNew = resolve }))
  fixture.abort.mockResolvedValue({ ok: true })
  fixture.say.mockResolvedValue({ ok: true })
  const actions = mountActions()
  const old = actions.send('keep this draft')
  actions.stop()
  fixture.state.setProjectAgentDraft('new draft')
  const next = actions.send('new draft')
  const nextId = fixture.state.projectAgentAdmissionId
  expect(nextId).not.toBeNull()
  releaseOld(originalAddress)
  expect(await old).toBe(false)
  expect(fixture.state.projectAgentAdmissionId).toBe(nextId)
  expect(fixture.state.projectAgentDraft).toBe('new draft')
  releaseNew(originalAddress)
  expect(await next).toBe(true)
  expect(fixture.say).toHaveBeenCalledOnce()
  expect(fixture.say.mock.calls[0][0]).toBe('new draft')
})

it('F12: Stop after dispatch unlocks immediately and a late ACK cannot consume the exchanged draft', async () => {
  let dispatched!: () => void
  const entered = new Promise<void>(resolve => { dispatched = resolve })
  const ack = deferred()
  fixture.say.mockImplementation(() => { dispatched(); return ack.promise })
  fixture.abort.mockResolvedValue({ ok: true })
  fixture.state.projectAgentRecoveredDrafts = [{ id: 'recovered-a', projectUuid: 'uuid-a',
    conversation: { laneName: 'main', sessionId: 'session-main' }, text: 'Recovered A', displayText: null,
    skill: null, template: null, attachments: [], references: [], intent: null }]
  const actions = mountActions()
  const sending = actions.send('keep this draft')
  await entered
  actions.stop()
  expect(fixture.state.projectAgentAdmissionId).toBeNull()
  expect(fixture.abort).toHaveBeenCalledWith(currentAddress())
  takeRecoveredAgentDraft('recovered-a', 'uuid-a', { laneName: 'main', sessionId: 'session-main' })
  ack.resolve({ ok: true })
  expect(await sending).toBe(false)
  expect(fixture.state.projectAgentDraft).toBe('Recovered A')
  expect(fixture.state.projectAgentRecoveredDrafts.some(draft => draft.text === 'keep this draft')).toBe(true)
  expect(fixture.state.projectAgentAdmissionId).toBeNull()
})


describe('creation send-time storyboard target', () => {
  it('keeps the source captured at input time when the document changes before admission', async () => {
    let release!: (address: ReturnType<typeof currentAddress>) => void
    const originalAddress = currentAddress()
    fixture.prepareInput.mockReturnValue(new Promise(resolve => { release = resolve }))
    fixture.say.mockResolvedValue({ ok: true })
    const sending = mountActions('creation').send('make storyboard')
    fixture.state.activeDocumentId = 'doc-2'
    release(originalAddress)
    expect(await sending).toBe(true)
    expect(fixture.say.mock.calls[0][2].storyboardTarget).toMatchObject({
      projectId: 'project-a', sourceDocumentId: 'doc-1', targetKind: 'storyboard',
      requestId: expect.any(String), plans: [], sourceDocumentRevision: expect.any(Number),
    })
    // No Run is preallocated any more: a turn that does not name a plan is a turn that has not
    // decided yet, and the model — not the host — decides between creating and editing.
    expect(fixture.say.mock.calls[0][2].storyboardTarget).not.toHaveProperty('targetRunId')
    fixture.state.activeDocumentId = 'doc-1'
  })
  it('only the storyboard button states that the resulting plan should be opened', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    await mountActions('creation').send('split it', { openStoryboardResult: true })
    await mountActions('creation').send('write a storyboard in chat')
    expect(fixture.say.mock.calls[0][2].storyboardTarget.openResult).toBe(true)
    expect(fixture.say.mock.calls[1][2].storyboardTarget).not.toHaveProperty('openResult')
  })
  it('hands the model this document\'s existing plans so it can name one', async () => {
    fixture.say.mockResolvedValue({ ok: true })
    fixture.state.storyboardDesignsByDocumentId = { 'doc-1': [{ id: 'op-a', title: 'Seaside' }, { id: 'op-b', title: 'Night' }] }
    await mountActions('creation').send('change the second shot')
    expect(fixture.say.mock.calls[0][2].storyboardTarget.plans)
      .toEqual([{ id: 'op-a', title: 'Seaside' }, { id: 'op-b', title: 'Night' }])
    fixture.state.storyboardDesignsByDocumentId = {}
  })
})

it('captures stable shot references against the plan they name and refuses chips from another plan',async()=>{
  const {buildStoryboardReference}=await import('../resident/residentReferences')
  fixture.state.storyboardDesignsByDocumentId={'doc-1':[{id:'plan-a',title:'A'},{id:'plan-b',title:'B'}]}
  fixture.state.activeStoryboardId='plan-a'
  fixture.state.projectAgentReferences=[buildStoryboardReference('Shot 1',{documentId:'doc-1',designId:'plan-a',shot:{index:1,shotId:'stable-id'}})]
  fixture.say.mockResolvedValue({ok:true})
  const actions=mountActions('creation')
  expect(await actions.send('edit selected')).toBe(true)
  expect(fixture.say.mock.calls[0][2].storyboardTarget.shotIds).toEqual(['stable-id'])
  expect(fixture.say.mock.calls[0][2].storyboardTarget.designId).toBe('plan-a')
  fixture.state.projectAgentReferences=[buildStoryboardReference('Shot 1',{documentId:'doc-1',designId:'plan-a',shot:{index:1,shotId:'stable-id'}})]
  fixture.state.activeStoryboardId='plan-b'
  expect(await actions.send('edit selected')).toBe(false)
  expect(fixture.say).toHaveBeenCalledTimes(1)
  fixture.state.activeStoryboardId=null;fixture.state.storyboardDesignsByDocumentId={};fixture.state.projectAgentReferences=[]
})

it('ACK consumes only captured storyboard references, preserving a newer selection and failed-send references',async()=>{
  const {buildStoryboardReference}=await import('../resident/residentReferences')
  fixture.state.storyboardDesignsByDocumentId={'doc-1':[{id:'plan-a',title:'A'}]}
  fixture.state.activeStoryboardId='plan-a'
  const old=buildStoryboardReference('old',{documentId:'doc-1',designId:'plan-a',shot:{index:1,shotId:'old'}})
  const newer=buildStoryboardReference('new',{documentId:'doc-1',designId:'plan-a',shot:{index:2,shotId:'new'}})
  fixture.state.projectAgentReferences=[old]
  let finish!:(value:{ok:boolean})=>void
  fixture.say.mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
  const actions=mountActions('creation')
  const sending=actions.send('edit old')
  await vi.waitFor(()=>expect(fixture.say).toHaveBeenCalledTimes(1))
  fixture.state.projectAgentReferences=[old,newer]
  finish({ok:true});expect(await sending).toBe(true)
  expect(fixture.state.projectAgentReferences).toEqual([newer])
  fixture.say.mockRejectedValue(new Error('transport failed'))
  expect(await actions.send('edit new')).toBe(false)
  expect(fixture.state.projectAgentReferences).toEqual([newer])
  fixture.state.activeStoryboardId=null;fixture.state.storyboardDesignsByDocumentId={};fixture.state.projectAgentReferences=[]
})


it('keeps canonical media still referenced by a draft edited before the send ACK', async () => {
  const retained: ComposerAttachment = { id:'view-a', assetId:'asset-a', version:1,
    contentHash:'a'.repeat(64), fileName:'a.png', contentType:'image/png', sizeBytes:12,
    kind:'image', status:'ready', url:'nomi-local://asset/project-a/assets/a.png' }
  const released: ComposerAttachment = { ...retained, id:'view-b', assetId:'asset-b',
    fileName:'b.png', url:'nomi-local://asset/project-a/assets/b.png' }
  const sentText = `Change ${encodeMention(retained.url!)} and ${encodeMention(released.url!)}`
  fixture.state.projectAgentDraft = sentText
  fixture.state.projectAgentAttachments = [retained,released]
  const ack = deferred()
  fixture.say.mockReturnValue(ack.promise)
  const actions = mountActions()
  const sending = actions.send(sentText)
  await vi.waitFor(() => expect(fixture.say).toHaveBeenCalledTimes(1))
  const edited = `Change ${encodeMention(retained.url!)} and keep its framing`
  fixture.state.setProjectAgentDraft(edited)
  ack.resolve({ok:true})
  expect(await sending).toBe(true)
  expect(fixture.state.projectAgentDraft).toBe(edited)
  expect(fixture.state.projectAgentAttachments).toEqual([retained])
  expect(fixture.say.mock.calls[0][2].attachments).toEqual([
    {assetId:'asset-a',version:1},{assetId:'asset-b',version:1},
  ])
  fixture.say.mockResolvedValue({ok:true})
  expect(await actions.send(edited)).toBe(true)
  expect(fixture.say.mock.calls[1][2].attachments).toEqual([{assetId:'asset-a',version:1}])
  expect(fixture.state.projectAgentDraft).toBe('')
  expect(fixture.state.projectAgentAttachments).toEqual([])
})


describe('selected storyboard send targets on both authoring surfaces', () => {
  for (const surface of ['creation', 'storyboard'] as const) {
    it.each([1, 3])(`${surface} admits %i manually created shots without raw shotId`, async count => {
      const { buildStoryboardReference } = await import('../resident/residentReferences')
      fixture.state.storyboardDesignsByDocumentId = { 'doc-1': [{ id: 'manual-plan', title: 'Manual' }] }
      fixture.state.activeStoryboardId = 'manual-plan'
      fixture.state.projectAgentReferences = Array.from({ length: count }, (_, index) => buildStoryboardReference(`Shot ${index + 1}`, {
        documentId: 'doc-1', designId: 'manual-plan', shot: { index: index + 1 },
      }))
      fixture.say.mockResolvedValue({ ok: true })
      try {
        expect(await mountActions(surface).send('edit these manual shots')).toBe(true)
        const context = fixture.say.mock.calls[0][2]
        expect(context.target).toMatchObject({ kind: 'document', documentId: 'doc-1' })
        expect(context.storyboardTarget).toMatchObject({ sourceDocumentId: context.documentId,
          sourceDocumentRevision: context.preconditions.document.revision,
          sourceDocumentContentHash: context.preconditions.document.contentHash,
          designId: 'manual-plan', shotIds: Array.from({ length: count }, (_, index) => `shot-${index + 1}`) })
      } finally {
        fixture.state.activeStoryboardId = null
        fixture.state.storyboardDesignsByDocumentId = {}
        fixture.state.projectAgentReferences = []
      }
    })
    it.each([1, 3])(`${surface} sends exactly %i selected stable shot ids and their named design`, async count => {
      const { buildStoryboardReference } = await import('../resident/residentReferences')
      fixture.state.storyboardDesignsByDocumentId = { 'doc-1': [{ id: 'selected-plan', title: 'Selected' }, { id: 'other-plan', title: 'Other' }] }
      fixture.state.activeStoryboardId = 'selected-plan'
      const shotIds = Array.from({ length: count }, (_, index) => `selected-${index + 1}`)
      fixture.state.projectAgentReferences = shotIds.map((shotId, index) => buildStoryboardReference(shotId, {
        documentId: 'doc-1', designId: 'selected-plan', shot: { index: index + 1, shotId },
      }))
      fixture.say.mockResolvedValue({ ok: true })
      try {
        expect(await mountActions(surface).send('edit these shots')).toBe(true)
        const context = fixture.say.mock.calls[0][2]
        expect(context.storyboardTarget).toMatchObject({ projectId: 'project-a', sourceDocumentId: 'doc-1', designId: 'selected-plan' })
        expect(context.storyboardTarget.shotIds).toEqual(shotIds)
        expect(context.storyboardTarget.plans).toEqual([{ id: 'selected-plan', title: 'Selected' }, { id: 'other-plan', title: 'Other' }])
      } finally {
        fixture.state.activeStoryboardId = null
        fixture.state.storyboardDesignsByDocumentId = {}
        fixture.state.projectAgentReferences = []
      }
    })
    it(`${surface} refuses selected chips after switching to another plan`, async () => {
      const { buildStoryboardReference } = await import('../resident/residentReferences')
      fixture.state.storyboardDesignsByDocumentId = { 'doc-1': [{ id: 'selected-plan', title: 'Selected' }, { id: 'other-plan', title: 'Other' }] }
      fixture.state.activeStoryboardId = 'other-plan'
      fixture.state.projectAgentReferences = [buildStoryboardReference('Selected shot', {
        documentId: 'doc-1', designId: 'selected-plan', shot: { index: 1, shotId: 'selected-1' },
      })]
      fixture.say.mockResolvedValue({ ok: true })
      try {
        expect(await mountActions(surface).send('edit these shots')).toBe(false)
        expect(fixture.say).not.toHaveBeenCalled()
      } finally {
        fixture.state.activeStoryboardId = null
        fixture.state.storyboardDesignsByDocumentId = {}
        fixture.state.projectAgentReferences = []
      }
    })
  }
})

it.each([true, false])('unmount releases its own admission, dispatched=%s', async dispatched => {
  const renderer = createReactTestRenderer()
  const ack = deferred()
  let entered!: () => void
  const ready = new Promise<void>(resolve => { entered = resolve })
  fixture.say.mockImplementation(() => { entered(); return ack.promise })
  if (!dispatched) fixture.prepareInput.mockImplementation(async () => { entered(); await ack.promise; return currentAddress() })
  fixture.abort.mockResolvedValue({ ok: true })
  const sending = mountActions('generation', renderer).send('keep this draft')
  await ready
  renderer.close()
  expect(fixture.state.projectAgentAdmissionId).toBeNull()
  expect(fixture.abort).toHaveBeenCalledTimes(dispatched ? 1 : 0)
  if (dispatched) expect(fixture.abort).toHaveBeenCalledWith(currentAddress())
  ack.resolve({ ok: true })
  expect(await sending).toBe(false)
  expect(fixture.state.projectAgentDraft).toBe('keep this draft')
})

it('bounds restored CJK, escaped display text and large plans together while preserving the current target', async () => {
  fixture.state.projectAgentDraftIntent = {
    systemPrompt: '旧🎬'.repeat(80_000),
    contextSnapshot: { version: 1, handles: Array.from({ length: 300 }, () => ({ id: 'x'.repeat(1000) } as never)) },
  }
  fixture.state.storyboardDesignsByDocumentId = {
    'doc-1': Array.from({ length: 300 }, (_, i) => ({ id: 'p' + i, title: '镜'.repeat(499) + '🎬' })),
  }
  fixture.say.mockResolvedValue({ ok: true })
  expect(await mountActions('creation').send('keep this draft', { displayText: '"\n🎬'.repeat(100_000) })).toBe(true)
  const context = fixture.say.mock.calls[0][2]
  expect(Buffer.byteLength(JSON.stringify(context))).toBeLessThanOrEqual(LANE_COMPOSER_CONTEXT_LIMITS.maxBytes)
  expect(context.target.documentId).toBe('doc-1')
  expect(context.restoredIntent.systemPrompt).toMatch(/^旧🎬/)
  expect(Buffer.byteLength(context.restoredIntent.systemPrompt)).toBeLessThanOrEqual(LANE_COMPOSER_CONTEXT_LIMITS.maxTextBytes)
  expect(context.storyboardTarget.plans[0].id).toBe('p0')
  expect(JSON.stringify(context)).not.toMatch(/\\ud[89ab][0-9a-f]{2}/i)
})

it('bounds live system and display text in UTF-8 without splitting emoji', async () => {
  fixture.state.selectedLibraryPrompt = { id: 'long', prompt: '文🎬'.repeat(80_000) }
  fixture.say.mockResolvedValue({ ok: true })
  expect(await mountActions().send('keep this draft', { displayText: '🎬'.repeat(80_000) })).toBe(true)
  const context = fixture.say.mock.calls[0][2]
  expect(context.systemPrompt).toMatch(/^generation domain prompt\n\n文🎬/)
  expect(context.displayText).toMatch(/^🎬+$/u)
  for (const value of [context.systemPrompt, context.displayText]) {
    expect(Buffer.byteLength(value)).toBeLessThanOrEqual(LANE_COMPOSER_CONTEXT_LIMITS.maxTextBytes)
    expect(Buffer.from(value).toString('utf8')).toBe(value)
  }
  expect(Buffer.byteLength(JSON.stringify(context))).toBeLessThanOrEqual(LANE_COMPOSER_CONTEXT_LIMITS.maxBytes)
})

it('unmount and a late ACK leave a replacement admission alone', async () => {
  const renderer = createReactTestRenderer()
  const ack = deferred()
  const entered = deferred()
  fixture.say.mockImplementation(() => { entered.resolve({ ok: true }); return ack.promise })
  const sending = mountActions('generation', renderer).send('keep this draft')
  await entered.promise
  fixture.state.projectAgentAdmissionId = 'replacement'
  renderer.close()
  expect(fixture.abort).not.toHaveBeenCalled()
  ack.resolve({ ok: true })
  expect(await sending).toBe(false)
  expect(fixture.state.projectAgentAdmissionId).toBe('replacement')
  expect(fixture.state.projectAgentDraft).toBe('keep this draft')
})

describe('点「新对话」', () => {
  it.each([
    ['这一段一句都没说过：不多建一段空的', { parts: [], queues: [] }, {}, 0],
    ['说过话了：建一段', { parts: [{ id: 'said' }], queues: [] }, {}, 1],
    ['这一段没打开成：还能建一段走开', { parts: [], queues: [] }, { connectionFailure: { ok: false } }, 1],
  ])('%s', (_name, active, more, times) => {
    fixture.createLane.mockReset().mockResolvedValue({ ok: true })
    mountActions('creation', undefined, undefined, active as never, more as never).newThread()
    expect(fixture.createLane).toHaveBeenCalledTimes(times)
  })
})

describe('忙时切换对话', () => {
  function open(running = true) {
    fixture.running = running
    fixture.createLane.mockResolvedValue({ ok: true })
    const renderer = createReactTestRenderer()
    const actions = mountActions('creation', renderer, undefined, { parts: [], queues: [] })
    return { actions, close: renderer.close }
  }

  it('空闲时直接切换，点当前对话始终不发命令', () => {
    const { actions, close } = open(false)
    actions.activateThread('main')
    actions.activateThread('other')
    expect(fixture.selectLane.mock.calls).toEqual([['other', { laneName: 'main', sessionId: 'session-main', targetSessionId: 'session-other' }]])
    expect(fixture.confirm).not.toHaveBeenCalled()
    close()
  })

  it('仍渲染上个工程的会话时，不把切换请求交给新工程', () => {
    fixture.owner = { subscriptionId: 'workspace-b' }
    const { actions, close } = open(false)
    actions.activateThread('other')
    expect(fixture.confirm).not.toHaveBeenCalled()
    expect(fixture.selectLane).not.toHaveBeenCalled()
    close()
  })

  it.each(['新建', '切换'])('%s前等确认，取消后仍留在原对话，再点才可放行一次', async (kind) => {
    const { actions, close } = open()
    const go = () => kind === '新建' ? actions.newThread() : actions.activateThread('other')
    const command = kind === '新建' ? fixture.createLane : fixture.selectLane
    actions.activateThread('main')
    expect(fixture.confirm).not.toHaveBeenCalled()
    fixture.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    go()
    actions.activateThread('other')
    actions.newThread()
    expect(fixture.confirm).toHaveBeenCalledTimes(1)
    expect(fixture.createLane).not.toHaveBeenCalled()
    expect(fixture.selectLane).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(command).not.toHaveBeenCalled()
    go()
    await Promise.resolve()
    expect(command).toHaveBeenCalledTimes(1)
    expect(fixture.abort).not.toHaveBeenCalled()
    close()
  })

  it('切聊暂存到原对话，即使新投影迟到也不覆盖输入框、不跨项目代次', async () => {
    const binding = { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 7 }
    fixture.owner = { subscriptionId: 'workspace-a', binding }
    fixture.state.setProjectAgentDraft('')
    const { actions, close } = open()
    const original = { laneName: 'main', sessionId: 'session-main', binding }
    fixture.confirm.mockResolvedValue(true)
    fixture.selectLane.mockResolvedValue({ ok: true, restoredInput: [
      { entryId: 'first', kind: 'follow-up', text: '同一句', displayText: '先看这句' },
      { entryId: 'second', kind: 'steer', text: '同一句' },
    ] })
    actions.activateThread('other')
    await vi.waitFor(() => expect(fixture.selectLane).toHaveBeenCalledOnce())
    expect(fixture.state.projectAgentDraft).toBe('')
    const drafts = fixture.state.projectAgentRecoveredDrafts
    expect(draftsOfConversation(drafts, 'uuid-a', original)).toMatchObject([
      { id: 'first', kind: 'follow-up', displayText: '先看这句' }, { id: 'second', kind: 'steer' },
    ])
    const other = { ...original, binding: { ...binding, projectGeneration: 8 } }
    expect(draftsOfConversation(drafts, 'uuid-a', other)).toEqual([])
    fixture.state.setProjectAgentDraft('已在编辑的新内容')
    takeRecoveredAgentDraft('first', 'uuid-a', other)
    expect(fixture.state.projectAgentDraft).toBe('已在编辑的新内容')
    takeRecoveredAgentDraft('first', 'uuid-a', original)
    expect(fixture.state.projectAgentDraft).toBe('同一句')
    expect(fixture.state.projectAgentRecoveredDrafts.map(item => item.text)).toEqual(['同一句', '已在编辑的新内容'])
    expect(fixture.say).not.toHaveBeenCalled()
    close()
  })

  it('切聊失败已关闭旧订阅，仍先把草稿留给原会话，不当成新建成功', async () => {
    const binding = { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 7 }
    fixture.owner = { subscriptionId: 'workspace-a', binding }
    const { actions, close } = open()
    const carry = vi.fn()
    fixture.confirm.mockResolvedValueOnce(true)
    fixture.createLane.mockImplementationOnce(async () => {
      fixture.owner = null
      return { ok: false, code: 'agent_lane_execute_failed', diagnostic: 'agent_lane_execute_failed',
        restoredInput: [{ entryId: 'pending', kind: 'follow-up', text: '只归原段' }] }
    })
    actions.newThread(carry)
    await vi.waitFor(() => expect(fixture.state.projectAgentRecoveredDrafts).toHaveLength(1))
    expect(fixture.state.projectAgentRecoveredDrafts[0]).toMatchObject({ id: 'pending', text: '只归原段',
      conversation: { laneName: 'main', sessionId: 'session-main', binding } })
    expect(fixture.state.projectAgentDraft).toBe('keep this draft')
    expect(carry).not.toHaveBeenCalled()
    expect(fixture.say).not.toHaveBeenCalled()
    close()
  })

  it('取消不带草稿，确认后等新建成功再带，期间再点不重发', async () => {
    const { actions, close } = open()
    const carry = vi.fn()
    const created = deferred()
    fixture.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    fixture.createLane.mockReturnValueOnce(created.promise)
    actions.newThread(carry)
    await Promise.resolve()
    expect(carry).not.toHaveBeenCalled()
    actions.newThread(carry)
    await Promise.resolve()
    actions.activateThread('other')
    expect(fixture.confirm).toHaveBeenCalledTimes(2)
    expect(fixture.createLane).toHaveBeenCalledOnce()
    expect(fixture.selectLane).not.toHaveBeenCalled()
    expect(carry).not.toHaveBeenCalled()
    created.resolve({ ok: true })
    await vi.waitFor(() => expect(carry).toHaveBeenCalledOnce())
    close()
  })

  it.each(['换工程', '换对话', '目标已重建', '回复已结束', '下一轮已开始', '离开面板'])('确认前%s，不把旧决定交给新对话', async reason => {
    const { actions, close } = open()
    fixture.confirm.mockResolvedValue(true)
    actions.activateThread('other')
    if (reason === '换工程') fixture.owner = { subscriptionId: 'workspace-b' }
    if (reason === '换对话') fixture.projection.lane = 'third'
    if (reason === '目标已重建') fixture.targetSession = 'new-session'
    if (reason === '回复已结束') fixture.running = false
    if (reason === '下一轮已开始') fixture.operationId = 'op-2'
    if (reason === '离开面板') close()
    await Promise.resolve()
    expect(fixture.confirm).toHaveBeenCalledOnce()
    expect(fixture.selectLane).not.toHaveBeenCalled()
    if (reason !== '离开面板') close()
  })
})
