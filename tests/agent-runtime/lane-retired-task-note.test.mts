// 老会话里的 `nomi.ui.task`（Agent 任务卡，2026-12-18 删，设计卡 docs/plan/2026-12-18-agent-task-card-removal.md ★1c）。
//
// D2 以后计划 Run 永远停在草稿，真正生成的是画布上的单镜 Run；那张挂在计划 Run 上的卡
// 只会一直「排队中」转圈。卡删了，可升级前写下的会话里还躺着这条记录——
// 老用户升级后打开旧对话，这一条必须**什么都不画**，也不能把 id 带进模型上下文。
// 用真 lane、真落盘的会话文件钉住：记录照旧在盘上（不改用户数据），投影和出站报文里都没有它。
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { laneSessionsRoot } from '../../electron/agentLane/laneSession.mjs';
import { LANE_RETIRED_TASK_NOTE } from '../../electron/shared/agentLane/laneLegacyNote.js';
import { createLaneFixture, readFixtureNativeEntries } from './laneFixture.mjs';

const RUN_ID = 'run-7f2c';
const CLOSING = { type: 'text' as const, text: 'Started the generation.' };

async function sessionFile(projectDir: string): Promise<string> {
  const root = laneSessionsRoot(projectDir);
  const [slug] = await readdir(root);
  const [name] = (await readdir(join(root, slug!))).filter((entry) => entry.endsWith('.jsonl'));
  return join(root, slug!, name!);
}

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
