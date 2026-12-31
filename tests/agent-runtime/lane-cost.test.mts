// 三行（花费 / 上下文 / 推理）的三态门：方案 §1.7 与验收门 G3d，以及探针 P4 的单位对账。
//
// **这一族缺陷的形状**：面板上那三行永远是空的，而没有任何一层报错。根因链是三段：
//   ① 目录里没有放 per-token 价的地方（`Model.pricing` 是「生成一次扣多少点」，不是 per-token）；
//   ② 于是 `createNomiProvider` 给 pi 填 `cost: {input:0, …}`，pi 老老实实算出 0；
//   ③ 于是宿主拿 `cost.total > 0` 当「有没有价目」的判据 —— 而 0 同时长得像
//      「免费」「还没花钱」「我们没有价目」三件事。
// 三段各自都自洽、单测全绿、门岗全绿，只有用户会看到一整排空白。所以这里钉的是**三态本身**：
// 每个「不可知」都要说得出理由，每个「有值」都要和手算相等。
//
// 单位（P4 的核心）：`Model.tokenPricing` 是 **USD / 每百万 token**，因为 pi 的 `calculateCost`
// 写死 `rates.input / 1_000_000 * tokens`（`pi-ai/dist/models.js:543-547`）。写成「每千」不会报错，
// 只会让金额差 1000 倍 —— 下面那条手算断言就是为了让那种错当场翻红。
import assert from 'node:assert/strict';
import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';

import { LOCAL_TEXT_VENDOR_KEY } from '../../electron/localRuntime/localTextVendorSeed.js';
import type { LaneMetric } from '../../electron/shared/agentLane/laneContracts.js';
import { createLaneFixture } from './laneFixture.mjs';
import type { FixtureReply } from './httpFixture.mjs';
import { laneSessionDirectory, laneSessionsRoot, openLaneSession, otherChatCosts } from '../../electron/agentLane/laneSession.mjs';
import { deriveLaneTrace, LANE_TRACE_NOTE } from '../../electron/agentLane/laneTrace.mjs';
import { openLaneWorkspace } from '../../electron/agentLane/laneWorkspace.mjs';

/**
 * DeepSeek V4 Flash 官网价（峰价档），2026-09-07 实查
 * <https://api-docs.deepseek.com/quick_start/pricing/>：
 *   cache miss 输入 $0.44 / 1M · 输出 $1.32 / 1M · cache hit 输入 $0.014 / 1M。
 * 与 `electron/catalog/apimartTexts.ts` 里那条 curated 种子逐字相同 —— 两处一起改才算改对。
 */
const V4_FLASH = { inputPerMTokUsd: 0.44, outputPerMTokUsd: 1.32, cacheReadPerMTokUsd: 0.014 } as const;

const SAY_HI: FixtureReply[] = [{ type: 'text', text: 'Done.' }];

/** 三态里那个数；不是 `known` 就抛 —— 让「我以为它有值」当场变成一条失败而不是一个 NaN。 */
function knownValue(metric: LaneMetric, what: string): number {
  assert.equal(metric.state, 'known', `${what} should be known, got ${JSON.stringify(metric)}`);
  return metric.state === 'known' ? metric.value : Number.NaN;
}

// ── P4 · 单位对账 ─────────────────────────────────────────────────────────────

test('P4 · a priced model yields a cost that equals the hand-computed per-million-token amount', async (t) => {
  // 一次回合的用量由假端点自己说了算（`httpFixture` 把它原样发成供应商报文），
  // 所以「模型报了多少」和「我们算了多少」是两个独立来源，不是同一个数字自证。
  const usage = { input: 12_000, output: 3_000, cacheRead: 8_000, cacheWrite: 0 };
  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'Done.', usage }]);
  const lane = await fixture.openLane({ ...fixture.options,
    model: { ...fixture.options.model, tokenPricing: V4_FLASH } });
  await lane.execute({ kind: 'prompt', text: 'Say done.' });

  const cost = knownValue(lane.projection().usage.cost, 'cost');
  // 手算：(12000 × 0.44 + 3000 × 1.32 + 8000 × 0.014) / 1e6
  //     = (5280 + 3960 + 112) / 1e6 = 0.009352 美元。
  const expected = (usage.input * V4_FLASH.inputPerMTokUsd
    + usage.output * V4_FLASH.outputPerMTokUsd
    + usage.cacheRead * V4_FLASH.cacheReadPerMTokUsd) / 1_000_000;
  assert.equal(expected.toFixed(6), '0.009352', 'the hand-computed amount is the one written in the comment');
  assert.ok(Math.abs(cost - expected) < 1e-12, `cost ${cost} should equal the hand-computed ${expected}`);
  // 量级闸：单位写成「每千」会得到 $9.35，写成「每个 token」会得到 $9352。
  // 这条断言比上面那条等式更耐改 —— 它拦的是「把两边一起改错」。
  assert.ok(cost > 1e-6 && cost < 1e-2, `a one-turn cost must land between $1e-6 and $1e-2, got ${cost}`);
});

