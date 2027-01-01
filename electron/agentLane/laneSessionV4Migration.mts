// Agent lane · 存量 `0.85.1` `JsonlSessionRepo` v4 单向无损升级至 `SessionManager` v3（★1c）
//
// 起因：`pi 0.85.1` 的 `pi-agent-core` 用 `JsonlSessionRepo` 写出 v4 事务格式
// （首行 `{"v":4,"kind":"header",...}`，后续每行一条或多条 `{seq,kind:"entry"|"usage"|"value"|"list",...}`）；
// `pi 1.7.0` 删除了 `pi-agent-core/harness`，正式主干统一在 `pi-coding-agent` 的 `SessionManager` v3
// （首行 `{"type":"session","version":3,"id":...,"timestamp":...,"cwd":...}`，后续每行一条 `SessionEntry`）。
// 上游 `SessionManager` 只内置了 v1→v2→v3 迁移，未内置 v4→v3 读取器。
//
// 本模块做三件干净的事：
//   1. `parseAnyLaneSessionHeader(line)`：零重型依赖读取第一行表头（v3 与 v4 都认），供打开项目时的对话列表扫描使用；
//   2. `convertV4SessionContentToV3(content, laneName)`：完整重放全部已提交 v4 事务（容忍无换行崩溃残尾与无换行纯表头），
//      按真实 `0.85.1` `pi.branch.tip` 命名空间定位当前对话主链 tip，严格把根级 detached 轨迹笔记（`nomi.trace` /
//      `nomi.ui.trace`）与主对话叶节点解耦，并以父先于子的拓扑顺序输出 `SessionManager` v3 内容；
//   3. `upgradeV4SessionFileIfNeeded(filePath, laneName)`：活动会话打开时原子替换成标准 `SessionManager` v3 文件并收紧 `0o600`。
import { isUtf8 } from 'node:buffer';
import { LANE_INPUT_TYPE } from '../shared/agentLane/laneInputMessage.js';
import { randomUUID } from 'node:crypto';
import { readPrivateLaneBytes, replacePrivateLaneFile } from './laneFileSystem.mjs';
import { LANE_TRACE_REDACTIONS_NOTE, traceRedactionsMatch } from './laneTraceRedaction.mjs';

export const LANE_TRACE_CUSTOM_TYPES: ReadonlySet<string> = new Set([
  'nomi.ui.trace',
  LANE_TRACE_REDACTIONS_NOTE,
  'nomi.ui.trace.redactions',
  'nomi.trace',
  'nomi.trace-redactions',
  'nomi.trace.redactions',
]);

const TRACE_REDACTION_CUSTOM_TYPES: ReadonlySet<string> = new Set([
  LANE_TRACE_REDACTIONS_NOTE,
  'nomi.ui.trace.redactions',
  'nomi.trace-redactions',
  'nomi.trace.redactions',
]);

const LEAF_POINTER_CUSTOM_TYPE = 'nomi.session.leaf';

export interface ParsedLaneSessionHeader {
  readonly format: 'v3' | 'v4';
  readonly id: string;
  readonly cwd: string;
  /** 旧 Windows 目录的身份片段，只用于核对表头，不作为盘上地址。 */
  readonly legacyDrive?: string;
  readonly createdAt: number;
  readonly parentSession?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoTimestamp(value: unknown, fallbackMs: number): string {
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return new Date(Date.parse(value)).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return new Date(value).toISOString();
  }
  return new Date(fallbackMs).toISOString();
}

function normalizeLaneHeaderCwd(rawCwd: string) {
  const forward = rawCwd.replace(/\\/g, '/');
  const cwd = forward.replace(/^[A-Za-z]:(?=\/nomi-lane\/)/, '');
  return cwd === forward ? { cwd } : { cwd, legacyDrive: forward.slice(0, 2) };
}

