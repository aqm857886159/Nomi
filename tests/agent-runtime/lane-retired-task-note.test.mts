// 老会话里的 `nomi.ui.task`（Agent 任务卡，2026-12-18 删，设计卡 docs/plan/2026-12-18-agent-task-card-removal.md ★1c）。
//
// D2 以后计划 Run 永远停在草稿，真正生成的是画布上的单镜 Run；那张挂在计划 Run 上的卡
// 只会一直「排队中」转圈。卡删了，可升级前写下的会话里还躺着这条记录——
// 老用户升级后打开旧对话，这一条必须**什么都不画**，也不能把 id 带进模型上下文，它后面的对话一段都不能少。
//
// 第一条用真实落盘的旧会话（tests/fixtures/old-user-data/projects/main-77d70f23d-agent-task-card：删卡前的 main
// 用自己的真函数写的，写这条记录的代码 v0.25.0..77d70f23d 无差异，见那份 manifest.json），两条记录挂在对话链**中间**。
// 那份会话的输入上下文是桌面宿主录的，测试宿主续不了新一轮，所以「不进模型上下文」由第二条（同一个 lane 现落的会话、
// 照旧版的写法插一条记录）钉住。
import assert from 'node:assert/strict';
import { cp, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

import { laneSessionsRoot } from '../../electron/agentLane/laneSession.mjs';
import { LANE_RETIRED_TASK_NOTE } from '../../electron/shared/agentLane/laneLegacyNote.js';
import { prepareMainDirectory } from './laneAclFixture.mjs';
import { createLaneFixture, readFixtureNativeEntries } from './laneFixture.mjs';

const RUN_ID = 'run-7f2c';
const CLOSING = { type: 'text' as const, text: 'Started the generation.' };
// 测试编译到 .tmp/ 下跑，按仓库根解析（同 lane-context-budget.test.mts 读夹具的写法）。
const REAL_SESSIONS = resolve('tests/fixtures/old-user-data/projects/main-77d70f23d-agent-task-card/project/.nomi/agent-sessions');
const REAL_SESSION_ID = '01a28631-f4ad-76c2-a799-85220d2181cb';

type Row = { id?: string; parentId?: string | null; customType?: string };

async function sessionFile(projectDir: string): Promise<string> {
  const root = laneSessionsRoot(projectDir);
  const [slug] = await readdir(root);
  const [name] = (await readdir(join(root, slug!))).filter((entry) => entry.endsWith('.jsonl'));
  return join(root, slug!, name!);
}

async function seedRealSession(projectDir: string, transform?: (text: string) => string): Promise<string> {
  if (process.platform === 'win32') await prepareMainDirectory(projectDir);
  await cp(REAL_SESSIONS, laneSessionsRoot(projectDir), { recursive: true });
  const file = await sessionFile(projectDir);
  if (transform) await writeFile(file, transform(await readFile(file, 'utf8')));
  return file;
}

/** 对照：同一份会话去掉那两条旧记录，挂在它们下面的那一条改挂到它们的父亲——「从来没写过这条记录」的样子。 */
function withoutTaskNotes(text: string): string {
  const rows = text.trim().split('\n').map((line) => JSON.parse(line) as Row);
  const notes = new Map(rows.filter((row) => row.customType === LANE_RETIRED_TASK_NOTE).map((row) => [row.id, row.parentId]));
  return `${rows
    .filter((row) => !notes.has(row.id))
    .map((row) => (row.parentId && notes.has(row.parentId) ? { ...row, parentId: notes.get(row.parentId) } : row))
    .map((row) => JSON.stringify(row))
    .join('\n')}\n`;
}

/** `entrySeq` 与 `_meta.nomi.resultEntrySeq` 都是文件里的行位，多两行记录它们自然往后挪；比的是投出来的段本身。 */
const withoutFilePosition = (parts: readonly object[]): object[] =>
  JSON.parse(JSON.stringify(parts, (key, value) => (key === 'entrySeq' || key === 'resultEntrySeq' ? undefined : value))) as object[];

test('真实旧会话里的两条 nomi.ui.task（挂在对话链中间）：重开不多不少一段，旧行原样留在盘上', async (t: TestContext) => {
  const fixture = await createLaneFixture(t, []);
  const file = await seedRealSession(fixture.projectDir);
  const original = await readFile(file, 'utf8');
  // 阳性对照：夹具里确实有两条旧记录，而且后面都还挂着对话（链断了，后面的对话会从投影里消失）。
  const rows = original.trim().split('\n').map((line) => JSON.parse(line) as Row);
  const notes = rows.filter((row) => row.customType === LANE_RETIRED_TASK_NOTE);
  assert.equal(notes.length, 2, '夹具里有两条旧任务卡记录');
  assert.ok(notes.every((note) => rows.some((row) => row.parentId === note.id)), '两条旧记录下面都还挂着对话');

  const control = await createLaneFixture(t, []);
  await seedRealSession(control.projectDir, withoutTaskNotes);
  const plain = await control.openLane({ ...control.options, sessionId: REAL_SESSION_ID });
  const expected = withoutFilePosition(plain.projection().parts);
  await plain.close();

  const reopened = await fixture.openLane({ ...fixture.options, sessionId: REAL_SESSION_ID });
  const parts = reopened.projection().parts;
  assert.deepEqual(withoutFilePosition(parts), expected, '和「从来没写过这条记录」的同一份会话投出一模一样的段：不多出卡，也不少后面的对话');
  const shown = JSON.stringify(parts);
  assert.ok(shown.includes('PB05-生成') && shown.includes('PB05-停'), '旧记录后面的两轮对话都还在');
  assert.ok(!shown.includes('productionRunId'), '投影里一个字都没有那两条旧记录');
  await reopened.close();
  // 测试宿主选的模型和录这份会话时不同，重开会在末尾追加一条 model_change；旧行（含那两条记录）一个字节不动。
  assert.ok((await readFile(file, 'utf8')).startsWith(original), '旧会话的行原样留在盘上，只往后追加');
});

test('旧会话里的 nomi.ui.task：重开后不投出任何段，也不进模型上下文', async (t: TestContext) => {
  const fixture = await createLaneFixture(t, [CLOSING, CLOSING]);
  const first = await fixture.openLane(fixture.options);
  await first.execute({ kind: 'prompt', text: '把第三场戏生成出来。' });
  const before = first.projection().parts.map((part) => part.kind);
  const { sessionId } = first;
  await first.close();

  // 照升级前那版 pi 的 appendCustomEntry 原样写一条：它是在回合中途（generate 回执时）挂在当时的对话叶子上的，
  // 所以落在最后一条对话消息之后、回合收尾写的那条游离运行记录（parentId 为 null）之前。
  const file = await sessionFile(fixture.projectDir);
  const lines = (await readFile(file, 'utf8')).trim().split('\n');
  const rows = lines.map((line) => JSON.parse(line) as { id?: string; type?: string });
  const leafAt = rows.map((row) => row.type).lastIndexOf('message');
  assert.ok(leafAt > 0, '这一轮落了对话消息');
  const legacy = JSON.stringify({
    type: 'custom', customType: LANE_RETIRED_TASK_NOTE,
    data: { productionRunId: RUN_ID, operationId: 'call-generate' },
    id: 'legacy-task-1', parentId: rows[leafAt]!.id, timestamp: new Date().toISOString(),
  });
  await writeFile(file, `${[...lines.slice(0, leafAt + 1), legacy, ...lines.slice(leafAt + 1)].join('\n')}\n`);

  const reopened = await fixture.openLane({ ...fixture.options, sessionId });
  const parts = reopened.projection().parts;
  assert.deepEqual(parts.map((part) => part.kind), before, '旧记录不多出任何一段');
  assert.ok(!JSON.stringify(parts).includes(RUN_ID), '投影里一个字都没有那条旧记录');

  await reopened.execute({ kind: 'prompt', text: '好了吗？' });
  const lastPayload = JSON.stringify(fixture.http.requests.at(-1)?.body ?? {});
  assert.ok(!lastPayload.includes(RUN_ID), '旧记录的 id 进了上下文 = 模型拿一条冻住的记录当状态');
  // 阳性对照：报文里有用户刚说的那句话，查的确实是这一轮；盘上旧记录还在，没动用户数据。
  assert.ok(lastPayload.includes('好了吗？'));
  await reopened.close();
  const kept = (await readFixtureNativeEntries(fixture.projectDir)).filter((entry) => entry.customType === LANE_RETIRED_TASK_NOTE);
  assert.equal(kept.length, 1);
});
