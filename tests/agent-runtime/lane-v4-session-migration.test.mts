// 存量 0.85.1 `JsonlSessionRepo` v4 会话 → `pi-coding-agent` `SessionManager` v3 单向无损升级回归（设计卡 ★1c）。
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';

import { LANE_FILE_MODE } from '../../electron/agentLane/laneFileSystem.mjs';
import { openLaneHistory } from '../../electron/agentLane/laneHistory.mjs';
import { openLane } from '../../electron/agentLane/laneHost.mjs';
import {
  laneSessionDirectory,
  listLaneSessions,
  openLaneSession,
  openLaneTraceDirectory,
} from '../../electron/agentLane/laneSession.mjs';
import { applyTraceRedactions, LANE_TRACE_REDACTIONS_NOTE } from '../../electron/agentLane/laneTraceRedaction.mjs';
import { LANE_APPROVAL_NOTE_TYPE, laneToolTextOf } from '../../electron/shared/agentLane/laneContracts.js';
import { createLaneFixture } from './laneFixture.mjs';
import { assertWindowsTree, prepareMainDirectory } from './laneAclFixture.mjs';

const V4_SESSION_ID = '08510000-0000-4000-8000-000000000001';
const V4_CREATED_AT = 1_700_000_000_000;
const V4_REDACTED_SECRET = 'v4-fixture-secret-token-9942';

/**
 * 严格按 `@earendil-works/pi-agent-core@0.85.1` `JsonlSessionRepo` 真实落盘线格式构造黄金夹具：
 *   - 首行 `{ v: 4, kind: "header", storageVersion: 1, id, cwd, createdAt }`
 *   - 扁平 `{ kind: "entry", seq, id, parentId, timestamp, type, ... }`
 *   - 真实分支指针命名空间 `{ kind: "value", op: "set", namespace: "pi.branch.tip", key: "main", value: "e6" }`
 *   - 配置命名空间 `{ kind: "value", op: "set", namespace: "pi.lane.config", key: "main", value: ... }`
 *   - 末尾追加两条脱离主链的根级轨迹记录（`parentId: null`，`customType: "nomi.trace"` 与 `"nomi.ui.trace"`）
 *   - 末尾附带掉电无换行残尾
 */