export function parseAnyLaneSessionHeader(line: string): ParsedLaneSessionHeader | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  if (
    parsed.type === 'session'
    && (parsed.version === undefined || (typeof parsed.version === 'number' && parsed.version <= 3))
    && typeof parsed.id === 'string'
    && typeof parsed.cwd === 'string'
    && typeof parsed.timestamp === 'string'
  ) {
    const createdAt = Date.parse(parsed.timestamp);
    if (!Number.isFinite(createdAt)) return undefined;
    return {
      format: 'v3',
      id: parsed.id,
      ...normalizeLaneHeaderCwd(parsed.cwd),
      createdAt,
      ...(typeof parsed.parentSession === 'string' ? { parentSession: parsed.parentSession } : {}),
    };
  }
  if (
    parsed.kind === 'header'
    && parsed.v === 4
    && typeof parsed.id === 'string'
    && typeof parsed.cwd === 'string'
    && typeof parsed.createdAt === 'number'
    && Number.isSafeInteger(parsed.createdAt)
    && parsed.createdAt >= 0
  ) {
    return {
      format: 'v4',
      id: parsed.id,
      ...normalizeLaneHeaderCwd(parsed.cwd),
      createdAt: parsed.createdAt,
      ...(typeof parsed.parentSessionId === 'string'
        ? { parentSession: parsed.parentSessionId }
        : typeof parsed.legacyParentSessionPath === 'string'
          ? { parentSession: parsed.legacyParentSessionPath }
          : {}),
    };
  }
  return undefined;
}

export function decodeLaneSession(bytes: Buffer) {
  const raw = bytes.toString('utf8');
  const end = raw.indexOf('\n');
  const header = parseAnyLaneSessionHeader(raw.slice(0, end < 0 ? raw.length : end).replace(/\r$/, ''));
  if (header?.format === 'v4' && raw.includes('\uFFFD')) {
    // An interrupted final character is allowed only in the uncommitted tail.
    const last = bytes.lastIndexOf(10);
    if (!isUtf8(last < 0 ? bytes : bytes.subarray(0, last))) throw damagedSession();
  }
  return { raw, header };
}

function splitCompleteLines(content: string): string[] {
  if (content.endsWith('\n')) {
    return content.slice(0, -1).split('\n').map((line) => line.replace(/\r$/, ''));
  }
  const lastNewline = content.lastIndexOf('\n');
  if (lastNewline === -1) {
    const trimmed = content.replace(/\r$/, '');
    return parseAnyLaneSessionHeader(trimmed)?.format === 'v4' ? [trimmed] : [];
  }
  return content.slice(0, lastNewline).split('\n').map((line) => line.replace(/\r$/, ''));
}

interface V4EntryRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly timestamp: number;
  readonly type: string;
  readonly raw: Record<string, unknown>;
}

function isTraceRedactionRow(row: V4EntryRow): boolean {
  return (
    row.type === 'custom'
    && typeof row.raw.customType === 'string'
    && TRACE_REDACTION_CUSTOM_TYPES.has(row.raw.customType)
  );
}

function isDetachedMetadataRow(row: V4EntryRow): boolean {
  if (row.type !== 'custom' || row.parentId !== null) return false;
  const customType = typeof row.raw.customType === 'string' ? row.raw.customType : '';
  return LANE_TRACE_CUSTOM_TYPES.has(customType) || customType === LEAF_POINTER_CUSTOM_TYPE;
}

