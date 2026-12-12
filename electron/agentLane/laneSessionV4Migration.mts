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
import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { renameWithRetry } from '../jsonFile.js';
import { hardenLaneSessionFile, LANE_FILE_MODE } from './laneFileSystem.mjs';
import { readSkillRecords } from './laneSkillCatalog.mjs';
import { LANE_TRACE_REDACTIONS_NOTE } from './laneTraceRedaction.mjs';
import {
  mayContainRetiredCuratedSkillKey,
  rewriteRetiredSkillKeysInSessionContent,
} from '../skills/retiredCuratedSkillMigration.js';
import type { SkillRecord } from '../skills/skillStore.js';

export const DETACHED_TRACE_CUSTOM_TYPES: ReadonlySet<string> = new Set([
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

export function normalizeLaneHeaderCwd(rawCwd: string): string {
  const forward = rawCwd.replace(/\\/g, '/');
  return forward.replace(/^[A-Za-z]:(?=\/nomi-lane\/)/, '');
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
      cwd: normalizeLaneHeaderCwd(parsed.cwd),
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
      cwd: normalizeLaneHeaderCwd(parsed.cwd),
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
  readonly seq: number;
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
  return DETACHED_TRACE_CUSTOM_TYPES.has(customType) || customType === LEAF_POINTER_CUSTOM_TYPE;
}

function convertV4EntryToV3(row: V4EntryRow, fallbackMs: number): Record<string, unknown> | undefined {
  const timestamp = toIsoTimestamp(row.timestamp, fallbackMs);
  const base = { id: row.id, parentId: row.parentId, timestamp };
  switch (row.type) {
    case 'message':
      return isRecord(row.raw.message) ? { ...base, type: 'message', message: row.raw.message } : undefined;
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

export function convertV4SessionContentToV3(content: string, laneName?: string): { migrated: false } | { migrated: true; v3Content: string } {
  const lines = splitCompleteLines(content);
  if (lines.length === 0) return { migrated: false };
  const header = parseAnyLaneSessionHeader(lines[0]!);
  if (!header || header.format !== 'v4') return { migrated: false };

  const entriesById = new Map<string, V4EntryRow>();
  const entryOrderIds: string[] = [];
  const seenEntryIds = new Set<string>();
  const scalarValues = new Map<string, unknown>();
  const branchTips = new Map<string, string | null>();
  const legacyBranchTips = new Map<string, string | null>();
  const adjustmentUsages: Array<{ id: string; timestamp: number; usage: Record<string, unknown> }> = [];

  let syntheticSeq = 0;
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!;
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const writes = Array.isArray(parsed) ? parsed : [parsed];
    for (const write of writes) {
      if (!isRecord(write)) continue;
      if (write.kind === 'entry') {
        const entryPayload = isRecord(write.entry) ? write.entry : write;
        if (typeof entryPayload.id === 'string' && typeof entryPayload.type === 'string') {
          syntheticSeq += 1;
          const row: V4EntryRow = {
            seq: typeof write.seq === 'number'
              ? write.seq
              : typeof entryPayload.seq === 'number'
                ? entryPayload.seq
                : syntheticSeq,
            id: entryPayload.id,
            parentId: typeof entryPayload.parentId === 'string' ? entryPayload.parentId : null,
            timestamp: typeof entryPayload.timestamp === 'number' ? entryPayload.timestamp : header.createdAt,
            type: entryPayload.type,
            raw: entryPayload,
          };
          entriesById.set(row.id, row);
          if (!seenEntryIds.has(row.id)) {
            seenEntryIds.add(row.id);
            entryOrderIds.push(row.id);
          }
        }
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
              tipMap.set(itemKey, typeof write.value === 'string' ? write.value : write.value === null ? null : null);
            }
          }
        }
      } else if (write.kind === 'usage' && write.adjustment === true && typeof write.id === 'string' && isRecord(write.usage)) {
        adjustmentUsages.push({
          id: write.id,
          timestamp: typeof write.timestamp === 'number' ? write.timestamp : header.createdAt,
          usage: write.usage,
        });
      }
    }
  }

  const validRows: V4EntryRow[] = [];
  const validById = new Map<string, V4EntryRow>();
  for (const id of entryOrderIds) {
    const row = entriesById.get(id);
    if (!row) continue;
    if (convertV4EntryToV3(row, header.createdAt) === undefined) continue;
    validRows.push(row);
    validById.set(row.id, row);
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
    if (isTraceRedactionRow(row) && (row.parentId === null || !validById.has(row.parentId))) {
      trailingRedactionRows.push(row);
      continue;
    }
    if (row.parentId === null || !validById.has(row.parentId)) {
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
    if (emittedIds.has(row.id)) return;
    emittedIds.add(row.id);
    const converted = convertV4EntryToV3(row, header.createdAt);
    if (converted) v3Records.push(converted);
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
  for (const row of validRows) {
    if (!emittedIds.has(row.id) && !trailingRedactionRows.includes(row)) emitRecord(row);
  }

  // Strictly anchor synthesized usage/config entries onto the active conversation tip, NEVER detached trace rows.
  let leafParentId: string | null = activeTipId;

  for (const adjustment of adjustmentUsages) {
    if (validById.has(adjustment.id)) continue;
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
    if (!converted) continue;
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
      && (DETACHED_TRACE_CUSTOM_TYPES.has(rec.customType) || rec.customType === LEAF_POINTER_CUSTOM_TYPE)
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
  const content = await readFile(filePath, 'utf8');
  const firstNewline = content.indexOf('\n');
  const firstLine = (firstNewline === -1 ? content : content.slice(0, firstNewline)).replace(/\r$/, '');
  const header = parseAnyLaneSessionHeader(firstLine);
  if (!header || header.format !== 'v4') return false;
  const converted = convertV4SessionContentToV3(content, laneName);
  if (!converted.migrated) return false;
  const tempPath = `${filePath}.${randomUUID()}.v3.tmp`;
  try {
    await writeFile(tempPath, converted.v3Content, { mode: LANE_FILE_MODE, flag: 'wx' });
    await renameWithRetry(tempPath, filePath);
    await hardenLaneSessionFile(filePath);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
  return true;
}

export async function upgradeRetiredSkillKeysInSessionFileIfNeeded(
  filePath: string,
  loadRecords: () => Promise<readonly SkillRecord[]> = readSkillRecords,
): Promise<boolean> {
  const content = await readFile(filePath, 'utf8');
  if (!mayContainRetiredCuratedSkillKey(content)) return false;
  const rewritten = rewriteRetiredSkillKeysInSessionContent(content, await loadRecords());
  if (!rewritten.migrated) return false;
  const tempPath = `${filePath}.${randomUUID()}.skills.tmp`;
  try {
    await writeFile(tempPath, rewritten.content, { mode: LANE_FILE_MODE, flag: 'wx' });
    await renameWithRetry(tempPath, filePath);
    await hardenLaneSessionFile(filePath);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
  return true;
}