function buildAuthenticV4Transcript(): string {
  const usage = {
    input: 500,
    output: 120,
    cacheRead: 40,
    cacheWrite: 0,
    totalTokens: 660,
    cost: { input: 0.001, output: 0.002, cacheRead: 0.0001, cacheWrite: 0, total: 0.0031 },
  };
  const lines = [
    JSON.stringify({
      v: 4,
      kind: 'header',
      storageVersion: 1,
      id: V4_SESSION_ID,
      cwd: '/nomi-lane/main',
      createdAt: V4_CREATED_AT,
    }),
    JSON.stringify([
      {
        kind: 'entry',
        seq: 1,
        id: 'e1',
        parentId: null,
        timestamp: V4_CREATED_AT + 1_000,
        type: 'message',
        message: {
          role: 'nomi.input',
          content: '检查第一场分镜',
          timestamp: V4_CREATED_AT + 1_000,
          context: {
            approvalPolicy: { mode: 'request' },
            skillKey: 'storyboard',
            attachments: [{ assetId: 'asset-v4-1', version: 2 }],
          },
        },
      },
      {
        kind: 'value',
        seq: 2,
        op: 'set',
        namespace: 'pi.branch.tip',
        key: 'main',
        value: 'e1',
      },
    ]),
    JSON.stringify([
      {
        kind: 'entry',
        seq: 3,
        id: 'side-1',
        parentId: 'e1',
        timestamp: V4_CREATED_AT + 1_500,
        type: 'message',
        message: {
          role: 'user',
          content: 'SIDE_BRANCH_UNTOUCHED',
          timestamp: V4_CREATED_AT + 1_500,
        },
      },
      {
        kind: 'value',
        seq: 4,
        op: 'set',
        namespace: 'pi.branch.tip',
        key: 'side',
        value: 'side-1',
      },
    ]),
    JSON.stringify([
      {
        kind: 'entry',
        seq: 5,
        id: 'e2',
        parentId: 'e1',
        timestamp: V4_CREATED_AT + 2_000,
        type: 'message',
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'v4-call-1', name: 'read_script', arguments: {} }],
          api: 'openai-completions',
          provider: 'nomi-lane',
          model: 'v4-model',
          stopReason: 'toolUse',
          usage,
          timestamp: V4_CREATED_AT + 2_000,
        },
      },
      {
        kind: 'entry',
        seq: 6,
        id: 'e3',
        parentId: 'e2',
        timestamp: V4_CREATED_AT + 3_000,
        type: 'message',
        message: {
          role: 'toolResult',
          toolCallId: 'v4-call-1',
          toolName: 'read_script',
          content: [{ type: 'text', text: 'SCENE_ONE_FROM_V4' }],
          isError: false,
          timestamp: V4_CREATED_AT + 3_000,
        },
      },
      {
        kind: 'entry',
        seq: 7,
        id: 'e4',
        parentId: 'e3',
        timestamp: V4_CREATED_AT + 3_500,
        type: 'custom',
        customType: LANE_APPROVAL_NOTE_TYPE,
        data: { toolCallId: 'v4-call-1', toolName: 'read_script', decision: 'granted-once' },
      },
      {
        kind: 'entry',
        seq: 8,
        id: 'e5',
        parentId: 'e4',
        timestamp: V4_CREATED_AT + 4_000,
        type: 'compaction',
        summary: 'V4_COMPACTION_SUMMARY_PRESERVED',
        firstKeptEntryId: 'e1',
        tokensBefore: 12_000,
      },
      {
        kind: 'entry',
        seq: 9,
        id: 'e6',
        parentId: 'e5',
        timestamp: V4_CREATED_AT + 5_000,
        type: 'message',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: `V4_FINAL_ANSWER ${V4_REDACTED_SECRET}` }],
          api: 'openai-completions',
          provider: 'nomi-lane',
          model: 'v4-model',
          stopReason: 'stop',
          usage,
          timestamp: V4_CREATED_AT + 5_000,
        },
      },
      {
        kind: 'value',
        seq: 10,
        op: 'set',
        namespace: 'pi.branch.tip',
        key: 'main',
        value: 'e6',
      },
      {
        kind: 'value',
        seq: 11,
        op: 'set',
        namespace: 'pi.lane.config',
        key: 'main',
        value: {
          model: { provider: 'nomi-lane', modelId: 'v4-model' },
          thinkingLevel: 'medium',
          activeToolNames: ['read_script'],
        },
      },
    ]),
    // 真实 0.85.1 每轮结束在文件末尾追加根级 detached 轨迹条目（`parentId: null`），不移动 `pi.branch.tip`。
    JSON.stringify({
      kind: 'entry',
      seq: 12,
      id: 'detached-trace-legacy',
      parentId: null,
      timestamp: V4_CREATED_AT + 5_100,
      type: 'custom',
      customType: 'nomi.trace',
      data: { runId: 'run-legacy', status: 'completed' },
    }),
    JSON.stringify({
      kind: 'entry',
      seq: 13,
      id: 'detached-trace-ui',
      parentId: null,
      timestamp: V4_CREATED_AT + 5_200,
      type: 'custom',
      customType: 'nomi.ui.trace',
      data: { runId: 'run-ui', fromTipId: null, tipId: 'e6', startedAt: V4_CREATED_AT + 1_000, endedAt: V4_CREATED_AT + 5_000, status: 'completed', pricing: 'unpriced', error: null, model: { provider: 'nomi-lane', model: 'v4-model' }, tools: [] },
    }),
    // 真实 0.85.1 末尾脱敏定位笔记（`parentId: null`，覆盖 `e6` 中的凭据区间），迁移后必须保持 `target.seq < note.seq`。
    JSON.stringify({
      kind: 'entry',
      seq: 14,
      id: 'detached-redactions-1',
      parentId: null,
      timestamp: V4_CREATED_AT + 5_300,
      type: 'custom',
      customType: LANE_TRACE_REDACTIONS_NOTE,
      data: {
        version: 1,
        redactions: [
          {
            entryId: 'e6',
            path: ['message', 'content', 0, 'text'],
            ranges: [['V4_FINAL_ANSWER '.length, 'V4_FINAL_ANSWER '.length + V4_REDACTED_SECRET.length]],
          },
        ],
      },
    }),
  ];
  // 模拟进程掉电留下的无换行半截尾行（0.85.1 崩溃容错规则：忽略无 `\n` 残行，不炸整条会话）。
  const crashTailWithoutNewline = '{"kind":"entry","seq":15,"id":"torn-tail","parentId":"e6"';
  return `${lines.join('\n')}\n${crashTailWithoutNewline}`;
}