function convertV4EntryToV3(row: V4EntryRow, fallbackMs: number): Record<string, unknown> | undefined {
  const timestamp = toIsoTimestamp(row.timestamp, fallbackMs);
  const base = { id: row.id, parentId: row.parentId, timestamp };
  switch (row.type) {
    case 'message': {
      const { message } = row.raw;
      if (!isRecord(message) || typeof message.role !== 'string') return undefined;
      if (message.role === LANE_INPUT_TYPE && (typeof message.content !== 'string' || !isRecord(message.context))) return undefined;
      if (message.role === 'assistant' || message.role === 'toolResult' || message.role === 'user') {
        if (!(message.role === 'user' && typeof message.content === 'string')
          && !(Array.isArray(message.content) && message.content.every(isRecord))) return undefined;
      }
      return { ...base, type: 'message', message };
    }
    case 'custom':
      return typeof row.raw.customType === 'string'
        ? { ...base, type: 'custom', customType: row.raw.customType, ...(row.raw.data === undefined ? {} : { data: row.raw.data }) }
        : undefined;
    case 'compaction':
      return typeof row.raw.summary === 'string'
        ? {
            ...base,
            type: 'compaction',
            summary: row.raw.summary,
            firstKeptEntryId: typeof row.raw.firstKeptEntryId === 'string' ? row.raw.firstKeptEntryId : row.id,
            tokensBefore: typeof row.raw.tokensBefore === 'number' && Number.isFinite(row.raw.tokensBefore) ? row.raw.tokensBefore : 0,
            ...(row.raw.details === undefined ? {} : { details: row.raw.details }),
            ...(isRecord(row.raw.usage) ? { usage: row.raw.usage } : {}),
            ...(typeof row.raw.fromHook === 'boolean' ? { fromHook: row.raw.fromHook } : {}),
          }
        : undefined;
    case 'branch_summary':
      return typeof row.raw.summary === 'string' && typeof row.raw.fromId === 'string'
        ? {
            ...base,
            type: 'branch_summary',
            fromId: row.raw.fromId,
            summary: row.raw.summary,
            ...(row.raw.details === undefined ? {} : { details: row.raw.details }),
            ...(isRecord(row.raw.usage) ? { usage: row.raw.usage } : {}),
          }
        : undefined;
    case 'model_change':
      return typeof row.raw.provider === 'string' && typeof row.raw.modelId === 'string'
        ? { ...base, type: 'model_change', provider: row.raw.provider, modelId: row.raw.modelId }
        : undefined;
    case 'thinking_level_change':
      return typeof row.raw.thinkingLevel === 'string'
        ? { ...base, type: 'thinking_level_change', thinkingLevel: row.raw.thinkingLevel }
        : undefined;
    default:
      return undefined;
  }
}

function damagedSession(): Error {
  return new Error('agent_lane_conversation_damaged');
}

