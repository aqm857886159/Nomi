// 只把 pi 的条目映到工作台。当前会话和只读历史共用同一套跳行规则、顺序与索引。
import type { FileHandle } from 'node:fs/promises';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { JsonValue, Usage } from '@earendil-works/pi-ai';
import type { SessionEntry, parseSessionEntries } from '@earendil-works/pi-coding-agent';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { convertV4SessionContentToV3, type ParsedLaneSessionHeader } from './laneSessionV4Migration.mjs';

export const LANE_LEAF_POINTER_NOTE = 'nomi.session.leaf';

export function isLeafPointerEntry(entry: SessionEntry): entry is Extract<SessionEntry, { type: 'custom' }> {
  return entry.type === 'custom' && entry.parentId === null && entry.customType === LANE_LEAF_POINTER_NOTE;
}

export function toTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toLaneEntry(entry: SessionEntry, seq: number): LaneEntry {
  const base = {
    id: entry.id,
    parentId: entry.parentId,
    seq,
    timestamp: toTimestampMs(entry.timestamp),
  };
  switch (entry.type) {
    case 'message':
      return { ...base, type: 'message', message: entry.message as AgentMessage };
    case 'custom':
      return { ...base, type: 'custom', customType: entry.customType, ...(entry.data === undefined ? {} : { data: entry.data as JsonValue }) };
    case 'compaction':
      return {
        ...base,
        type: 'compaction',
        summary: entry.summary,
        firstKeptEntryId: entry.firstKeptEntryId,
        tokensBefore: entry.tokensBefore,
        ...(entry.details === undefined ? {} : { details: entry.details as JsonValue }),
        ...(entry.usage ? { usage: entry.usage } : {}),
        ...(entry.fromHook === undefined ? {} : { fromHook: entry.fromHook }),
      };
    case 'branch_summary':
      return {
        ...base,
        type: 'branch_summary',
        fromId: entry.fromId,
        summary: entry.summary,
        ...(entry.details === undefined ? {} : { details: entry.details as JsonValue }),
        ...(entry.usage ? { usage: entry.usage } : {}),
        ...(entry.fromHook === undefined ? {} : { fromHook: entry.fromHook }),
      };
    case 'context_edit':
      return { ...base, type: 'context_edit', targetId: entry.targetId, replacement: entry.replacement };
    case 'model_change':
      return { ...base, type: 'model_change', provider: entry.provider, modelId: entry.modelId };
    case 'thinking_level_change':
      return { ...base, type: 'thinking_level_change', thinkingLevel: entry.thinkingLevel };
    case 'usage':
      return {
        ...base,
        type: 'usage',
        kind: entry.kind,
        provider: entry.provider,
        model: entry.model,
        usage: entry.usage,
        ...(entry.note === undefined ? {} : { note: entry.note }),
      };
    case 'label':
      return { ...base, type: 'label', targetId: entry.targetId, label: entry.label };
    case 'session_info':
      return { ...base, type: 'session_info', ...(entry.name === undefined ? {} : { name: entry.name }) };
    case 'custom_message':
      return {
        ...base,
        type: 'message',
        message: {
          role: 'custom',
          customType: entry.customType,
          content: entry.content,
          display: entry.display,
          ...(entry.details === undefined ? {} : { details: entry.details }),
          timestamp: base.timestamp,
        } as AgentMessage,
      };
  }
}

export interface LaneEntryIndex {
  list: LaneEntry[];
  byId: Map<string, LaneEntry>;
}

function append(index: LaneEntryIndex, row: SessionEntry): void {
  if (isLeafPointerEntry(row)) return;
  const entry = toLaneEntry(row, index.list.length + 1);
  index.list.push(entry);
  index.byId.set(entry.id, entry);
}

export function indexLaneEntries(rows: readonly SessionEntry[] = []): LaneEntryIndex {
  const index: LaneEntryIndex = { list: [], byId: new Map() };
  for (const row of rows) append(index, row);
  return index;
}

function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function addUsage(target: Usage, delta: Usage | undefined): void {
  if (!delta) return;
  target.input += delta.input ?? 0;
  target.output += delta.output ?? 0;
  target.cacheRead += delta.cacheRead ?? 0;
  target.cacheWrite += delta.cacheWrite ?? 0;
  target.totalTokens += delta.totalTokens ?? 0;
  if (delta.cost) {
    target.cost.input += delta.cost.input ?? 0;
    target.cost.output += delta.cost.output ?? 0;
    target.cost.cacheRead += delta.cost.cacheRead ?? 0;
    target.cost.cacheWrite += delta.cost.cacheWrite ?? 0;
    target.cost.total += delta.cost.total ?? 0;
  }
}

export function entryStats(entries: LaneEntryIndex) {
  const usage = emptyUsage();
  let messageCount = 0;
  for (const entry of entries.list) {
    if (entry.type === 'message') {
      messageCount += 1;
      if (entry.message.role === 'assistant') addUsage(usage, entry.message.usage);
    } else if ((entry.type === 'compaction' || entry.type === 'branch_summary') && entry.usage) {
      addUsage(usage, entry.usage);
    } else if (entry.type === 'usage') {
      addUsage(usage, entry.usage);
    }
  }
  return { messageCount, usage };
}

interface HistorySource {
  handle: FileHandle;
  size: bigint;
  header: ParsedLaneSessionHeader;
  name: string;
  signal?: AbortSignal;
}

// 从已核过身份的文件句柄流式读。旧 v4 只在内存还原，不用可能修补磁盘的 SessionManager.open。
export async function readLaneEntries({ handle, size, header, name, signal }: HistorySource, parse: typeof parseSessionEntries) {
  signal?.throwIfAborted();
  const limit = Number(size);
  if (!Number.isSafeInteger(limit) || limit < 1) return undefined;
  const legacy = header.format === 'v4'
    ? convertV4SessionContentToV3(await handle.readFile({ encoding: 'utf8', signal }), name)
    : undefined;
  if (legacy && !legacy.migrated) return undefined;
  const lines = legacy ? legacy.v3Content.split('\n') : handle.readLines({ start: 0, end: limit - 1, autoClose: false });
  const index = indexLaneEntries();
  let first = true;
  for await (const line of lines) {
    signal?.throwIfAborted();
    if (!line.trim()) continue;
    // pi 跳过损坏的行，合计不能悄悄少记一笔。
    const [row] = parse(line);
    if (!row?.id) return undefined;
    if (first) {
      if (row.type !== 'session' || row.id !== header.id) return undefined;
      first = false;
    } else {
      if (row.type === 'session') return undefined;
      append(index, row);
    }
  }
  return first ? undefined : index;
}