test('read-only v4 projection preserves the branch and summary without binding a session directory', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const projectDir = fixture.projectDir;
  const dir = await prepareMainDirectory(projectDir);
  const filePath = join(dir, `${V4_SESSION_ID}.jsonl`);
  const rawV4 = buildAuthenticV4Transcript();
  await writeFile(filePath, rawV4);
  const options = { projectDir, sessionId: V4_SESSION_ID };
  const preview = await openLaneSession({ ...options, readOnly: true });
  let previewContext: ReturnType<typeof preview.session.buildSessionContext>;
  try {
    assert.equal(preview.session.manager.getCustomSessionDir(), undefined);
    assert.equal(preview.session.manager.getSessionId(), V4_SESSION_ID);
    previewContext = preview.session.buildSessionContext();
    const context = JSON.stringify(previewContext.messages);
    assert.match(context, /V4_FINAL_ANSWER/);
    assert.match(context, /V4_COMPACTION_SUMMARY_PRESERVED/);
    assert.doesNotMatch(context, /SIDE_BRANCH_UNTOUCHED/);
  } finally {
    await preview.release();
  }
  assert.equal(await readFile(filePath, 'utf8'), rawV4);

  const writable = await openLaneSession(options);
  try {
    assert.equal(writable.session.manager.getSessionFile(), filePath);
    assert.deepEqual(writable.session.buildSessionContext(), previewContext);
  } finally {
    await writable.release();
  }
});