export function convertV4SessionContentToV3(content: string, laneName?: string): { migrated: false } | { migrated: true; v3Content: string } {
  const lines = splitCompleteLines(content);
  if (lines.length === 0) return { migrated: false };
  const header = parseAnyLaneSessionHeader(lines[0]!);
  if (!header || header.format !== 'v4') return { migrated: false };

  const validById = new Map<string, V4EntryRow>();
  const usageIds = new Set<string>();
  const scalarValues = new Map<string, unknown>();
  const branchTips = new Map<string, string | null>();
  const legacyBranchTips = new Map<string, string | null>();
  const adjustmentUsages: Array<{ id: string; timestamp: number; usage: Record<string, unknown> }> = [];

  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // splitCompleteLines has already removed the only uncommitted crash tail.
      // Dropping a committed write could discard an answer or its redaction note.
      throw damagedSession();
    }
    const writes = Array.isArray(parsed) ? parsed : [parsed];
    for (const write of writes) {
      if (!isRecord(write)) throw damagedSession();
      if (write.kind === 'entry') {
        const entry = isRecord(write.entry) ? write.entry : write;
        const { id, type, parentId } = entry;
        if (typeof id !== 'string' || !id || validById.has(id) || usageIds.has(id) || typeof type !== 'string'
          || (parentId !== null && (typeof parentId !== 'string' || !validById.has(parentId)))) {
          throw damagedSession();
        }
        if (type === 'custom' && entry.customType === LANE_TRACE_REDACTIONS_NOTE) {
          // v4 wrote detached redactions. A child note could move before its target when we reorder side branches.
          if (parentId !== null || !traceRedactionsMatch(entry.data, (target) => {
            const prior = validById.get(target);
            return prior && !isTraceRedactionRow(prior) ? prior.raw : undefined;
          })) throw damagedSession();
        }
        validById.set(id, {
          id, type, parentId, raw: entry,
          timestamp: typeof entry.timestamp === 'number' ? entry.timestamp : header.createdAt,
        });
      } else if (write.kind === 'value' && typeof write.key === 'string') {
        let namespace: string | undefined;
        let itemKey: string | undefined;
        if (typeof write.namespace === 'string') {
          namespace = write.namespace;
          itemKey = write.key;
        } else {
          const colon = write.key.lastIndexOf(':');
          if (colon > 0) {
            namespace = write.key.slice(0, colon);
            itemKey = write.key.slice(colon + 1);
          }
        }
        const op = typeof write.op === 'string' ? write.op : typeof write.action === 'string' ? write.action : undefined;
        if (op !== 'delete' && op !== 'set') throw damagedSession();
        if (namespace && itemKey !== undefined) {
          const composite = `${namespace}\u0000${itemKey}`;
          if (op === 'delete') scalarValues.delete(composite);
          else if (op === 'set') scalarValues.set(composite, write.value);

          const tipMap = namespace === 'pi.branch.tip'
            ? branchTips
            : namespace === 'pi.session.branch'
              ? legacyBranchTips
              : undefined;
          if (tipMap) {
            if (op === 'delete') {
              tipMap.delete(itemKey);
              tipMap.set(itemKey, null);
            } else if (op === 'set') {
              tipMap.delete(itemKey);
              if (write.value !== null && typeof write.value !== 'string') throw damagedSession();
              tipMap.set(itemKey, write.value);
            }
          }
        }
      } else if (write.kind === 'usage') {
        if (typeof write.id !== 'string' || !write.id || validById.has(write.id) || usageIds.has(write.id)) throw damagedSession();
        usageIds.add(write.id);
        if (write.adjustment !== true) continue;
        if (!isRecord(write.usage)) throw damagedSession();
        adjustmentUsages.push({
          id: write.id,
          timestamp: typeof write.timestamp === 'number' ? write.timestamp : header.createdAt,
          usage: write.usage,
        });
      } else if (write.kind !== 'list' || (write.op !== 'append' && write.op !== 'delete')) {
        throw damagedSession();
      }
    }
  }

  const validRows = [...validById.values()];
  for (const tips of [branchTips, legacyBranchTips]) {
    for (const id of tips.values()) {
      if (id !== null && !validById.has(id)) throw damagedSession();
    }
  }

  // Resolve target branch tip from authentic 0.85.1 `pi.branch.tip` first, then defensive `pi.session.branch`,
  // and finally last non-detached conversation entry. Detached trace rows (`parentId: null`) NEVER become tip.
  let resolvedTipId: string | null | undefined;
  const pickFromMap = (map: Map<string, string | null>, targetLane?: string): string | null | undefined => {
    if (targetLane !== undefined && map.has(targetLane)) {
      const val = map.get(targetLane);
      if (val === null) return null;
      if (typeof val === 'string' && validById.has(val)) return val;
    }
    return undefined;
  };
  const pickAnyFromMap = (map: Map<string, string | null>): string | undefined => {
    const values = [...map.values()];
    for (let i = values.length - 1; i >= 0; i -= 1) {
      const val = values[i];
      if (typeof val === 'string' && validById.has(val)) return val;
    }
    return undefined;
  };

  resolvedTipId = pickFromMap(branchTips, laneName);
  if (resolvedTipId === undefined) resolvedTipId = pickFromMap(legacyBranchTips, laneName);
  if (resolvedTipId === undefined) resolvedTipId = pickAnyFromMap(branchTips);
  if (resolvedTipId === undefined) resolvedTipId = pickAnyFromMap(legacyBranchTips);
  if (resolvedTipId === undefined) {
    for (let i = validRows.length - 1; i >= 0; i -= 1) {
      const candidate = validRows[i]!;
      if (!isDetachedMetadataRow(candidate)) {
        resolvedTipId = candidate.id;
        break;
      }
    }
    resolvedTipId ??= null;
  }

  const activeChain: V4EntryRow[] = [];
  const activeSet = new Set<string>();
  let cursor = resolvedTipId ? validById.get(resolvedTipId) : undefined;
  while (cursor && !activeSet.has(cursor.id)) {
    activeChain.push(cursor);
    activeSet.add(cursor.id);
    cursor = cursor.parentId ? validById.get(cursor.parentId) : undefined;
  }
  activeChain.reverse();

  // Build parent->children adjacency for non-active rows so every parent is emitted before its child,
  // while keeping the active conversation chain at the end of the v3 JSONL file.
  // Trace redaction notes (`nomi.ui.trace-redactions`) MUST stay after every target entry (`target.seq < note.seq`),
  // so they are held out of `rootNonActive` and emitted last in original append order.
  const rootNonActive: V4EntryRow[] = [];
  const trailingRedactionRows: V4EntryRow[] = [];
  const nonActiveChildren = new Map<string, V4EntryRow[]>();
  for (const row of validRows) {
    if (activeSet.has(row.id)) continue;
    if (isTraceRedactionRow(row) && row.parentId === null) {
      trailingRedactionRows.push(row);
      continue;
    }
    if (row.parentId === null) {
      rootNonActive.push(row);
    } else {
      const list = nonActiveChildren.get(row.parentId) ?? [];
      list.push(row);
      nonActiveChildren.set(row.parentId, list);
    }
  }

  const v3Records: Record<string, unknown>[] = [
    {
      type: 'session',
      version: 3,
      id: header.id,
      timestamp: toIsoTimestamp(header.createdAt, header.createdAt),
      cwd: header.cwd,
      ...(header.parentSession ? { parentSession: header.parentSession } : {}),
    },
  ];

  const emittedIds = new Set<string>();
  const emitRecord = (row: V4EntryRow): void => {
    const converted = convertV4EntryToV3(row, header.createdAt);
    if (!converted || (row.parentId !== null && !emittedIds.has(row.parentId))) {
      throw damagedSession();
    }
    emittedIds.add(row.id);
    v3Records.push(converted);
  };
  const emitNonActiveSubtree = (row: V4EntryRow): void => {
    if (emittedIds.has(row.id)) return;
    emitRecord(row);
    for (const child of nonActiveChildren.get(row.id) ?? []) {
      emitNonActiveSubtree(child);
    }
  };

  // 1) Detached root trace entries and separate root branches come first (`parentId: null`).
  for (const rootRow of rootNonActive) {
    emitNonActiveSubtree(rootRow);
  }

  // 2) Active root->tip chain, emitting non-active side subtrees immediately after their branching ancestor.
  const activeTipId = activeChain.at(-1)?.id ?? null;
  const trailingTipSideBranches: V4EntryRow[] = [];
  for (const activeRow of activeChain) {
    emitRecord(activeRow);
    const sideChildren = nonActiveChildren.get(activeRow.id) ?? [];
    if (activeRow.id === activeTipId) {
      trailingTipSideBranches.push(...sideChildren);
    } else {
      for (const sideChild of sideChildren) emitNonActiveSubtree(sideChild);
    }
  }
  for (const sideChild of trailingTipSideBranches) {
    emitNonActiveSubtree(sideChild);
  }
  // An unreachable subtree has a missing parent or a cycle. Never turn it into another root.
  if (emittedIds.size + trailingRedactionRows.length !== validRows.length) {
    throw damagedSession();
  }

  // Strictly anchor synthesized usage/config entries onto the active conversation tip, NEVER detached trace rows.
  let leafParentId: string | null = activeTipId;

  for (const adjustment of adjustmentUsages) {
    v3Records.push({
      type: 'usage',
      id: adjustment.id,
      parentId: leafParentId,
      timestamp: toIsoTimestamp(adjustment.timestamp, header.createdAt),
      kind: 'v4_import_adjustment',
      provider: 'legacy',
      model: 'legacy',
      usage: adjustment.usage,
    });
    leafParentId = adjustment.id;
  }

  let rawConfig: unknown = laneName !== undefined ? scalarValues.get(`pi.lane.config\u0000${laneName}`) : undefined;
  if (rawConfig === undefined) {
    for (const [key, value] of [...scalarValues.entries()].reverse()) {
      if (key.startsWith('pi.lane.config\u0000')) {
        rawConfig = value;
        break;
      }
    }
  }
  if (isRecord(rawConfig)) {
    let chainModel: { provider: string; modelId: string } | undefined;
    let chainThinking = 'off';
    for (const activeRow of activeChain) {
      if (activeRow.type === 'model_change' && typeof activeRow.raw.provider === 'string' && typeof activeRow.raw.modelId === 'string') {
        chainModel = { provider: activeRow.raw.provider, modelId: activeRow.raw.modelId };
      } else if (activeRow.type === 'message' && isRecord(activeRow.raw.message) && activeRow.raw.message.role === 'assistant'
        && typeof activeRow.raw.message.provider === 'string' && typeof activeRow.raw.message.model === 'string') {
        chainModel = { provider: activeRow.raw.message.provider, modelId: activeRow.raw.message.model };
      } else if (activeRow.type === 'thinking_level_change' && typeof activeRow.raw.thinkingLevel === 'string') {
        chainThinking = activeRow.raw.thinkingLevel;
      }
    }
    if (
      isRecord(rawConfig.model)
      && typeof rawConfig.model.provider === 'string'
      && typeof rawConfig.model.modelId === 'string'
      && rawConfig.model.provider
      && rawConfig.model.modelId
      && (chainModel?.provider !== rawConfig.model.provider || chainModel?.modelId !== rawConfig.model.modelId)
    ) {
      const id = `cfg-m-${randomUUID().slice(0, 8)}`;
      v3Records.push({
        type: 'model_change',
        id,
        parentId: leafParentId,
        timestamp: toIsoTimestamp(header.createdAt, header.createdAt),
        provider: rawConfig.model.provider,
        modelId: rawConfig.model.modelId,
      });
      leafParentId = id;
    }
    if (
      typeof rawConfig.thinkingLevel === 'string'
      && rawConfig.thinkingLevel !== chainThinking
    ) {
      const id = `cfg-t-${randomUUID().slice(0, 8)}`;
      v3Records.push({
        type: 'thinking_level_change',
        id,
        parentId: leafParentId,
        timestamp: toIsoTimestamp(header.createdAt, header.createdAt),
        thinkingLevel: rawConfig.thinkingLevel,
      });
      leafParentId = id;
    }
    if (Array.isArray(rawConfig.activeToolNames)) {
      const names = rawConfig.activeToolNames.filter((n): n is string => typeof n === 'string');
      const id = `cfg-tools-${randomUUID().slice(0, 8)}`;
      v3Records.push({
        type: 'custom',
        id,
        parentId: leafParentId,
        timestamp: toIsoTimestamp(header.createdAt, header.createdAt),
        customType: 'nomi.ui.active-tools',
        data: { names },
      });
      leafParentId = id;
    }
  }

  // Emit trace redaction notes AFTER every conversation, side-branch, and config entry so `target.seq < note.seq`
  // holds unconditionally for `applyTraceRedactions`. Chain onto `leafParentId` when a conversation branch exists
  // so raw `SessionManager.open` retains the full active branch while keeping parent-before-child JSONL order.
  for (const redactionRow of trailingRedactionRows) {
    if (emittedIds.has(redactionRow.id)) continue;
    emittedIds.add(redactionRow.id);
    const converted = convertV4EntryToV3(redactionRow, header.createdAt);
    if (!converted) throw damagedSession();
    converted.parentId = leafParentId;
    v3Records.push(converted);
    if (leafParentId !== null) {
      leafParentId = redactionRow.id;
    }
  }

  let lastNonDetachedId: string | null = null;
  for (let i = v3Records.length - 1; i >= 1; i -= 1) {
    const rec = v3Records[i]!;
    if (
      rec.type === 'custom'
      && rec.parentId === null
      && typeof rec.customType === 'string'
      && (LANE_TRACE_CUSTOM_TYPES.has(rec.customType) || rec.customType === LEAF_POINTER_CUSTOM_TYPE)
    ) {
      continue;
    }
    lastNonDetachedId = typeof rec.id === 'string' ? rec.id : null;
    break;
  }
  if (lastNonDetachedId !== leafParentId) {
    v3Records.push({
      type: 'custom',
      id: `leaf-${randomUUID().slice(0, 8)}`,
      parentId: null,
      timestamp: toIsoTimestamp(header.createdAt, header.createdAt),
      customType: LEAF_POINTER_CUSTOM_TYPE,
      data: { targetId: leafParentId },
    });
  }

  const v3Content = `${v3Records.map((record) => JSON.stringify(record)).join('\n')}\n`;
  return { migrated: true, v3Content };
}

export async function upgradeV4SessionFileIfNeeded(filePath: string, laneName?: string): Promise<boolean> {
  const original = await readPrivateLaneBytes(filePath);
  if (original === undefined) throw new Error('agent_lane_conversation_missing');
  const { raw: content, header } = decodeLaneSession(original);
  if (!header || header.format !== 'v4') return false;
  const converted = convertV4SessionContentToV3(content, laneName);
  if (!converted.migrated) throw damagedSession();
  await replacePrivateLaneFile(filePath, converted.v3Content, original);
  return true;
}
