// 只把 pi 的条目映到工作台。当前会话和只读历史共用同一套跳行规则、顺序与索引。
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { JsonValue, Usage } from '@earendil-works/pi-ai';
import type { SessionEntry, parseSessionEntries } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { sameFileIdentity } from '../fileIdentity.js';
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes.js';
import { LANE_IDENTITY_ROOT } from './laneFileSystem.mjs';
import { convertV4SessionContentToV3, parseAnyLaneSessionHeader, type ParsedLaneSessionHeader } from './laneSessionV4Migration.mjs';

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
  let lineCount = 0;
  for await (const line of lines) {
    signal?.throwIfAborted();
    if (++lineCount % 32 === 0) await new Promise<void>(resolve => setImmediate(resolve));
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

const legacySessionId = z.uuid();

function sessionDirSlug(cwd: string): string {
  return `--${cwd.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`;
}

// 只核项目内已枚举到的名字。历史盘符不参与路径拼接，移到另一台机器后仍可核对。
function matchesCostFile(header: ParsedLaneSessionHeader, folder: string, file: string, drive: string): boolean {
  if (!header.cwd.startsWith(LANE_IDENTITY_ROOT) || sessionDirSlug(drive + header.cwd) !== folder) return false;
  if (!drive) return true;
  const name = header.cwd.slice(LANE_IDENTITY_ROOT.length);
  return header.format === 'v4' && header.legacyDrive === drive
    && !!name && !/[/\\:]/.test(name)
    && file === `${header.id}.jsonl`;
}

type ProjectSessionRead =
  | { kind: 'entries'; entries: LaneEntryIndex }
  | { kind: 'incomplete' }
  | { kind: 'skip' };

async function readVerifiedCostSession(
  filePath: string, expected: string, dirName: string, fileName: string, drive: string, seen: Set<string>,
  deps: { readFirstLine(path: string, handle: FileHandle): Promise<string | undefined>; parseSessionEntries: typeof parseSessionEntries },
  options?: { skipActive?: { id: string; lane: string }; signal?: AbortSignal },
): Promise<ProjectSessionRead> {
  const signal = options?.signal;
  const linked = await lstat(filePath, { bigint: true });
  if (!linked.isFile() || linked.nlink !== 1n || await realpath(filePath) !== expected) return { kind: 'incomplete' };
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    if (!sameFileIdentity(linked, before) || !before.isFile() || before.nlink !== 1n) return { kind: 'incomplete' };
    signal?.throwIfAborted();
    const header = parseAnyLaneSessionHeader(await deps.readFirstLine(filePath, handle) ?? '');
    if (!header?.id || header.parentSession || seen.has(header.id)
      || !matchesCostFile(header, dirName, fileName, drive)) return { kind: 'incomplete' };
    seen.add(header.id);
    const name = header.cwd.slice(LANE_IDENTITY_ROOT.length);
    if (options?.skipActive && header.id === options.skipActive.id) {
      return name === options.skipActive.lane ? { kind: 'skip' } : { kind: 'incomplete' };
    }
    const entries = await readLaneEntries({ handle, size: before.size, header, name, signal }, deps.parseSessionEntries);
    const after = entries ? await lstat(filePath, { bigint: true }) : undefined;
    if (!entries || !after || !sameFileIdentity(before, after) || !after.isFile() || after.nlink !== 1n
      || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      return { kind: 'incomplete' };
    }
    return { kind: 'entries', entries };
  } finally {
    await handle.close();
  }
}

/** 逐份安全只读项目内的对话文件（v3/v4 均认、跳过派生副本、校验硬链与读期间变动），读一份让一次事件循环。 */
export async function* readProjectSessionEntries(
  projectDir: string,
  deps: {
    sessionsRoot(dir: string): string;
    readFirstLine(path: string, handle: FileHandle): Promise<string | undefined>;
    loadParser(): Promise<typeof parseSessionEntries>;
  },
  options?: { skipActive?: { id: string; lane: string }; signal?: AbortSignal },
): AsyncGenerator<Exclude<ProjectSessionRead, { kind: 'skip' }>> {
  const root = deps.sessionsRoot(projectDir);
  const seen = new Set<string>();
  const signal = options?.signal;
  try {
    signal?.throwIfAborted();
    const canonical = await realpath(projectDir);
    for (const dirPath of [projectDir, join(projectDir, '.nomi'), root]) {
      const info = await lstat(dirPath).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? undefined : Promise.reject(error)));
      if (!info) return;
      if (!info.isDirectory() || info.isSymbolicLink()) { yield { kind: 'incomplete' }; return; }
    }
    const parse = await deps.loadParser();
    for (const dir of await readdir(root, { withFileTypes: true })) {
      signal?.throwIfAborted();
      const letter = /^--([A-Za-z])--/.exec(dir.name)?.[1];
      const drive = letter ? `${letter}:` : '';
      if (!dir.name.startsWith(sessionDirSlug(drive + LANE_IDENTITY_ROOT).slice(0, -2))) continue;
      if (drive && !dir.name.endsWith('--')) continue;
      if (!dir.isDirectory() || dir.isSymbolicLink()) { yield { kind: 'incomplete' }; continue; }
      const folder = join(root, dir.name);
      for (const file of await readdir(folder, { withFileTypes: true })) {
        if (!file.name.endsWith('.jsonl')) continue;
        if (!file.isFile() || file.isSymbolicLink()
          || (drive && !legacySessionId.safeParse(file.name.slice(0, -'.jsonl'.length)).success)) {
          yield { kind: 'incomplete' }; continue;
        }
        signal?.throwIfAborted();
        try {
          const result = await readVerifiedCostSession(
            join(folder, file.name), join(deps.sessionsRoot(canonical), dir.name, file.name),
            dir.name, file.name, drive, seen, { readFirstLine: deps.readFirstLine, parseSessionEntries: parse }, options,
          );
          if (result.kind !== 'skip') yield result;
        } catch (error) {
          if (signal?.aborted) throw error;
          yield { kind: 'incomplete' };
        }
        await new Promise<void>(resolveYield => setImmediate(resolveYield));
      }
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    yield { kind: 'incomplete' };
  }
}
