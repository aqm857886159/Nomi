import { describe, expect, it } from 'vitest'
import { EMPTY_ACP_STREAM, receiptFromAcpToolCall, reduceAcpStream } from './projectAcpStream'

describe('projectAcpStream', () => {
  it('coalesces thought-chunk and finalizes it when message-chunk arrives, preserving row identity', () => {
    const s0 = reduceAcpStream(EMPTY_ACP_STREAM, { kind: 'user', text: 'Plan shot 1' })
    const s1 = reduceAcpStream(s0, { kind: 'thought-chunk', agentId: 'codex', text: 'Inspect ' }, 'Thinking…')
    const s2 = reduceAcpStream(s1, { kind: 'thought-chunk', agentId: 'codex', text: 'timeline clips' }, 'Thinking…')
    expect(s2.items).toHaveLength(2)
    expect(s2.items[0]).toBe(s1.items[0])
    expect(s2.items[1]).toMatchObject({ identity: 'acp:t:1', kind: 'thinking', label: 'Thinking…', text: 'Inspect timeline clips', streaming: true })

    const s3 = reduceAcpStream(s2, { kind: 'message-chunk', agentId: 'codex', text: 'Shot 1 ' }, 'Thinking…')
    const s4 = reduceAcpStream(s3, { kind: 'message-chunk', agentId: 'codex', text: 'ready.' }, 'Thinking…')
    expect(s4.items).toHaveLength(3)
    expect(s4.items[0]).toBe(s0.items[0])
    expect(s4.items[1]).toBe(s3.items[1])
    expect(s4.items[1]).toMatchObject({ kind: 'thinking', streaming: false, text: 'Inspect timeline clips' })
    expect(s4.items[2]).toMatchObject({ identity: 'acp:a:2', kind: 'assistant', text: 'Shot 1 ready.', status: 'streaming' })

    const s5 = reduceAcpStream(s4, { kind: 'finalize' })
    expect(s5.items[0]).toBe(s0.items[0])
    expect(s5.items[1]).toBe(s3.items[1])
    expect(s5.items[2]).toMatchObject({ identity: 'acp:a:2', kind: 'assistant', status: 'complete' })
  })

  it('merges partial tool-call-update onto existing ToolCall preserving title, kind, and rawInput', () => {
    const s0 = reduceAcpStream(EMPTY_ACP_STREAM, { kind: 'user', text: 'List assets' })
    const s1 = reduceAcpStream(s0, {
      kind: 'tool-call',
      agentId: 'codex',
      call: { toolCallId: 'tc-1', title: 'Read assets', name: 'read_assets', kind: 'read', status: 'in_progress', rawInput: { dir: './assets' } },
    })
    expect(s1.items[1]).toMatchObject({
      identity: 'acp:call:tc-1',
      kind: 'tool',
      receipt: { toolCallId: 'tc-1', label: 'Read assets', action: 'search', status: 'input-available' },
    })

    const s2 = reduceAcpStream(s1, {
      kind: 'tool-call-update',
      agentId: 'codex',
      update: {
        toolCallId: 'tc-1',
        status: 'completed',
        title: null,
        content: [{ type: 'content', content: { type: 'text', text: 'Found 3 clips' } }],
      },
    })
    expect(s2.items[0]).toBe(s0.items[0])
    expect(s2.callsById['tc-1']).toMatchObject({
      toolCallId: 'tc-1',
      title: 'Read assets',
      kind: 'read',
      status: 'completed',
      rawInput: { dir: './assets' },
    })
    expect(s2.items[1]).toMatchObject({
      identity: 'acp:call:tc-1',
      kind: 'tool',
      receipt: { toolCallId: 'tc-1', label: 'Read assets', action: 'search', status: 'output-available', output: 'Found 3 clips' },
    })
  })

  it('maps all ToolCall statuses and kinds and redacts sensitive output text', () => {
    expect(receiptFromAcpToolCall({ toolCallId: 'a', title: 'Pending' })).toMatchObject({ action: 'write', status: 'input-streaming' })
    expect(receiptFromAcpToolCall({ toolCallId: 'b', title: 'Edit', kind: 'edit', status: 'pending' })).toMatchObject({ action: 'edit', status: 'input-streaming' })
    expect(receiptFromAcpToolCall({ toolCallId: 'c', title: 'Run', kind: 'execute', status: 'in_progress' })).toMatchObject({ action: 'canvas', status: 'input-available' })
    expect(receiptFromAcpToolCall({ toolCallId: 'd', title: 'Think', kind: 'think', status: 'completed' })).toMatchObject({ action: 'think', status: 'output-available' })

    const failed = receiptFromAcpToolCall({
      toolCallId: 'e',
      title: 'Fetch',
      kind: 'fetch',
      status: 'failed',
      content: [{ type: 'content', content: { type: 'text', text: 'Authorization: Bearer sk-1234567890abcdefghij' } }],
    })
    expect(failed.action).toBe('search')
    expect(failed.status).toBe('output-error')
    expect(failed.output).toContain('[redacted]')
    expect(failed.output).not.toContain('sk-1234567890abcdefghij')
  })

  it('finalizes streaming items and appends error row on disconnected state or error action', () => {
    const s0 = reduceAcpStream(EMPTY_ACP_STREAM, { kind: 'message-chunk', agentId: 'codex', text: 'Working…' })
    const s1 = reduceAcpStream(s0, { kind: 'state', agentId: 'codex', state: 'disconnected', sessionId: null, error: 'Process exited' })
    expect(s1.items[0]).toMatchObject({ kind: 'assistant', status: 'complete', text: 'Working…' })
    expect(s1.items[1]).toMatchObject({ identity: 'acp:err:1', kind: 'error', reason: 'Process exited' })

    const s2 = reduceAcpStream(s1, { kind: 'state', agentId: 'codex', state: 'closed', sessionId: null })
    expect(s2).toBe(s1)
  })

  it('extracts validated changeId only on completed calls and clears undoable on mark-undone', () => {
    const running = reduceAcpStream(EMPTY_ACP_STREAM, {
      kind: 'tool-call', agentId: 'codex',
      call: { toolCallId: 'c1', title: 'Edit canvas', kind: 'edit', status: 'in_progress', rawOutput: { changeId: 'canvas:v1:prop-1' } },
    })
    expect(running.changeIdsByCallId).toEqual({})
    expect(running.items[0]).toMatchObject({ kind: 'tool', receipt: { toolCallId: 'c1' } })
    expect((running.items[0] as { receipt: { undoable?: boolean } }).receipt.undoable).toBeUndefined()

    const s1 = reduceAcpStream(running, {
      kind: 'tool-call-update', agentId: 'codex',
      update: { toolCallId: 'c1', status: 'completed', rawOutput: { changeId: 'canvas:v1:prop-1' } },
    })
    const s2 = reduceAcpStream(s1, {
      kind: 'tool-call', agentId: 'codex',
      call: { toolCallId: 'c2', title: 'Edit timeline', kind: 'edit', status: 'completed', rawOutput: { structuredContent: { changeId: 'timeline:v1:tl-2' } } },
    })
    const s3 = reduceAcpStream(s2, {
      kind: 'tool-call', agentId: 'codex',
      call: { toolCallId: 'c3', title: 'Text receipt', kind: 'edit', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'Applied canvas:v1:prop-3' } }] },
    })
    const s4 = reduceAcpStream(s3, {
      kind: 'tool-call', agentId: 'codex',
      call: { toolCallId: 'c4', title: 'Invalid', kind: 'edit', status: 'completed', rawOutput: { changeId: 'document:v1:nope' } },
    })
    expect(s4.changeIdsByCallId).toEqual({ c1: 'canvas:v1:prop-1', c2: 'timeline:v1:tl-2', c3: 'canvas:v1:prop-3' })
    expect(s4.items[0]).toMatchObject({ receipt: { undoable: true } })
    expect(s4.items[3]).toMatchObject({ receipt: { toolCallId: 'c4' } })
    expect((s4.items[3] as { receipt: { undoable?: boolean } }).receipt.undoable).toBeUndefined()

    const undone = reduceAcpStream(s4, { kind: 'mark-undone', toolCallId: 'c1' })
    expect(undone.undoneCallIds).toEqual(['c1'])
    expect(undone.items[0]).toMatchObject({ receipt: { toolCallId: 'c1', undoable: false } })
    expect(reduceAcpStream(undone, { kind: 'mark-undone', toolCallId: 'c1' })).toBe(undone)
  })

  it('coalesces replayed user-chunk items and preserves raw error text', () => {
    const s0 = reduceAcpStream(EMPTY_ACP_STREAM, { kind: 'user-chunk', agentId: 'codex', text: 'Hello ' })
    const s1 = reduceAcpStream(s0, { kind: 'user-chunk', agentId: 'codex', text: 'Codex' })
    expect(s1.items).toEqual([{ identity: 'acp:ur:0', kind: 'user', text: 'Hello Codex' }])
    const s2 = reduceAcpStream(s1, { kind: 'error', reason: 'Stopped', raw: 'exit code 1' })
    expect(s2.items[1]).toEqual({ identity: 'acp:err:1', kind: 'error', reason: 'Stopped', raw: 'exit code 1' })
  })
})
