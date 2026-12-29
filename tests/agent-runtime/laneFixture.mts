// Agent lane 的测试夹具：一个真 HTTP 端点 + 一个真项目目录 + 真 `document` 端口。
//
// 只有**远端模型**是假的（复用 `httpFixture.mts` 那个真 HTTP 服务器）。pi 的循环、
// 会话落盘、工具校验、闸全部是真的跑——把它们也 mock 掉，这套测试就只能证明
// 「我写的 mock 和我写的断言一致」。
import { mkdir, mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { laneSessionDirectory, laneSessionsRoot, openLaneSession, type LaneSession } from '../../electron/agentLane/laneSession.mjs';
import { openLane } from '../../electron/agentLane/laneHost.mjs';

import { createDocumentLaneTools, type DocumentLanePort } from '../../electron/agentLane/laneDocumentTools.js';
import type { LaneApprovalOptions, OpenLaneOptions } from '../../electron/agentLane/laneRuntimePort.js';
import { bindDocumentWrite, type DocumentWriteInput, type DocumentWriteResult } from '../../electron/shared/agentCapabilities/documentWrite.js';
import { createHttpFixture, type CapturedRequest, type FixtureReply } from './httpFixture.mjs';

// One after hook per test also closes sibling fixtures if one fixture fails.
const cleanupsByTest = new WeakMap<TestContext, Array<() => Promise<void>>>();

function registerFixtureCleanup(t: TestContext, close: () => Promise<void>): void {
  let cleanups = cleanupsByTest.get(t);
  if (!cleanups) {
    cleanups = [];
    cleanupsByTest.set(t, cleanups);
    const owned = cleanups;
    t.after(async () => {
      const results = await Promise.allSettled(owned.map((cleanup) => cleanup()));
      const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, 'Lane fixtures cleanup failed');
    });
  }
  cleanups.push(close);
}

export const LANE_SYSTEM_PROMPT = 'NOMI_LANE_SYSTEM';

/** 测试里手写的工具声明共用的五槽描述（`VerbDeclaration.describe` 必填；夹具只关心执行，不关心措辞）。 */
export const FIXTURE_DESCRIBE = Object.freeze({
  does: 'Fixture tool.', useWhen: 'Only inside this test.', notWhen: 'Never outside the fixture (read_script is the real read).', params: 'None.',
});

/**
 * 「这一次调用必然停下来等人」的审批夹具（等待 / 停止 / 重启 / 排队这类测试要一个稳定的等待点）。
 *
 * 2026-10-12 挡位收成两档（请求批准 / 直接生成）之后，没有任何一档会让本地可撤销的写入（更不用说只读）停下来——
 * 原来这些测试用的「每步问」已删。这里不换成某个恰好是硬闸的能力，而是用闸自己的那条事实：宿主说「这一次必须当场确认」
 * （`forceConfirmation` → `hostMustConfirm`，与逃逸档 shell 命令同一条路），并且不给「本会话允许这类」。
 * 被测的是等待本身的语义，与这张卡为什么出现无关。不在 `toolNames` 里的工具照常按契约解析。
 */
export function mustConfirm(input: { toolNames?: readonly string[]; hasUserInterface?: boolean } = {}): LaneApprovalOptions {
  const toolNames = new Set(input.toolNames ?? ['write_script']);
  return {
    hasUserInterface: input.hasUserInterface ?? true,
    spendPolicy: () => ({ mode: 'request' }),
    resolveSubject: (request) => toolNames.has(request.toolName) ? {
      subject: {
        toolName: request.toolName, capabilityId: `fixture-must-confirm:${request.toolName}`,
        effect: 'reversible_write', effectClass: 'reversible_local', requiresPlanReview: false, destructiveHint: false,
      },
      forceConfirmation: true,
      grantable: false,
    } : undefined,
  };
}

/** 一个最小但**真**的文稿端口：写进去的东西读得回来，revision 会涨；有选区时，写完光标停在新写的字后面（和编辑器一样）。 */
export function createDocumentPort(initial = 'The opening scene.', selection?: { from: number; to: number }) {
  let text = initial;
  let revision = 0;
  return {
    text: () => text,
    read: async (scope: Parameters<DocumentLanePort['read']>[0]) => ({
      text: scope === 'full' ? text : selection ? text.slice(selection.from, selection.to) : '',
    }),
    write: async (intent: DocumentWriteInput): Promise<DocumentWriteResult> => {
      const { input } = bindDocumentWrite(intent, !selection ? null : selection.from < selection.to
        ? { kind: 'range', ...selection, selectedTextHash: `hash-${revision}` }
        : { kind: 'cursor', position: selection.from, beforeHash: `before-${revision}`, afterHash: `after-${revision}` });
      const whole = { from: input.operation === 'append' ? text.length : 0, to: text.length };
      const { from, to } = input.operation === 'append' || !selection ? whole : selection;
      text = text.slice(0, from) + input.content + text.slice(to);
      if (selection) selection = { from: from + input.content.length, to: from + input.content.length };
      revision += 1;
      return { applied: true, revision, contentHash: `hash-${revision}` };
    },
  };
}

