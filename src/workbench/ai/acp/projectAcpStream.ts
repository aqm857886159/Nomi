import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { AcpHostEvent } from '../../../../electron/shared/agentHost/acpHostContracts'
import { parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { laneToolTextOf, type ToolCall, type ToolCallStatus, type ToolKind } from '../../../../electron/shared/agentLane/laneContracts'
import { redactResidentSensitiveText } from '../resident/residentToolText'
import type { ToolReceipt, V4ActionFamily, V4FlowItem, V4ToolStatus } from '../v4/agentPanelV4Types'
import { shareFlowItems } from '../v4/useAgentPanelV4Data'

export type AcpStreamState = Readonly<{
  items: readonly V4FlowItem[]
  callsById: Readonly<Record<string, ToolCall>>
  changeIdsByCallId: Readonly<Record<string, string>>
  undoneCallIds: readonly string[]
  seq: number
}>
export type AcpStreamAction =
  | AcpHostEvent
  | Readonly<{ kind: 'user'; text: string }>
  | Readonly<{ kind: 'error'; reason: string; raw?: string }>
  | Readonly<{ kind: 'finalize' }>
  | Readonly<{ kind: 'mark-undone'; toolCallId: string }>
export const EMPTY_ACP_STREAM: AcpStreamState = { items: [], callsById: {}, changeIdsByCallId: {}, undoneCallIds: [], seq: 0 }
const STATUS_MAP: Readonly<Record<ToolCallStatus, V4ToolStatus>> = { pending: 'input-streaming', in_progress: 'input-available', completed: 'output-available', failed: 'output-error' }
const ACTION_MAP: Readonly<Partial<Record<ToolKind, V4ActionFamily>>> = { read: 'search', edit: 'edit', delete: 'edit', move: 'edit', search: 'search', fetch: 'search', execute: 'canvas', think: 'think' }
const CHANGE_ID_RE = /(canvas|timeline):v1:[A-Za-z0-9._:-]+/
const asObj = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

export function extractAcpChangeId(call: ToolCall): string | null {
  if (call.status !== 'completed') return null
  const raw = asObj(call.rawOutput), structured = asObj(raw?.structuredContent)
  const textMatch = CHANGE_ID_RE.exec(laneToolTextOf(call))?.[0]
  for (const candidate of [raw?.changeId, structured?.changeId, textMatch]) {
    if (typeof candidate === 'string' && parseChangeId(candidate)) return candidate.trim()
  }
  return null
}

export function receiptFromAcpToolCall(call: ToolCall, changeId?: string | null, undone = false): ToolReceipt {
  const output = redactResidentSensitiveText(laneToolTextOf(call))
  const resolvedChangeId = changeId !== undefined ? changeId : extractAcpChangeId(call)
  return {
    toolCallId: call.toolCallId, label: redactResidentSensitiveText(call.title || call.name || call.toolCallId),
    action: (call.kind ? ACTION_MAP[call.kind] : undefined) ?? 'write', status: (call.status ? STATUS_MAP[call.status] : undefined) ?? 'input-streaming',
    ...(output ? { output } : {}),
    ...(resolvedChangeId && !undone ? { undoable: true } : {}),
  }
}

const finalizeItems = (items: readonly V4FlowItem[]): readonly V4FlowItem[] =>
  items.map((it) => it.kind === 'thinking' && it.streaming ? { ...it, streaming: false } : it.kind === 'assistant' && it.status === 'streaming' ? { ...it, status: 'complete' } : it)
const mergeToolCall = (prev: ToolCall | undefined, u: ToolCallUpdate): ToolCall => ({
  ...(prev ?? { toolCallId: u.toolCallId, title: u.title ?? u.name ?? u.toolCallId }),
  ...(u.title != null ? { title: u.title } : {}), ...(u.name != null ? { name: u.name } : {}), ...(u.kind != null ? { kind: u.kind } : {}),
  ...(u.status != null ? { status: u.status } : {}), ...(u.content != null ? { content: u.content } : {}), ...(u.locations != null ? { locations: u.locations } : {}),
  ...(u.rawInput !== undefined ? { rawInput: u.rawInput } : {}), ...(u.rawOutput !== undefined ? { rawOutput: u.rawOutput } : {}),
})
const upsertCall = (items: readonly V4FlowItem[], call: ToolCall, changeId: string | null, undone: boolean): readonly V4FlowItem[] => {
  const identity = `acp:call:${call.toolCallId}`, next: V4FlowItem = { identity, kind: 'tool', receipt: receiptFromAcpToolCall(call, changeId, undone) }
  const idx = items.findIndex((it) => it.identity === identity)
  return idx >= 0 ? items.map((it, i) => (i === idx ? next : it)) : [...finalizeItems(items), next]
}

export function reduceAcpStream(state: AcpStreamState, action: AcpStreamAction, thinkingLabel = ''): AcpStreamState {
  const commit = (next: readonly V4FlowItem[], callsById = state.callsById, seq = state.seq, changeIdsByCallId = state.changeIdsByCallId, undoneCallIds = state.undoneCallIds): AcpStreamState => {
    const items = shareFlowItems(state.items, next)
    return items === state.items && callsById === state.callsById && seq === state.seq && changeIdsByCallId === state.changeIdsByCallId && undoneCallIds === state.undoneCallIds
      ? state
      : { items, callsById, changeIdsByCallId, undoneCallIds, seq }
  }
  const last = state.items[state.items.length - 1]
  if (action.kind === 'mark-undone') {
    if (state.undoneCallIds.includes(action.toolCallId)) return state
    const identity = `acp:call:${action.toolCallId}`
    const items = state.items.map((it) => it.identity === identity && it.kind === 'tool' && it.receipt.undoable
      ? { ...it, receipt: { ...it.receipt, undoable: false } }
      : it)
    return commit(items, state.callsById, state.seq, state.changeIdsByCallId, [...state.undoneCallIds, action.toolCallId])
  }
  if (action.kind === 'finalize') return commit(finalizeItems(state.items))
  if (action.kind === 'user') return commit([...finalizeItems(state.items), { identity: `acp:u:${state.seq}`, kind: 'user', text: action.text }], state.callsById, state.seq + 1)
  if (action.kind === 'user-chunk') return last?.kind === 'user' && last.identity?.startsWith('acp:ur:')
    ? commit([...state.items.slice(0, -1), { ...last, text: `${last.text}${action.text}` }])
    : commit([...finalizeItems(state.items), { identity: `acp:ur:${state.seq}`, kind: 'user', text: action.text }], state.callsById, state.seq + 1)
  if (action.kind === 'error') {
    const raw = action.raw ? redactResidentSensitiveText(action.raw) : undefined
    return commit([...finalizeItems(state.items), { identity: `acp:err:${state.seq}`, kind: 'error', reason: redactResidentSensitiveText(action.reason), ...(raw ? { raw } : {}) }], state.callsById, state.seq + 1)
  }
  if (action.kind === 'thought-chunk') return last?.kind === 'thinking' && last.streaming
    ? commit([...state.items.slice(0, -1), { ...last, text: `${last.text ?? ''}${action.text}` }])
    : commit([...state.items, { identity: `acp:t:${state.seq}`, kind: 'thinking', label: thinkingLabel, meta: '', text: action.text, streaming: true }], state.callsById, state.seq + 1)
  if (action.kind === 'message-chunk') return last?.kind === 'assistant' && last.status === 'streaming'
    ? commit([...state.items.slice(0, -1), { ...last, text: `${last.text}${action.text}` }])
    : commit([...finalizeItems(state.items), { identity: `acp:a:${state.seq}`, kind: 'assistant', text: action.text, status: 'streaming' }], state.callsById, state.seq + 1)
  if (action.kind === 'tool-call' || action.kind === 'tool-call-update') {
    const call = action.kind === 'tool-call' ? action.call : mergeToolCall(state.callsById[action.update.toolCallId], action.update)
    const changeId = call.status === 'completed' ? (extractAcpChangeId(call) ?? state.changeIdsByCallId[call.toolCallId] ?? null) : null
    const nextChangeIds = changeId && state.changeIdsByCallId[call.toolCallId] !== changeId ? { ...state.changeIdsByCallId, [call.toolCallId]: changeId } : state.changeIdsByCallId
    return commit(upsertCall(state.items, call, changeId, state.undoneCallIds.includes(call.toolCallId)), { ...state.callsById, [call.toolCallId]: call }, state.seq, nextChangeIds)
  }
  if (action.kind === 'state' && (action.state === 'disconnected' || action.state === 'error' || action.state === 'closed')) {
    const ended = finalizeItems(state.items)
    return action.error ? commit([...ended, { identity: `acp:err:${state.seq}`, kind: 'error', reason: redactResidentSensitiveText(action.error) }], state.callsById, state.seq + 1) : commit(ended)
  }
  return state
}
