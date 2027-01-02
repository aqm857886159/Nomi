// 阶段 1 垂直切片的主门：**G3 冷重启后顺序与 pi 转录逐项一致**。
//
// 为什么这条门是「修不出来、只能重做」的那一条：今天面板的顺序来自渲染层的排序
// （`agentPanelV4Projection.sortedItems()`）+ 一张易失的待决工具登记表，而登记表冷重启
// 就空了。这里证的是新通路里顺序**根本不需要被算出来**——它落在盘上，关掉进程、重开、
// 从盘上读回来，段与段的相对位置一个字都不变。
import { undoShortcut } from '../../electron/shared/agentLane/laneToolNextAction.js';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { laneSessionsRoot } from '../../electron/agentLane/laneSession.mjs';
import type { LanePart } from '../../electron/shared/agentLane/laneContracts.js';
import { LANE_APPROVAL_NOTE_TYPE } from '../../electron/shared/agentLane/laneContracts.js';
import { createLaneFixture, mustConfirm, readFixtureNativeEntries } from './laneFixture.mjs';

/** 段的身份 = 「这是哪一种段 + 它是谁」。**刻意不含 sequence**——否则断言就是在自证。 */
function shape(part: LanePart): string {
  switch (part.kind) {
    case 'error': return `error:${part.text}`;
    case 'user': return `user:${part.text}`;
    case 'assistant-text': return `text:${part.text}`;
    case 'thinking': return `thinking:${part.text}`;
    case 'pictures-unseen': return `pictures-unseen:${part.reason}`;
    case 'tool': return `tool:${part.toolCall.name ?? part.toolCall.title}:${part.toolCall.toolCallId}:${part.toolCall.status}`;
    case 'host-note': return `note:${part.noteType}`;
    case 'tidied': return `tidied:${part.text}`;
  }
}

const READ_THEN_WRITE = [
  { type: 'tool' as const, calls: [{ id: 'call-read', name: 'read_script', arguments: {} }] },
  { type: 'tool' as const, calls: [{ id: 'call-write', name: 'write_script', arguments: { where: 'end', content: '\n\nAnd then the door opened.' } }] },
  { type: 'text' as const, text: 'I read the document and appended one paragraph.' },
];