export interface LaneFixture {
  after(fn: () => void | Promise<void>): void;
  openLane: typeof openLane;
  options: OpenLaneOptions;
  projectDir: string;
  document: ReturnType<typeof createDocumentPort>;
  http: Awaited<ReturnType<typeof createHttpFixture>>;
}

/**
 * 96,000 的窗口里聊到该整理的那两步：先写很长的一段，再写短一点的一段，用量照字数报。
 * 到线时前一步能收起来，后一步是刚说的，原样留着。`working` = 第二步还在用工具，这一轮没说完。
 */
export function fillsTheWindow(opening = '', { working = false } = {}): FixtureReply[] {
  const read = (id: string) => ({ type: 'toolCall' as const, id, name: 'read_script', arguments: { scope: 'full' } });
  return [
    { type: 'message', parts: [{ type: 'text', text: opening + 'history '.repeat(18_000) }, read('read-first')], usage: { input: 8_000, output: 55_400 } },
    { type: 'message', parts: [{ type: 'text', text: 'material '.repeat(4_500) }, ...(working ? [read('read-second')] : [])], usage: { input: 63_500, output: 15_600 } },
  ];
}

/** 整理过一次以后，再写很长的一段又到线。 */
export const FILLS_IT_AGAIN: FixtureReply = {
  type: 'message', usage: { input: 23_700, output: 55_400 },
  parts: [{ type: 'text', text: 'history '.repeat(18_000) }, { type: 'toolCall', id: 'read-third', name: 'read_script', arguments: { scope: 'full' } }],
};

/** 写要点的请求都回 `summary`，别的照单子一条条答：切在一回合中间时 pi 会分两份写，数请求数不可靠。 */
export function talkWithSummary(summary: string, answers: FixtureReply[]): (request: CapturedRequest) => FixtureReply {
  const left = [...answers];
  return ({ raw }) => raw.includes('context summarization assistant') ? { type: 'text', text: summary }
    : left.shift() ?? { type: 'error', status: 500, message: 'No fixture reply queued' };
}

async function allocateProjectDir(t?: TestContext): Promise<{
  projectDir: string;
  after: (fn: () => void | Promise<void>) => void;
  cleanup: () => Promise<void>;
}> {
  const projectDir = await mkdtemp(join(tmpdir(), 'nomi-lane-'));
  const owners: Array<() => void | Promise<void>> = [];
  const after = (close: () => void | Promise<void>) => { owners.push(close); };
  let cleaned = false;
  // node:test runs after hooks in registration order and stops after a rejected hook.
  // One owner must close dependencies before removing the directory, even on failure.
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    const errors: unknown[] = [];
    for (const close of owners.reverse()) {
      try { await close(); } catch (error) { errors.push(error); }
    }
    // A failed close may still have a writer. Preserve its directory and report the failure.
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'Lane fixture cleanup failed');
    await rm(projectDir, { recursive: true, force: true });
  };
  if (t) registerFixtureCleanup(t, cleanup);
  return { projectDir, after, cleanup };
}

/** Existing releases wrote to an ordinary directory, before any current session writer runs. */
export async function prepareMainDirectory(projectDir: string): Promise<string> {
  const dir = laneSessionDirectory(projectDir, 'main');
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function createLaneFixture(
  t: TestContext,
  replies: Parameters<typeof createHttpFixture>[0],
  approval?: LaneApprovalOptions,
): Promise<LaneFixture> {
  const { projectDir, after } = await allocateProjectDir(t);
  const http = await createHttpFixture(replies);
  after(http.close);
  const document = createDocumentPort();
  const options: OpenLaneOptions = {
    fetch: globalThis.fetch,
    projectDir,
    systemPrompt: LANE_SYSTEM_PROMPT,
    model: {
      kind: 'openai-compatible', providerId: 'nomi-lane', modelId: 'chosen-model',
      baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture-key',
    },
    tools: createDocumentLaneTools(document),
    ...(approval ? { approval } : {}),
  };
  return { options, projectDir, document, http, after,
    openLane: async (input) => {
      const lane = await openLane(input);
      after(() => lane.close());
      return lane;
    },
  };
}

/** Read the actual native log, never the derived trace. Fixtures here own one session. */
export async function readFixtureNativeEntries(projectDir: string): Promise<Array<{
  id: string; seq: number; type: string; customType?: string; data?: unknown; message?: { role?: string };
}>> {
  const root = laneSessionsRoot(projectDir);
  const files: string[] = [];
  for (const slug of await readdir(root)) {
    for (const name of await readdir(join(root, slug))) {
      if (name.endsWith('.jsonl')) files.push(join(root, slug, name));
    }
  }
  if (files.length !== 1) throw new Error(`Expected one native session, found ${files.length}`);
  const rows = (await readFile(files[0]!, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return rows
    .filter((row) => row && typeof row === 'object' && row.type !== 'session')
    .map((row, index) => ({ ...row, seq: index + 1 }));
}

export async function openTempLaneSession(t?: TestContext): Promise<LaneSession> {
  const { projectDir, after, cleanup } = await allocateProjectDir(t);
  const opened = await openLaneSession({ projectDir });
  after(() => opened.release().catch(() => undefined));
  return {
    ...opened.session,
    close: async () => {
      await opened.session.close();
      await cleanup();
    },
  };
}