/**
 * 用量刻意压在 10 万以内，低于没登记窗口时的整理线（约 11 万）：计费断言不应触发摘要请求。
 * 喂一个超过 `contextWindow` 的数字会让 pi 走溢出恢复 + 重试退避，
 * 一条本来 90ms 的测试要空等 7 秒 —— 而它证明的东西一个字都没多。
 */
const CACHE_TOKENS = 100_000;

test('P4 · cache reads are billed at the cache rate, not the input rate', async (t) => {
  // 为什么单独一条：`cacheRead` 便宜一个数量级，把它按输入价算会让金额悄悄高一截 ——
  // 高一截不会像 1000 倍那样显眼，所以需要一条只盯着它的断言。
  const fixture = await createLaneFixture(t, [
    { type: 'text', text: 'Done.', usage: { input: 0, output: 0, cacheRead: CACHE_TOKENS, cacheWrite: 0 } }]);
  const lane = await fixture.openLane({ ...fixture.options,
    model: { ...fixture.options.model, tokenPricing: V4_FLASH } });
  await lane.execute({ kind: 'prompt', text: 'Say done.' });

  const cost = knownValue(lane.projection().usage.cost, 'cost');
  const atCacheRate = (CACHE_TOKENS * V4_FLASH.cacheReadPerMTokUsd) / 1_000_000;
  const atInputRate = (CACHE_TOKENS * V4_FLASH.inputPerMTokUsd) / 1_000_000;
  assert.ok(Math.abs(cost - atCacheRate) < 1e-12,
    `cache-read tokens must bill at the cache rate ($${atCacheRate}), not the input rate ($${atInputRate}); got ${cost}`);
});

test('P4 · an omitted cache rate falls back to the input rate, never to free', async (t) => {
  // 供应商不单列缓存价时，缓存读写就是按输入价结算的。`?? 0` 会把它白送出去 ——
  // 那是一个我们没资格给用户的折扣。
  const fixture = await createLaneFixture(t, [
    { type: 'text', text: 'Done.', usage: { input: 0, output: 0, cacheRead: CACHE_TOKENS, cacheWrite: 0 } }]);
  const lane = await fixture.openLane({ ...fixture.options,
    model: { ...fixture.options.model,
    tokenPricing: { inputPerMTokUsd: V4_FLASH.inputPerMTokUsd, outputPerMTokUsd: V4_FLASH.outputPerMTokUsd } } });
  await lane.execute({ kind: 'prompt', text: 'Say done.' });

  const cost = knownValue(lane.projection().usage.cost, 'cost');
  const atInputRate = (CACHE_TOKENS * V4_FLASH.inputPerMTokUsd) / 1_000_000;
  assert.ok(Math.abs(cost - atInputRate) < 1e-12,
    `an omitted cache rate must bill at the input rate ($${atInputRate}), got ${cost}`);
});

// ── G3d · 三态：不可知 ≠ 0 ────────────────────────────────────────────────────

