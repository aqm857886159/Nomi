import { expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { LANE_APPROVAL_NOTE_TYPE } from '../shared/agentLane/laneContracts'
import { createLaneHostDrive } from './laneHostDrive.mts'
import { createLaneApprovalGate } from './laneApprovalGate'
import { openLaneHistoryPage } from './laneHistoryPage.mts'
import { replayInterruptedToolCalls } from './laneHostRecovery.mts'
import { openLaneSession } from './laneSession.mts'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { checkedExecutableTools, createLaneTools } from './laneTools.mts'
import { laneRequestToolDefinition } from './laneToolGroups.mts'

it('重启只预检并执行安全读，其余调用逐一补齐中断结果', async () => {
  const projectDir = makeTempDir('lane-recovery-')
  const opened = await openLaneSession({ projectDir })
  try {
    const { session } = opened
    const names = ['generate', 'write_script', 'ask_user', 'nomi_request_tools', 'missing', 'read_script']
    const execute = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'fresh' }], details: {} }))
    const specs = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].filter(s => names.includes(s.name))
    const tools = createLaneTools(specs.map(spec => ({ ...spec, execute: async () => ({ ok: true, text: '' }) })))
    const executable = [...tools, laneRequestToolDefinition([{ name: 'coding' }])].map(tool => ({ ...tool, execute }))
    const read = executable.find(t => t.name === 'read_script')!
    const hook = vi.fn(async (id: string) => id === 'denied' ? { block: true as const, reason: 'denied' } : undefined)
    const ids = [...names, 'denied', 'restricted']
    const gate = createLaneApprovalGate({ specs, restoredToolCallIds: ids, hasUserInterface: true })
    const restricted = { ...read, name: 'restricted', replay: 'never' as const,
      executionPolicy: { ...read.executionPolicy, replay: 'never' as const } }
    const drive = vi.fn(async () => {})
    await replayInterruptedToolCalls({
      laneName: 'main', session, history: await openLaneHistoryPage(session),
      interrupted: { ids, unpairedCalls: ids.map(id => ({
        type: 'toolCall', id, name: id === 'denied' ? read.name : id, arguments: {},
      })) },
      executableTools: () => checkedExecutableTools([...executable, restricted]),
      runBeforeToolHook: hook, cancelRestored: gate.cancelRestored, signal: new AbortController().signal,
      publish: vi.fn(), driveOperation: drive,
      flushDeferredNotes: async () => {
        for (const note of gate.drainNotes()) await session.appendCustomEntry(LANE_APPROVAL_NOTE_TYPE, { ...note })
      },
    })
    expect(hook.mock.calls.map(([id]) => id)).toEqual(['read_script', 'denied'])
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith('read_script', {}, expect.any(AbortSignal))
    const results = session.buildSessionContext().messages.filter(m => m.role === 'toolResult')
    expect(results.map(m => m.toolCallId)).toEqual(ids)
    expect(results.filter(m => !m.isError).map(m => m.toolCallId)).toEqual(['read_script'])
    expect(results.find(m => m.toolCallId === 'read_script')?.content).toEqual([{ type: 'text', text: 'fresh' }])
    expect(results.find(m => m.toolCallId === 'denied')?.content).toEqual([{ type: 'text', text: 'denied' }])
    expect(drive).toHaveBeenCalledTimes(1)
    expect(gate.pending()).toBeUndefined()
  } finally { await opened.release() }
  const reopened = await openLaneSession({ projectDir, sessionId: opened.sessionId })
  try {
    const notes = reopened.session.findBranchEntries({ type: 'custom', customType: LANE_APPROVAL_NOTE_TYPE })
    expect(notes.filter(n => n.type === 'custom' && n.data && typeof n.data === 'object'
      && 'toolCallId' in n.data && n.data.toolCallId === 'write_script')).toMatchObject([
      { data: { decision: 'cancelled', cause: 'restart' } },
    ])
  } finally { await reopened.release() }
})

it('重启遇到安全读仍按当前权限裁决，需要确认时直接取消', async () => {
  const gate = createLaneApprovalGate({
    specs: LANE_MODEL_TOOL_CATALOG, restoredToolCallIds: ['read', 'pending'], hasUserInterface: true,
    resolveSubject: request => request.args === 'pending' ? {
      subject: { toolName: request.toolName, capabilityId: 'document.read', effect: 'read',
        effectClass: 'reversible_local', requiresPlanReview: false, destructiveHint: false },
      forceConfirmation: true,
    } : undefined,
  })
  const call = (toolCallId: string) => gate.preflight({ toolCallId, toolName: 'read_script', args: toolCallId }, undefined)
  expect(await call('read')).toMatchObject({ allow: true })
  const pending = call('pending')
  expect(gate.pending()).toBeUndefined()
  expect(await pending).toMatchObject({ allow: false, decision: 'cancelled', cause: 'restart' })
})

it('驱动交给运行时之前就拒绝最终列表中漏标的工具', () => {
  const deps = {
    options: {}, getThinkingLevel: () => 'off', executableTools: () => [{ name: 'unmarked' }],
  } as unknown as Parameters<typeof createLaneHostDrive>[0]
  expect(() => createLaneHostDrive(deps)).toThrow(/executionPolicy.*unmarked/)
})