test('G3 · a cold restart replays the same ordered parts the live lane produced', async (t) => {
  const fixture = await createLaneFixture(t, [...READ_THEN_WRITE]);
  const live = await fixture.openLane(fixture.options);
  await live.execute({ kind: 'prompt', text: 'Append one paragraph to the document.' });
  const before = live.projection();
  const { sessionId } = live;
  await live.close();

  // 关掉之后盘上必须**真的有东西**。少了这条断言，一个从不落盘的实现也能让下面全绿——
  // 因为它每次都从零开始，而「空 == 空」永远成立。
  const slugs = await readdir(laneSessionsRoot(fixture.projectDir));
  assert.equal(slugs.length, 1, 'one project keeps exactly one session slug directory');
  // Count native session files, not the adjacent rebuildable trace directory.
  const files = (await readdir(join(laneSessionsRoot(fixture.projectDir), slugs[0]), { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.jsonl'));
  assert.equal(files.length, 1, 'one lane keeps exactly one jsonl session file');

  const reopened = await fixture.openLane({ ...fixture.options, sessionId });
  const after = reopened.projection();

  assert.deepEqual(after.parts.map(shape), before.parts.map(shape),
    'the reopened lane replays the same parts, in the same order, with the same identities');
  assert.deepEqual(after.parts.map((part) => part.sequence), before.parts.map((part) => part.sequence),
    'sequence is derived from the transcript walk, so it survives the restart unchanged');
  assert.deepEqual(after.parts.map((part) => part.sequence), after.parts.map((_, index) => index),
    'sequence is dense and starts at 0 — a downstream layer can trust it as an index');
});

test('G3 · the projected order is the transcript order, not the wall-clock order', async (t) => {
  const fixture = await createLaneFixture(t, [...READ_THEN_WRITE]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Append one paragraph to the document.' });
  const parts = lane.projection().parts;

  assert.deepEqual(parts.map(shape), [
    'user:Append one paragraph to the document.',
    'tool:read_script:call-read:completed',
    'tool:write_script:call-write:completed',
    'text:I read the document and appended one paragraph.',
  ]);
  // `entrySeq` 单调不减，是「我们走的是转录本身，不是自己攒的一个数组」的凭据。
  const entrySeqs = parts.map((part) => part.entrySeq);
  assert.deepEqual([...entrySeqs].sort((a, b) => a - b), entrySeqs);
  // 工具真的跑了。少了这条，一个把工具调用画出来但从不执行的实现也能通过上面全部断言。
  assert.match(fixture.document.text(), /And then the door opened\.$/);
});

test('the tool call and its result carry the same id, so the panel joins them without a second truth', async (t) => {
  const fixture = await createLaneFixture(t, [...READ_THEN_WRITE]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Append one paragraph to the document.' });
  const parts = lane.projection().parts;
  const tools = parts.filter((part) => part.kind === 'tool');
  assert.deepEqual(tools.map((part) => part.toolCall.toolCallId), ['call-read', 'call-write']);
  assert.ok(tools.every((part) => part.toolCall.status === 'completed'));
});

test('a refused tool never runs, and the user\'s own sentence reaches the model verbatim as the tool result', async (t) => {
  const REFUSAL = '不对，横屏。先把画幅问清楚再动文稿。';
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-blocked', name: 'write_script', arguments: { where: 'end', content: 'unapproved' } }] },
    { type: 'text', text: 'Understood, I will not append that.' },
  ], mustConfirm());
  const lane = await fixture.openLane(fixture.options);
  const documentBefore = fixture.document.text();

  // 用户在卡上按「不要」并打了一句话。这是四个动作里的第三个（方案 §1.1）。
  const answered = new Promise<void>((resolve) => {
    const stop = lane.subscribe((projection) => {
      if (!projection.pending) return;
      stop();
      void lane.execute({ kind: 'approval', toolCallId: projection.pending.toolCallId, action: 'deny', reason: REFUSAL })
        .then(() => resolve());
    });
  });
  await Promise.all([lane.execute({ kind: 'prompt', text: 'Append something.' }), answered]);

  assert.equal(fixture.document.text(), documentBefore, 'a refused tool does not reach the domain port');
  const parts = lane.projection().parts;
  assert.equal(lane.projection().pending, undefined, 'the card is gone once it is answered');
  const result = parts.find((part) => part.kind === 'tool');
  assert.ok(result && result.toolCall.status === 'failed', 'the refused call settles as a failed ACP tool call');
  const resultText = result.toolCall.content?.[0]?.type === 'content' && result.toolCall.content[0].content.type === 'text'
    ? result.toolCall.content[0].content.text : '';
  assert.equal(resultText, REFUSAL,
    'the user\'s own sentence is what the model reads — not an error code, and not a paraphrase');

  // 宿主的审批记录骑在**同一条**转录上，排在被拒的那次调用之前（岔路 2 = B）。
  const note = parts.find((part) => part.kind === 'host-note');
  assert.ok(note && note.noteType === LANE_APPROVAL_NOTE_TYPE);
  assert.deepEqual(note.data, { toolCallId: 'call-blocked', toolName: 'write_script', decision: 'denied', reason: REFUSAL });

  // 而且它**不复制**工具正文：note 里只有 id 与那一句理由，没有第二份结果。
  const wire = fixture.http.requests.at(-1)?.body as { messages?: Array<{ role: string; content: unknown }> };
  const rendered = JSON.stringify(wire?.messages ?? []);
  assert.equal(rendered.split(REFUSAL).length - 1, 1,
    'the reason appears once in the next request — a projected custom entry would say it twice');
});

test('the running tool is marked running while it is in flight, and settles when the result lands', async (t) => {
  let release: (() => void) | undefined;
  const inFlight = new Promise<void>((resolve) => { release = resolve; });
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-slow', name: 'read_script', arguments: {} }] },
    { type: 'deferred', beforeReply: async () => { await inFlight; return { type: 'text', text: 'Done.' }; } },
  ]);
  const lane = await fixture.openLane(fixture.options);

  const seenRunning: boolean[] = [];
  lane.subscribe((projection) => {
    const call = projection.parts.find((part) => part.kind === 'tool');
    if (call) seenRunning.push(call.toolCall.status === 'in_progress');
  });
  const turn = lane.execute({ kind: 'prompt', text: 'Read it.' });
  release?.();
  await turn;

  assert.ok(seenRunning.includes(true), 'the panel saw the tool as running at least once');
  const settled = lane.projection().parts.find((part) => part.kind === 'tool');
  assert.equal(settled?.toolCall.status, 'completed', 'a settled tool is no longer running');
});

test('reopening a session id that is not on disk fails loudly instead of silently starting a new one', async (t) => {
  const fixture = await createLaneFixture(t, []);
  await assert.rejects(() => fixture.openLane({ ...fixture.options, sessionId: 'nope-not-a-session' }),
    /not on disk/, 'a missing history is an error, not an empty panel that looks normal');
});

// —— 跨层契约：真 pi 转录 → 一份落盘的投影夹具 → 渲染层的 v4 积木 ——
//
// 新旧两条通路的接缝是 `LaneProjection`。它的两侧住在两套不同的编译世界里
// （主进程是 NodeNext 的 ESM 岛，渲染层是 vite/vitest），所以没有一条测试能一口气
// 从 pi 跑到 v4 组件。硬把它们塞进同一个 runner 只会得到一份互相 mock 的假闭环。
//
// 于是把接缝**物化**成一份夹具：这条测试证明「真 pi 产出的投影长这样」，
// `src/workbench/ai/lane/laneViewModel.fixture.test.ts` 证明「长这样的投影投出那些积木」。
// 两条测试共用同一个文件，谁先漂谁先红——比一个互相 mock 的端到端强。
test('the live projection matches the checked-in fixture the renderer layer is tested against', async (t) => {
  const fixture = await createLaneFixture(t, [...READ_THEN_WRITE]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Append one paragraph to the document.' });

  // 从仓库根解析，不从 `import.meta.url`：编译产物住在 `.tmp/` 下，夹具 JSON 不跟着搬。
  const projection = lane.projection();
  await lane.close();
  const entries = await readFixtureNativeEntries(fixture.projectDir);
  const ids = new Map(entries.filter(entry => entry.id).map(entry => [entry.id, `native-entry-${entry.seq}`]));
  assert.equal(ids.size, entries.filter(entry => entry.id).length, 'native ids are unique');
  for (const part of projection.parts) {
    const native = entries.find(entry => entry.seq === part.entrySeq);
    assert.ok(native, 'each projected entrySeq belongs to the native log');
    assert.equal(part.entryId, native.id, 'projection retains the exact native entry id');
  }
  const normalize = (key: string, value: unknown) => {
    if (['entryId', 'resultEntryId', 'retryInputEntryId', 'continuationEntryId', 'turnId', 'before'].includes(key) && typeof value === 'string') {
      assert.ok(ids.has(value), `${key} must refer to an actual native entry`);
      return ids.get(value);
    }
    // 撤销键按本机系统说；样例存的是 Mac 那份，比对前按软件自己的取法换过去。
    return typeof value === 'string' ? value.replaceAll(undoShortcut(process.platform), undoShortcut('darwin')) : value;
  };
  assert.equal(projection.usage.turnId, projection.parts.find(part => part.kind === 'user')?.entryId);
  const actual = JSON.parse(JSON.stringify(projection, normalize));
  const fixturePath = join(process.cwd(), 'tests/agent-runtime/__fixtures__/lane-projection.json');
  if (process.env.NOMI_UPDATE_LANE_PROJECTION_FIXTURE === '1') {
    await writeFile(fixturePath, `${JSON.stringify(actual, null, 2)}\n`);
  }
  const expected = JSON.parse(await readFile(fixturePath, 'utf8')) as unknown;
  assert.deepEqual(actual, expected,
    'regenerate tests/agent-runtime/__fixtures__/lane-projection.json when the wire shape changes on purpose');
});

// —— 流式中途：0.84.0 delta-only（上游 #7290）在这条通路上是什么形状 ——
//
// 那次破坏性变更把 JSON/RPC 流的 `message_update` 改成**只带增量**，移除了累积的 `message`。
// 一个靠读 `event.message` 画字的宿主不会崩、不会报错——它只是**什么都不画**或者只画最后
// 那一小段，而 `message_end` 照常到达，所以**最终转录完全正确**。教科书式的「最终态全绿、
// 中间过程死掉」，也就是说：上面每一条断言对这个 bug 都是绿的。
//
// 我们这条通路把累积交给 pi 自己的归约器（`reduceLaneSnapshot` 的 `message_update` 分支：
// `operation.streamingMessage = event.message`），投影只读 `snapshot.operation.streamingMessage`。
// 这条测试钉的就是那个选择的**可观察后果**：中途每一帧都是最终文字的前缀。
// 一个直接画 delta 的实现会在第二帧画出 `the document.`——它不是前缀，当场红。
test('every mid-stream frame is a prefix of the final text — deltas are accumulated by pi, not re-rendered by us', async (t) => {
  const chunks = ['I read ', 'the document', ' and left it alone.'];
  const full = chunks.join('');
  const fixture = await createLaneFixture(t, [{ type: 'text', text: full, chunks }]);
  const lane = await fixture.openLane(fixture.options);

  const streamed: string[] = [];
  lane.subscribe((projection) => {
    for (const part of projection.parts) {
      if (part.kind === 'assistant-text' && part.streaming) streamed.push(part.text);
    }
  });
  await lane.execute({ kind: 'prompt', text: 'Read the document.' });

  const seen = [...new Set(streamed)];
  // 先证明这条断言不是空转：只采到一帧的话，「每帧都是前缀」自动为真而我们什么也没证。
  assert.ok(seen.length >= 2, `expected to observe several mid-stream frames, saw ${JSON.stringify(seen)}`);
  for (const frame of seen) {
    assert.ok(full.startsWith(frame), `mid-stream frame ${JSON.stringify(frame)} is not a prefix of ${JSON.stringify(full)}`);
  }
  assert.equal(seen.at(-1), full, 'the last frame before the message lands is the whole text');

  // 落定之后那一段不再是 streaming，且文字一字不差——中途的帧没有污染最终转录。
  const settled = lane.projection().parts.filter((part) => part.kind === 'assistant-text');
  assert.deepEqual(settled.map((part) => [part.text, part.streaming]), [[full, false]]);
});