test('G3d · 首轮：一条回合都还没结算时，三行全部「不可知」，一个 0 都不画', async (t) => {
  const fixture = await createLaneFixture(t, SAY_HI);
  const lane = await fixture.openLane({ ...fixture.options,
    model: { ...fixture.options.model, tokenPricing: V4_FLASH, reasoning: true } });

  // 刻意**不发**任何提示词：这就是用户打开面板的第一眼。
  const { usage } = lane.projection();
  assert.deepEqual(usage.cost, { state: 'unknown', reason: 'no-settled-turn' },
    '有价目、但一分钱都还没花：那个 0 是「还没开始」，不是「花了 0 块」');
  assert.deepEqual(usage.context.tokens, { state: 'unknown', reason: 'no-settled-turn' },
    '首轮估算不含系统提示词与工具 schema，低估几千 token —— 与其画一个低估值，不如说不知道');
  assert.deepEqual(usage.reasoningTokens, { state: 'unknown', reason: 'no-settled-turn' });
});

test('G3d · 无价目模型：花费「不可知」，不是 $0.00；token 那几列照常有数', async (t) => {
  const fixture = await createLaneFixture(t, SAY_HI);
  // 目录里没有这个模型的 per-token 价（DeepSeek V3.2 / V3.1-terminus 就是这种）。
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Say done.' });

  const { usage } = lane.projection();
  assert.deepEqual(usage.cost, { state: 'unknown', reason: 'model-has-no-pricing' });
  // 阳性对照：这一轮**确实**烧了 token。少了这条，一个「什么都报不可知」的实现也能全绿。
  assert.ok(knownValue(usage.context.tokens, 'context') > 0,
    'the same turn must still report a real context number — only the money is unknown');
});

test('G3d · 免费模型：花费是「不适用」，和「不可知」不是同一句话', async (t) => {
  const fixture = await createLaneFixture(t, SAY_HI);
  const lane = await fixture.openLane({ ...fixture.options,
    model: { ...fixture.options.model, free: true } });
  await lane.execute({ kind: 'prompt', text: 'Say done.' });

  assert.deepEqual(lane.projection().usage.cost, { state: 'not-applicable', reason: 'model-is-free' },
    '「查过了，不花钱」和「我们不知道花了多少」是两个答案，面板上说的是两句不同的话');
});

// ── 推理那一行 ────────────────────────────────────────────────────────────────

test('推理：不会思考的模型「不适用」；会思考但供应商没报的「不可知」；报了的才有数', async (t) => {
  const withReasoning = await createLaneFixture(t, [
    { type: 'text', text: 'Done.', usage: { input: 10, output: 40, reasoning: 25 } }]);
  const thinking = await withReasoning.openLane({ ...withReasoning.options,
    model: { ...withReasoning.options.model, reasoning: true } });
  await thinking.execute({ kind: 'prompt', text: 'Think then answer.' });
  assert.equal(knownValue(thinking.projection().usage.reasoningTokens, 'reasoningTokens'), 25,
    '推理 token 只在逐条助手消息上有 —— pi 的会话总计把它丢掉了，所以必须走转录');

  const plain = await createLaneFixture(t, SAY_HI);
  const noThinking = await plain.openLane(plain.options);
  await noThinking.execute({ kind: 'prompt', text: 'Say done.' });
  assert.deepEqual(noThinking.projection().usage.reasoningTokens,
    { state: 'not-applicable', reason: 'model-has-no-reasoning' },
    'getSupportedThinkingLevels 只返回 ["off"] 的模型没有推理这回事 —— 那一行整行不画');
});