test('0.85.1 v4 session JSONL (pi.branch.tip + trailing detached nomi.trace) reads zero-write in history, upgrades losslessly to SessionManager v3 at 0o600, and continues cleanly', async (t) => {
  const previousUmask = process.umask(0o022);
  t.after(() => { process.umask(previousUmask); });

  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'V3_FOLLOWUP_ANSWER' }]);
  const dir = await prepareMainDirectory(fixture.projectDir);
  const filePath = join(dir, `${V4_SESSION_ID}.jsonl`);
  const rawV4 = buildAuthenticV4Transcript();
  await writeFile(filePath, rawV4, { mode: 0o644 });

  // 1) 冷读列表与只读历史面板：识别 v4 并完整投影主分支，同时保持 `.jsonl` 磁盘字节 100% 不变。
  const listed = await listLaneSessions(fixture.projectDir);
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.laneName, 'main');
  assert.equal(listed[0]!.sessionId, V4_SESSION_ID);
  assert.equal(listed[0]!.createdAt, V4_CREATED_AT);
  assert.equal(await readFile(filePath, 'utf8'), rawV4, 'listLaneSessions must never mutate disk');

  const history = await openLaneHistory({ projectDir: fixture.projectDir });
  assert.equal(history.sessionId, V4_SESSION_ID);
  const projection = history.projection();
  const userPart = projection.parts.find((part) => part.kind === 'user');
  assert.ok(userPart && userPart.kind === 'user');
  assert.equal(userPart.text, '检查第一场分镜');
  assert.equal(userPart.skillKey, 'storyboard');
  assert.deepEqual(userPart.attachments, [{ assetId: 'asset-v4-1', version: 2 }]);
  assert.ok(projection.parts.some((part) => part.kind === 'tool' && part.toolCall.toolCallId === 'v4-call-1'));
  assert.ok(projection.parts.some((part) => part.kind === 'tool' && laneToolTextOf(part.toolCall) === 'SCENE_ONE_FROM_V4'));
  assert.ok(projection.parts.some((part) => part.kind === 'host-note' && part.noteType === LANE_APPROVAL_NOTE_TYPE));
  assert.ok(projection.parts.some((part) => part.kind === 'assistant-text' && part.text.includes('V4_FINAL_ANSWER')));
  assert.doesNotMatch(JSON.stringify(projection), /SIDE_BRANCH_UNTOUCHED/);
  assert.doesNotMatch(JSON.stringify(projection), /torn-tail/);
  assert.equal(await readFile(filePath, 'utf8'), rawV4, 'read-only openLaneHistory preserves raw v4 session file bytes on disk');
  // 冷重建派生轨迹（`secrets = []`）：原 v4 末尾的 `nomi.ui.trace-redactions` 必须保持 `target.seq < note.seq`，凭据绝不明文落盘。
  const traceDirFromHistory = await openLaneTraceDirectory(fixture.projectDir, 'main');
  const historyTraceJsonl = await readFile(join(traceDirFromHistory, 'trace.jsonl'), 'utf8');
  const historyTraceMd = await readFile(join(traceDirFromHistory, 'trace.md'), 'utf8');
  assert.ok(historyTraceJsonl.includes('V4_FINAL_ANSWER'), 'derived trace retains non-secret answer text');
  assert.ok(!historyTraceJsonl.includes(V4_REDACTED_SECRET), 'cold trace.jsonl must not leak redacted v4 secret');
  assert.ok(!historyTraceMd.includes(V4_REDACTED_SECRET), 'cold trace.md must not leak redacted v4 secret');
  assert.equal(await readFile(filePath, 'utf8'), rawV4, 'openLaneTraceDirectory also keeps v4 .jsonl read-only on disk');
  await history.close();

  // 2) 打开活动会话：原地单向无损升级至 SessionManager v3，收紧权限为 0o600，父条目严格先于子条目，原生 SessionManager.open 零丢失。
  const inspected = await openLaneSession({ projectDir: fixture.projectDir, sessionId: V4_SESSION_ID });
  const redactedEntries = applyTraceRedactions(inspected.session.entries());
  assert.ok(!JSON.stringify(redactedEntries).includes(V4_REDACTED_SECRET), 'applyTraceRedactions continues masking v4 secrets after on-disk upgrade');
  const ctx = inspected.session.buildSessionContext();
  assert.equal(ctx.thinkingLevel, 'medium');
  assert.deepEqual(ctx.model, { provider: 'nomi-lane', modelId: 'v4-model' });
  const serializedMessages = JSON.stringify(ctx.messages);
  assert.ok(serializedMessages.includes('V4_COMPACTION_SUMMARY_PRESERVED'));
  assert.ok(serializedMessages.includes('检查第一场分镜'));
  assert.ok(serializedMessages.includes('SCENE_ONE_FROM_V4'));
  assert.ok(serializedMessages.includes('V4_FINAL_ANSWER'));
  assert.ok(!serializedMessages.includes('SIDE_BRANCH_UNTOUCHED'));
  await inspected.release();

  const upgradedRaw = await readFile(filePath, 'utf8');
  const upgradedLines = upgradedRaw.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(upgradedLines[0], {
    type: 'session',
    version: 3,
    id: V4_SESSION_ID,
    timestamp: new Date(V4_CREATED_AT).toISOString(),
    cwd: '/nomi-lane/main',
  });
  if (process.platform === 'win32') assertWindowsTree(fixture.projectDir, [filePath]);
  else assert.equal((await stat(filePath)).mode & 0o777, LANE_FILE_MODE, 'upgraded v3 file is hardened to 0o600');

  // 校验 JSONL 文件中每一条记录的 `parentId` 都在它之前已经出现（严格拓扑父先于子）。
  const seenIds = new Set<string>();
  for (const record of upgradedLines.slice(1) as Array<{ id: string; parentId: string | null }>) {
    if (record.parentId !== null) {
      assert.ok(seenIds.has(record.parentId), `parent ${record.parentId} must precede child ${record.id} in v3 JSONL`);
    }
    seenIds.add(record.id);
  }

  // 直接用上游原生 `SessionManager.open` 打开升级后的文件，验证默认叶节点即为对话主链末端、零消息丢失，且再次重开幂等。
  const rawManager = SessionManager.open(filePath, dir, '/nomi-lane/main');
  const rawCtx = rawManager.buildSessionContext();
  assert.equal(rawCtx.thinkingLevel, 'medium');
  assert.deepEqual(rawCtx.model, { provider: 'nomi-lane', modelId: 'v4-model' });
  const rawCtxJson = JSON.stringify(rawCtx.messages);
  assert.ok(rawCtxJson.includes('V4_COMPACTION_SUMMARY_PRESERVED'));
  assert.ok(rawCtxJson.includes('检查第一场分镜'));
  assert.ok(rawCtxJson.includes('V4_FINAL_ANSWER'));
  assert.ok(!rawCtxJson.includes('SIDE_BRANCH_UNTOUCHED'));

  // 3) 升级后继续在同一会话里跑新回合：保留恢复的 activeTools（只激活 read_script，不激活 write_script）。
  const live = await openLane({
    ...fixture.options,
    sessionId: V4_SESSION_ID,
    input: {
      capture: () => ({ approvalPolicy: { mode: 'request' } }),
      activate: () => {},
      providerContent: async (m) => m.content,
      rewritePayload: (p) => p,
    },
  });
  fixture.after(() => live.close());
  await live.execute({ kind: 'prompt', text: '继续第二场' });
  const wireTools = (fixture.http.requests[0]!.body.tools as Array<{ function: { name: string } }>)
    .map((tool) => tool.function.name);
  assert.deepEqual(wireTools, ['read_script'], 'v4 activeToolNames migrated into nomi.ui.active-tools');
  assert.ok(live.projection().parts.some((part) => part.kind === 'assistant-text' && part.text === 'V3_FOLLOWUP_ANSWER'));
  if (process.platform === 'win32') assertWindowsTree(fixture.projectDir, [filePath]);
});

test('header-only v4 file without trailing newline and tip-less v4 file with trailing detached trace both migrate safely', async (t) => {
  const fixture = await createLaneFixture(t, []);
  const projectDir = fixture.projectDir;
  const dir = await prepareMainDirectory(projectDir);

  // Case A: 仅有首行 v4 表头且无末尾 `\n`
  const headerOnlyId = '08510000-0000-4000-8000-000000000002';
  const headerOnlyPath = join(dir, `${headerOnlyId}.jsonl`);
  await writeFile(headerOnlyPath, JSON.stringify({
    v: 4,
    kind: 'header',
    storageVersion: 1,
    id: headerOnlyId,
    cwd: 'C:\\nomi-lane\\main',
    createdAt: V4_CREATED_AT,
  }));
  const openedHeaderOnly = await openLaneSession({ projectDir, sessionId: headerOnlyId });
  assert.equal(openedHeaderOnly.session.entries().length, 0);
  await openedHeaderOnly.release();
  const migratedHeader = JSON.parse((await readFile(headerOnlyPath, 'utf8')).trim());
  assert.equal(migratedHeader.type, 'session');
  assert.equal(migratedHeader.version, 3);
  assert.equal(migratedHeader.cwd, '/nomi-lane/main');

  // Case B: 无 `pi.branch.tip` 记录但末尾带有 `parentId: null` 的 `nomi.trace`，回退选 tip 必须跳过 detached trace
  const tiplessId = '08510000-0000-4000-8000-000000000003';
  const tiplessPath = join(dir, `${tiplessId}.jsonl`);
  await writeFile(tiplessPath, `${[
    JSON.stringify({ v: 4, kind: 'header', storageVersion: 1, id: tiplessId, cwd: '/nomi-lane/main', createdAt: V4_CREATED_AT + 10_000 }),
    JSON.stringify({ kind: 'entry', seq: 1, id: 'm1', parentId: null, timestamp: V4_CREATED_AT + 11_000, type: 'message', message: { role: 'user', content: 'TIPLESS_USER_MESSAGE', timestamp: V4_CREATED_AT + 11_000 } }),
    JSON.stringify({ kind: 'entry', seq: 2, id: 't1', parentId: null, timestamp: V4_CREATED_AT + 12_000, type: 'custom', customType: 'nomi.trace', data: { status: 'completed' } }),
  ].join('\n')}\n`);
  const openedTipless = await openLaneSession({ projectDir, sessionId: tiplessId });
  assert.equal(openedTipless.session.getTipId(), 'm1');
  assert.ok(JSON.stringify(openedTipless.session.buildSessionContext().messages).includes('TIPLESS_USER_MESSAGE'));
  await openedTipless.release();
});

test('reading existing v3 history never repairs a missing final newline on disk', async (t) => {
  const { projectDir } = await createLaneFixture(t, []);
  const dir = laneSessionDirectory(projectDir, 'main');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'old.jsonl');
  const timestamp = '2025-01-01T00:00:00.000Z';
  const raw = [
    JSON.stringify({ type: 'session', version: 3, id: V4_SESSION_ID, cwd: '/nomi-lane/main', timestamp }),
    JSON.stringify({ type: 'message', id: 'deadbeef', parentId: null, timestamp,
      message: { role: 'user', content: 'old input', timestamp: Date.parse(timestamp) } }),
  ].join('\n');
  await writeFile(file, raw, { flag: 'wx' });
  const before = await stat(file, { bigint: true });
  const lane = await openLaneHistory({ projectDir });
  try {
    assert.ok(lane.projection().parts.some(p => p.kind === 'user' && p.text === 'old input'));
  } finally {
    await lane.close();
  }
  assert.equal(await readFile(file, 'utf8'), raw);
  assert.equal((await stat(file, { bigint: true })).ino, before.ino);
});