test('推理档由 getSupportedThinkingLevels derive；off 被标 null 的模型关不掉思考', async (t) => {
  const plain = await createLaneFixture(t, SAY_HI);
  const off = await plain.openLane(plain.options);
  assert.deepEqual(off.projection().thinking.supportedLevels, ['off'],
    'reasoning:false 的模型只有一档 —— 面板不许给它画一排点不动的档位');

  const gated = await createLaneFixture(t, SAY_HI);
  const lane = await gated.openLane({ ...gated.options, model: { ...gated.options.model,
    // `null` = 这一档这个模型不支持。`off: null` 就是「关不掉思考」。
    reasoning: true, thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high' } } });
  const { thinking } = lane.projection();
  assert.deepEqual([...thinking.supportedLevels], ['low', 'medium', 'high'],
    'thinkingLevelMap[level] === null 的档由 pi 自己剔掉，我们不另列一张表');
  assert.equal(thinking.canTurnOff, false,
    '关不掉思考的模型必须有对应态 —— 画一个按下去不生效的「关闭」比不画更糟');
});

// #424 · 从真实 pi 会话读，不能靠两次面板读数相减。每次测量互不依赖。
const rates = { inputPerMTokUsd: 1, outputPerMTokUsd: 2 };
function dollars(metric: LaneMetric | undefined, micro: number) {
  assert.ok(metric);
  assert.ok(Math.abs(knownValue(metric, 'chat') - micro / 1_000_000) < 1e-12);
}

// 冷开、换对话和删除的命令已返回，此时其他对话还未计入。只等待一次订阅通知。
async function waitProjectCost(workspace: Awaited<ReturnType<typeof openLaneWorkspace>>) {
  const before = workspace.projection().active;
  assert.deepEqual(before.usage.projectCost, { state: 'unknown', reason: 'incomplete-cost-history' });
  const after = await new Promise<typeof before>((resolve, reject) => {
    const stop = workspace.subscribe(next => { stop(); clearTimeout(timer); resolve(next.active); });
    const timer = setTimeout(() => { stop(); reject(new Error('project cost refresh missing')); }, 5000);
  });
  assert.equal(after.lane, before.lane);
  assert.equal(after.usage.turnId, before.usage.turnId);
  assert.deepEqual(after.usage.turnCost, before.usage.turnCost);
  assert.deepEqual(after.usage.cost, before.usage.cost);
}

test('#424 · 一句、会话、全片各算自己的，换模型、换对话、冷开和另一项目不串', async t => {
  const f = await createLaneFixture(t, [10, 20, 30].map(input =>
    ({ type: 'text' as const, text: 'OK', usage: { input, output: 4 } })));
  const model = { ...f.options.model, tokenPricing: rates };
  const live = await openLaneWorkspace({ ...f.options, model });
  try {
    await live.execute({ kind: 'prompt', text: 'one' });
    dollars(live.projection().active.usage.turnCost, 18);
    await live.configureModel({ ...model, tokenPricing: { ...rates, inputPerMTokUsd: 2 } });
    await live.execute({ kind: 'prompt', text: 'two' });
    const usage = live.projection().active.usage;
    dollars(usage.turnCost, 48);
    dollars(usage.cost, 66);
    await live.execute({ kind: 'lane-create', laneName: 'other' });
    await waitProjectCost(live);
    dollars(live.projection().active.usage.projectCost, 66);
    await live.execute({ kind: 'prompt', text: 'three' });
    dollars(live.projection().active.usage.turnCost, 68);
    dollars(live.projection().active.usage.projectCost, 134);
  } finally { await live.close(); }

  const separate = await createLaneFixture(t, []);
  const isolated = await openLaneWorkspace({ ...separate.options, model: undefined });
  try {
    await waitProjectCost(isolated);
    assert.equal(isolated.projection().active.usage.projectCost?.state, 'unknown');
  } finally { await isolated.close(); }

  // 同名目录下即使是合法的 pi 头，别的项目的同一份文件也不纳入本片。
  const original = await openLaneSession({ projectDir: f.projectDir, laneName: 'main', readOnly: true });
  const path = original.session.metadata.path;
  await original.release();
  const folder = laneSessionDirectory(separate.projectDir, 'main');
  await mkdir(folder, { recursive: true });
  const copy = join(folder, basename(path));
  await link(path, copy);
  try {
    assert.deepEqual(await otherChatCosts(separate.projectDir, 'separate', 'other'),
      { state: 'unknown', reason: 'incomplete-cost-history' });
  } finally { await unlink(copy); }

  const cold = await openLaneWorkspace({ ...f.options, model: undefined });
  try {
    dollars(cold.projection().active.usage.turnCost, 68);
    await waitProjectCost(cold);
    dollars(cold.projection().active.usage.projectCost, 134);
    await cold.execute({ kind: 'lane-select', laneName: 'main' });
    cold.previewModel?.(f.options.model);
    dollars(cold.projection().active.usage.turnCost, 48);
    await waitProjectCost(cold);
    dollars(cold.projection().active.usage.projectCost, 134);
    // 两个旧范围的统计尚未完成，照常切回、删掉另一条。不能回放旧对话或旧总额。
    await cold.execute({ kind: 'lane-select', laneName: 'other' });
    dollars(cold.projection().active.usage.turnCost, 68);
    await cold.execute({ kind: 'lane-select', laneName: 'main' });
    dollars(cold.projection().active.usage.turnCost, 48);
    await cold.execute({ kind: 'lane-delete', laneName: 'other' });
    await waitProjectCost(cold);
    dollars(cold.projection().active.usage.projectCost, 66);
  } finally { await cold.close(); }
});

test('#424 · 本地不算平台费，缺价不能由新模型补，已知这一句仍可读', async t => {
  const f = await createLaneFixture(t, [1, 2, 3].map(() => ({ type: 'text' as const, text: 'OK' })));
  const live = await openLaneWorkspace({ ...f.options, model: { ...f.options.model, providerId: LOCAL_TEXT_VENDOR_KEY, authType: 'none', apiKey: undefined } });
  try {
    await live.execute({ kind: 'prompt', text: 'local' });
    assert.deepEqual(live.projection().active.usage.turnCost, { state: 'not-applicable', reason: 'local-assistant' });
    assert.equal(f.http.requests[0]?.headers.authorization, undefined);
    await live.configureModel(f.options.model);
    await live.execute({ kind: 'prompt', text: 'no price' });
    await live.configureModel({ ...f.options.model, tokenPricing: rates });
    await live.execute({ kind: 'prompt', text: 'priced' });
    dollars(live.projection().active.usage.turnCost, 18);
    assert.equal(live.projection().active.usage.projectCost?.state, 'unknown');
  } finally { await live.close(); }
  const cold = await openLaneWorkspace({ ...f.options, model: undefined });
  try {
    dollars(cold.projection().active.usage.turnCost, 18);
    await waitProjectCost(cold);
    assert.deepEqual(cold.projection().active.usage.projectCost, { state: 'unknown', reason: 'incomplete-cost-history' });
  } finally { await cold.close(); }
});

test('#424 · 同一句的多次请求和自动整理都计一次，编辑要点不加钱', async t => {
  const f = await createLaneFixture(t, []);
  const { session, release } = await openLaneSession({ projectDir: f.projectDir });
  const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
  reply.usage.cost.total = 0.000028;
  const summary = { ...reply.usage, cost: { ...reply.usage.cost, total: 0.000007 } };
  try {
    const id = await session.appendMessage({ role: 'user', content: 'one', timestamp: 1 });
    await session.appendMessage(reply);
    // 老会话只写 pi 用量，没有发起条目的备注。
    session.manager.appendUsage('compaction', reply.provider, reply.model, summary);
    const summaryId = await session.appendCompaction('auto', id, 24, {}, true);
    await session.appendMessage({ ...reply, timestamp: 2 });
    await session.appendCustomEntry(LANE_TRACE_NOTE, {
      runId: 'r', fromTipId: null, tipId: session.getTipId(), pricing: 'priced', tools: [],
      model: { provider: reply.provider, model: reply.model }, status: 'completed',
    });
    await session.appendCompaction('edit', id, 48, { editOf: summaryId }, true);
  } finally { await release(); }
  const cold = await openLaneWorkspace({ ...f.options, model: undefined });
  try {
    dollars(cold.projection().active.usage.turnCost, 63);
    dollars(cold.projection().active.usage.cost, 63);
    await waitProjectCost(cold);
    dollars(cold.projection().active.usage.projectCost, 63);
  } finally { await cold.close(); }
});

test('#424 · 旧 Windows 目录只按原表头和文件身份计一次，迁盘不改档', async t => {
  const { projectDir } = await createLaneFixture(t, []);
  // 与 lane-identity-host-path 同一代 v4 格式。C: 仅是历史 cwd 的内容，夹具只写临时项目。
  const folder = join(laneSessionsRoot(projectDir), '--C--nomi-lane-windows-legacy--');
  await mkdir(folder, { recursive: true });
  const id = '11111111-1111-4111-8111-111111111111';
  const file = join(folder, id + '.jsonl');
  const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
  reply.usage.cost.total = 0.000028;
  const transcript = (cwd: string, sessionId = id) => [
    { v: 4, kind: 'header', storageVersion: 1, id: sessionId, cwd, createdAt: 1000 },
    { kind: 'entry', seq: 1, id: 'answer', parentId: null, timestamp: 1001, type: 'message', message: reply },
    { kind: 'entry', seq: 2, id: 'trace', parentId: null, timestamp: 1002, type: 'custom', customType: LANE_TRACE_NOTE,
      data: { runId: 'r', fromTipId: null, tipId: 'answer', pricing: 'priced', status: 'completed', tools: [],
        model: { provider: reply.provider, model: reply.model } } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n';
  const scan = () => otherChatCosts(projectDir, 'current', 'main');
  const cwd = 'C:\\nomi-lane\\windows-legacy';
  const raw = transcript(cwd);
  await writeFile(file, raw);
  dollars(await scan(), 28);
  assert.equal(await readFile(file, 'utf8'), raw);

  const unknown = { state: 'unknown', reason: 'incomplete-cost-history' };
  await writeFile(file, transcript('Z:\\nomi-lane\\windows-legacy'));
  assert.deepEqual(await scan(), unknown);
  await writeFile(file, transcript(cwd, '22222222-2222-4222-8222-222222222222'));
  assert.deepEqual(await scan(), unknown);
  await writeFile(file, raw);
  const modern = laneSessionDirectory(projectDir, 'windows-legacy');
  await mkdir(modern, { recursive: true });
  await writeFile(join(modern, basename(file)), transcript('/nomi-lane/windows-legacy'));
  assert.deepEqual(await scan(), unknown);
});

// ── 上面几条共用的最小构件 ────────────────────────────────────────────────────

function assistant(usage: { input: number; output: number; cacheRead: number; cacheWrite: number }) {
  return {
    role: 'assistant' as const, content: [{ type: 'text' as const, text: 'ok' }],
    api: 'openai-completions' as const, provider: 'nomi-lane', model: 'chosen-model',
    usage: { ...usage, totalTokens: usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'stop' as const, timestamp: 1,
  };
}

test('#424 · 坏备注不能借本轮的价，误指输入行的摘要只算入会话', async t => {
  for (const kind of ['bad-json', 'bad-price', 'input'] as const) {
    const { projectDir } = await createLaneFixture(t, []);
    const { session, sessionId, release } = await openLaneSession({ projectDir });
    try {
      const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
      reply.usage.cost.total = 0.000040;
      const input = await session.appendMessage({ role: 'user', content: 'B', timestamp: 1 });
      const answer = await session.appendMessage(reply);
      const note = kind === 'bad-json' ? '{bad' : JSON.stringify(kind === 'input'
        ? { pricing: 'priced', tipId: input } : { pricing: 'unknown', tipId: answer });
      session.manager.appendUsage('compaction', reply.provider, reply.model,
        { ...reply.usage, cost: { ...reply.usage.cost, total: 0.000007 } }, note);
      await session.appendCustomEntry(LANE_TRACE_NOTE, {
        runId: 'b', fromTipId: null, tipId: session.getTipId(), pricing: 'priced', tools: [],
        model: { provider: reply.provider, model: reply.model }, status: 'completed',
      });
      const costs = session.getStats().chatCosts;
      dollars(costs?.turnCost, 40);
      if (kind === 'input') dollars(costs?.cost, 47);
      else assert.deepEqual(costs?.cost, { state: 'unknown', reason: 'incomplete-cost-history' });
      assert.equal(deriveLaneTrace(session.entries(), sessionId)[0]?.estimatedCostUsd, 0.000040);
    } finally { await release(); }
  }
});

test('#424 · 后台要点晚于回复落账，冷开保留原定价，只加到会话和项目', async t => {
  const f = await createLaneFixture(t, []);
  const { session, release } = await openLaneSession({ projectDir: f.projectDir });
  const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
  reply.usage.cost.total = 0.000028;
  const model = { provider: reply.provider, id: reply.model };
  try {
    await session.appendMessage({ role: 'user', content: 'one', timestamp: 1 });
    const tipId = await session.appendMessage(reply);
    await session.appendCustomEntry(LANE_TRACE_NOTE, {
      runId: 'r', fromTipId: null, tipId, pricing: 'priced', tools: [],
      model: { provider: reply.provider, model: reply.model }, status: 'completed',
    });
    await session.appendUsage('compaction', model, { ...reply.usage, cost: { ...reply.usage.cost, total: 0.000007 } }, { pricing: 'priced', tipId });
  } finally { await release(); }
  const cold = await openLaneWorkspace({ ...f.options, model: undefined });
  try {
    dollars(cold.projection().active.usage.turnCost, 28);
    dollars(cold.projection().active.usage.cost, 35);
    await waitProjectCost(cold);
    dollars(cold.projection().active.usage.projectCost, 35);
  } finally { await cold.close(); }
});

test('#424 · 要点跟发起它的那一句核对，换上、改字、切回分支不串账', async t => {
  const { projectDir } = await createLaneFixture(t, []);
  const { session, sessionId, release } = await openLaneSession({ projectDir });
  const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
  reply.usage.cost.total = 0.000028;
  const model = { provider: reply.provider, id: reply.model };
  const draft = (tipId: string | null, micro: number) => session.appendUsage('compaction', model,
    { ...reply.usage, cost: { ...reply.usage.cost, total: micro / 1e6 } }, { pricing: 'priced', tipId });
  const trace = (runId: string, fromTipId: string | null) => session.appendCustomEntry(LANE_TRACE_NOTE, {
    runId, fromTipId, tipId: session.getTipId(), pricing: 'priced', tools: [],
    model: { provider: reply.provider, model: reply.model }, status: 'completed',
  });
  const check = (turnId: string, turn: number, total: number) => {
    const costs = session.getStats().chatCosts;
    assert.equal(costs?.turnId, turnId);
    dollars(costs.turnCost, turn);
    dollars(costs.cost, total);
    const row = deriveLaneTrace(session.entries(), sessionId).find(row => row.turnId === turnId);
    assert.ok(row && row.estimatedCostUsd !== null);
    assert.equal(Math.round(row.estimatedCostUsd * 1e6), turn);
  };
  try {
    const a = await session.appendMessage({ role: 'user', content: 'A', timestamp: 1 });
    const sent = await session.appendMessage(reply);
    const end = await trace('A', null);
    const b = await session.appendMessage({ role: 'user', content: 'B', timestamp: 2 });
    await draft(sent, 7);
    const summary = await session.appendCompaction('auto', b, 24, {}, true);
    await session.appendMessage({ ...reply, usage: { ...reply.usage, cost: { ...reply.usage.cost, total: 0.000040 } } });
    await trace('B', end);
    await session.appendCompaction('edit', b, 48, { editOf: summary }, true);
    check(b, 40, 75);
    await session.branchTo(end);
    check(a, 28, 75);

    const c = await session.appendMessage({ role: 'user', content: 'C', timestamp: 3 });
    const here = await session.appendMessage(reply);
    await draft(here, 7);
    await draft(null, 11);
    await trace('C', end);
    check(c, 35, 121);
  } finally { await release(); }
});

test('#424 · 未归入回合的要点不能从金额或当前模型猜单价', async t => {
  for (const [basis, expected] of [
    ['unpriced', { state: 'unknown', reason: 'model-has-no-pricing' }],
    ['free', { state: 'not-applicable', reason: 'model-is-free' }],
    ['priced', { state: 'known', value: 0 }],
    [undefined, { state: 'unknown', reason: 'incomplete-cost-history' }],
  ] as const) {
    const f = await createLaneFixture(t, []);
    const { session, release } = await openLaneSession({ projectDir: f.projectDir });
    const reply = assistant({ input: 20, output: 4, cacheRead: 0, cacheWrite: 0 });
    if (!basis) reply.usage.cost.total = 0.000028;
    try {
      if (basis) await session.appendUsage('compaction', { provider: reply.provider, id: reply.model }, reply.usage, { pricing: basis, tipId: null });
      else session.manager.appendUsage('compaction', reply.provider, reply.model, reply.usage);
      assert.deepEqual(session.getStats().chatCosts?.cost, expected);
    } finally { await release(); }
  }
});
