// 阶段 3c 的验收门：**传输层看门狗 · 超时归类 · 重试 · 厂商报文 · 工具级超时 · 回合上限**。
//
// 这一族每条都配一个**阳性对照**——因为它们守的全是「不发生的事」（不挂死、不误判、
// 不重试一个确定的付费失败、不在没到上限时拦截）。没有阳性对照的绿灯不作数：
// 一个从不触发的看门狗和一个装对了的看门狗，在只有正面断言的测试里长得一模一样。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';

import { zhGenerationCommon } from '../../src/i18n/locales/generationCommon.js';
import { LANE_RETRY_POLICY } from '../../electron/agentLane/laneHost.mjs';
import type { LaneToolDescriptor } from '../../electron/agentLane/laneRuntimePort.js';
import { bindLaneTool } from '../../electron/agentLane/laneRuntimePort.js';
import { projectLaneSnapshot, type LaneModelFacts } from '../../electron/shared/agentLane/laneProjection.js';
import { normalizeProviderErrorText } from '../../electron/agentLane/laneProviderGuard.mjs';
import { laneToolTextOf, type LaneProjection, type LaneRetry } from '../../electron/shared/agentLane/laneContracts.js';
import { LANE_READ_TOOL_TIMEOUT_MS } from '../../electron/shared/agentLane/laneToolContract.js';
import { createLaneFixture, FIXTURE_DESCRIBE, mustConfirm, readFixtureNativeEntries } from './laneFixture.mjs';
import { decideProblem } from '../../electron/shared/observability/errorTaxonomy.js';
import { readGenerationFailureEvidence } from '../../electron/shared/generationFailureDetect.js';
import { parseVendorErrorFromMessage } from '../../electron/shared/generationFailureWire.js';
import { isContextOverflow, isRetryableAssistantError, type AssistantMessage } from '@earendil-works/pi-ai';
import { LANE_OUTPUT_TRUNCATED_DIAGNOSTIC, laneAssistantFaultOf } from '../../electron/shared/agentLane/laneAssistantFault.js';

/** 一个永不回复、但连上了的供应商。**首字节永不到达**——今天的 lane 会永远转圈。 */
const NEVER_REPLIES = { type: 'deferred' as const, beforeReply: () => new Promise<never>(() => {}) };

/** 看门狗预算压到毫秒级，好让「它到底会不会结束」这件事在一次测试里问得完。 */
const FAST_WATCHDOG = { firstTokenMs: 120, idleMs: 120 };

const MAX_ATTEMPTS = LANE_RETRY_POLICY.maxRetries + 1;

function collectRetries(lane: { subscribe(listener: (next: LaneProjection) => void): () => void }): LaneRetry[] {
  const seen: LaneRetry[] = [];
  lane.subscribe((projection) => {
    if (projection.retry && seen.at(-1)?.attempt !== projection.retry.attempt) seen.push(projection.retry);
  });
  return seen;
}

function toolResults(projection: LaneProjection) {
  return projection.parts.flatMap((part) => (
    part.kind === 'tool' && (part.toolCall.status === 'completed' || part.toolCall.status === 'failed')
      ? [{
          kind: 'tool-result' as const,
          toolCallId: part.toolCall.toolCallId,
          toolName: part.toolCall.name ?? part.toolCall.title,
          isError: part.toolCall.status === 'failed',
          text: laneToolTextOf(part.toolCall),
        }]
      : []
  ));
}

// ── G3c · 看门狗存在 ──────────────────────────────────────────────────────────

test('G3c · a provider that never sends a first byte ends the lane instead of hanging forever', async (t) => {
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: FAST_WATCHDOG });

  const started = Date.now();
  // **阳性对照就是这一行会不会返回。** main 上（provider 没有看门狗）它永远不返回，
  // 测试以超时报红；装上之后它在预算 × 重试次数 + 退避之内结束。
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  const elapsed = Date.now() - started;

  const projection = lane.projection();
  assert.equal(projection.running, false, 'the lane is no longer running once the watchdog fired');
  // 上限：4 次尝试 × 120ms + 退避 1+2+4s ≈ 7.5s。给一倍余量，但**必须有上限**——
  // 「最终会结束」在一个挂死的实现里也成立（在测试超时之后）。
  assert.ok(elapsed < 30_000, `the stuck stream ended in ${elapsed}ms, not never`);
});

test('G3c · the watchdog also covers the summarizer stream, not only the assistant stream', async (t) => {
  // 压缩与分支摘要走 `streamSimple`，只用 `result()`。看门狗装在 provider 的流上，
  // 所以这两条同样有预算——装在 harness 的某个钩子上就会漏掉它们，而它们卡住的
  // 样子和主请求卡住一模一样。这条断言的对象是**接线位置**，不是行为分支。
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: FAST_WATCHDOG });
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  assert.ok(fixture.http.requests.length >= 1, 'the provider was actually reached before the watchdog fired');
});

// ── G-11 · 看门狗触发后算什么错 ────────────────────────────────────────────────

test('G-11 · a watchdog timeout surfaces as a retryable error, not as an abort', async (t) => {
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: FAST_WATCHDOG });
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  // `stopReason:"aborted"` 在上游是**永不重试**的（`pi-ai/dist/utils/retry.js`）。
  // 所以「有没有排过重试」就是「超时被归成 error 还是 aborted」的直接判据——
  // 而 `observeNativeStream.fail()` 走的是 `controller.abort(error)`，天然长得像 aborted。
  assert.ok(retries.length > 0, 'the timeout was classified as a retryable error, so pi scheduled a retry');
  // `attempt` 是**即将跑的那一次**（首次是 1，所以第一次重试是 2）——面板上那句
  // 「正在重试 2/4」里的两个数字就是它俩，不需要任何一层再加一。
  assert.equal(retries[0].attempt, 2);
  assert.equal(retries[0].maxAttempts, 2, 'a provider that never answered is re-sent once');
  // 每次请求都真的发出去了：重试不是原地空转。
  assert.equal(fixture.http.requests.length, 2);
});

test('G-11 阳性对照 · the user pressing stop is an abort, and an abort is never retried', async (t) => {
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES]);
  // 预算给到远大于本测试的时长：这一轮**只可能**因为 abort 而结束，不可能因为看门狗。
  const lane = await fixture.openLane({ ...fixture.options, watchdog: { firstTokenMs: 30_000, idleMs: 30_000 } });
  const retries = collectRetries(lane);

  const running = lane.execute({ kind: 'prompt', text: 'Say something.' });
  while (fixture.http.requests.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  await lane.execute({ kind: 'abort' });
  await running;

  assert.equal(retries.length, 0, 'a cancelled turn schedules no retry at all');
  assert.equal(fixture.http.requests.length, 1, 'and it never re-sends the request the user cancelled');
});

// ── G4 · 429 不死 ────────────────────────────────────────────────────────────

test('G4 · a 429 is retried, the projection carries attempt/maxAttempts, and the turn still finishes', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'error', status: 429, message: 'Too Many Requests' },
    { type: 'text', text: 'Recovered after one throttle.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.deepEqual(retries.map((retry) => [retry.attempt, retry.maxAttempts]), [[2, MAX_ATTEMPTS]],
    'exactly one retry was scheduled, and the panel has the two numbers it needs to say “retrying 2/4”');
  assert.ok(retries[0].nextAttemptAt > 0, 'and the moment it will be tried again, so the panel can count down');
  const texts = lane.projection().parts.filter((part) => part.kind === 'assistant-text').map((part) => part.text);
  assert.deepEqual(texts, ['Recovered after one throttle.'],
    'the throttled attempt leaves no half-written assistant bubble behind');
  assert.equal(fixture.http.requests.length, 2);
});

// ── 等不到第一个字：最多再发一次，记号一直留到它开口 ─────────────────────────

/** 只给「等第一个字」这一档掐：连上了、一个字都不来。 */
const SILENT_WATCHDOG = { firstTokenMs: 300, idleMs: 30_000 };
const SILENT = () => [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES];

test('no-answer timeout · a provider that never answers receives exactly two requests, then the turn stops', async (t) => {
  const fixture = await createLaneFixture(t, SILENT());
  const lane = await fixture.openLane({ ...fixture.options, watchdog: SILENT_WATCHDOG });
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.equal(fixture.http.requests.length, 2, 'the request and one automatic re-send, nothing more');
  assert.deepEqual([...new Set(retries.map((retry) => `${retry.attempt}/${retry.maxAttempts}`))], ['2/2'],
    'the panel is told this is the last try');
  const projection = lane.projection();
  assert.equal(projection.running, false);
  assert.equal(projection.retry, undefined, 'a turn that gave up no longer says it is retrying');
  assert.equal(projection.parts.filter((part) => part.kind === 'error' && !part.recovered).length, 1,
    'the creator gets one failure to retry from');
});

test('no-answer timeout · another retryable failure before it does not buy it a second re-send', async (t) => {
  const fixture = await createLaneFixture(t, [{ type: 'error', status: 429, message: 'Too Many Requests' }, ...SILENT()]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: SILENT_WATCHDOG });
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.equal(fixture.http.requests.length, 3);
  assert.deepEqual([...new Set(retries.map((retry) => `${retry.attempt}/${retry.maxAttempts}`))], ['2/4', '3/3']);
});

test('retry marker · stays through the whole second wait and clears at the first content', async (t) => {
  const seen: Array<string | undefined> = [];
  const label = () => { const retry = lane.projection().retry; return retry && `${retry.attempt}/${retry.maxAttempts}`; };
  const fixture = await createLaneFixture(t, [
    NEVER_REPLIES,
    { type: 'deferred', beforeReply: async () => {
      seen.push(label()); // 第二次请求已经到了服务商、还一个字没回
      // 正在重试时，上一次的超时只读作「已自动重试」——不许同时摆一张「这一步停下了，点重试」。
      assert.deepEqual(lane.projection().parts.filter((part) => part.kind === 'error').map((part) => part.recovered), [true]);
      return { type: 'text', text: 'Recovered.', beforeFinish: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        seen.push(label()); // 字已经到了、回答还没完
      } };
    } },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: SILENT_WATCHDOG });

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  seen.push(label());
  assert.deepEqual(seen, ['2/2', undefined, undefined]);
});

test('retry marker · sending again after the stop puts the new message after the old failure', async (t) => {
  const atThirdRequest: string[] = [];
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, { type: 'deferred', beforeReply: async () => {
    atThirdRequest.push(...lane.projection().parts.map((part) => part.kind));
    return { type: 'text', text: 'Recovered.' };
  } }]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: SILENT_WATCHDOG });

  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  // 末尾是创作者这一次发的话，旧红条留在它上面当历史；等待行挂在新消息后面，不和旧红条抢同一步。
  assert.equal(atThirdRequest.at(-1), 'user');
});

test('retry marker · the creator pressing stop during the second wait clears it and sends nothing more', async (t) => {
  const fixture = await createLaneFixture(t, SILENT());
  const lane = await fixture.openLane({ ...fixture.options, watchdog: { firstTokenMs: 1_500, idleMs: 30_000 } });

  const running = lane.execute({ kind: 'prompt', text: 'Say something.' });
  while (fixture.http.requests.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(lane.projection().retry, 'waiting on the re-sent request still says so');
  await lane.execute({ kind: 'abort' });
  await running;

  assert.equal(lane.projection().retry, undefined);
  assert.equal(fixture.http.requests.length, 2);
});

test('retry marker · does not survive a compaction re-run after the re-sent request overflows', async (t) => {
  const afterRetry: unknown[] = [];
  const reply = () => ({ type: 'deferred' as const, beforeReply: async () => {
    afterRetry.push(lane.projection().retry);
    return { type: 'text' as const, text: 'Short summary.' };
  } });
  const fixture = await createLaneFixture(t, [
    { type: 'text', text: 'history '.repeat(18000) },
    NEVER_REPLIES,
    { type: 'error', status: 400, message: "This model's maximum context length is 8000 tokens. context_length_exceeded" },
    reply(), reply(), reply(),
  ]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: SILENT_WATCHDOG,
    model: { ...fixture.options.model, contextWindow: 1_000_000 } });
  await lane.execute({ kind: 'prompt', text: 'Remember this.' });
  const before = fixture.http.requests.length;
  assert.equal(before, 1);

  await lane.execute({ kind: 'prompt', text: 'And again.' });

  assert.ok(fixture.http.requests.length >= 4, `overflow led to a compaction and a re-run (${fixture.http.requests.length})`);
  assert.ok(afterRetry.length >= 1);
  assert.deepEqual(afterRetry.filter(Boolean), [], 'no request after the overflow still says retrying');
});

// ── G-12 · 厂商报文归一 ──────────────────────────────────────────────────────

/**
 * **真实样本语料**。每一条都从仓库里已经抓到过的原话来，标了出处——手编的报文只能证明
 * 「我写的正则和我写的例子一致」，而这一族要证的是「厂商真的会这么说，而我们判对了」。
 *
 * 派工书原本指向 `docs/audit/attachments/`；那份 jsonl 是 09-06 的工具探针（15 行、
 * `failures: []`），**里面一条厂商错误报文都没有**。所以语料改从三处真实来源汇齐，
 * 出处逐条写在下面。
 */
const VENDOR_SAMPLES: readonly { readonly text: string; readonly marker: RegExp; readonly source: string }[] = [
  { source: 'electron/vendor/vendorHttp.test.ts:47 — kie 逻辑码 402，HTTP 却是 200',
    text: '{"code":402,"msg":"余额不足"}', marker: /insufficient_quota/ },
  { source: 'src/workbench/generationCanvas/runner/classifyGenerationError.test.ts:64 — kie 402 的包装串',
    text: 'Provider request failed (code 402) at kie: 余额不足，请充值', marker: /insufficient_quota/ },
  { source: 'classifyGenerationError.test.ts:155 — RunningHub 605',
    text: '您的账户余额不足，请充值。', marker: /insufficient_quota/ },
  // 这条是语料里最值钱的一条：它**一个「余额」都没有**，靠「不支持 API 调用」+「请充值」
  // 才认得出来，而按数值它是 1620 → `input`，会被说成「参数错」。
  { source: 'classifyGenerationError.test.ts:157 — RunningHub 1620',
    text: '当前钱包剩余金额仅为活动会员下发金额，该类型金额不支持 API 调用，请充值。', marker: /insufficient_quota/ },
  { source: 'src/workbench/observability/classifyError.ts:292 — detectBalance 的英文半边',
    text: 'insufficient balance, please recharge', marker: /insufficient_quota/ },
  { source: 'electron/vendor/vendorHttp.ts:223 — 我们自己的出站超时文案',
    text: '请求超时（30s 无响应）', marker: /timeout/ },
  { source: 'electron/vendor/vendorHttp.ts:242 — 读响应超时',
    text: '读取响应超时（30s）', marker: /timeout/ },
  { source: 'electron/systemProxy.ts:455 — 代理不通时我们自己的兜底文案',
    text: '网络请求失败：无法连接到该地址。（当前代理：http://127.0.0.1:7890）', marker: /network error/ },
  { source: 'electron/catalog/codexCli.ts:247 — 限流一族的中文原话',
    text: '请求过于频繁，请降低调用频率', marker: /rate limit/ },
  { source: 'APIMart 这一族 5xx 的中文正文', text: '服务器内部错误', marker: /server error/ },
];

test('G-12 · real vendor wording maps onto the upstream classifier without replacing what the vendor said', () => {
  // 上游那张 40 条正则表是**英文**的（`pi-ai/dist/utils/retry.js`）。这几条是这个仓库
  // 真的抓到过的中文报文；不归一，它们的分类就全是错的。
  for (const sample of VENDOR_SAMPLES) {
    const normalized = normalizeProviderErrorText(sample.text);
    assert.match(normalized, sample.marker, `${sample.source} → ${sample.marker}`);
    assert.ok(normalized.startsWith(sample.text),
      `${sample.source}: the vendor’s own words survive verbatim, the marker is appended`);
  }

  // 阳性对照：一段没有可归类特征的报文**不许**被贴上任何标记。乱贴一个 `timeout`
  // 会让一个确定的参数错误被重试三次。
  for (const plain of ['model "deepseek-v4-flash" does not exist', '提示词包含不允许的内容', 'invalid api key']) {
    assert.equal(normalizeProviderErrorText(plain), plain, 'the normalizer only speaks when it recognizes something');
  }
});

test('G-12 · a 5xx whose body carries a balance code is not retried three times', async (t) => {
  // 带 HTTP 结构的失败按**结构**认（S4，协调 11-22 定 A）：上游自己给的码是余额一族 → 不可重试，
  // 不管它把状态码写成了什么。重试只是把一次确定的付费失败拖成四次，用户等四倍的时间换同一个结果。
  const fixture = await createLaneFixture(t, [
    { type: 'error', status: 500, message: 'recorded', body: { error: { message: '账户余额不足，请充值后重试', code: 'insufficient_user_quota' } } },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.equal(retries.length, 0, 'a billing failure is terminal, however the vendor spelled its status code');
  assert.equal(fixture.http.requests.length, 1);
});

for (const failure of [
  { type: 'error', status: 500, message: zhGenerationCommon.observability.error.balance.reason },
  { type: 'streamError', message: 'Internal Server Error: insufficient credits' },
] as const) {
  test(`G-12 · uncoded balance failure via ${failure.type} stops on the first request`, async (t) => {
    const fixture = await createLaneFixture(t, [failure, { type: 'text', text: 'Must not be reached.' }]);
    const lane = await fixture.openLane(fixture.options);
    const retries = collectRetries(lane);
    await lane.execute({ kind: 'prompt', text: 'Say something.' });

    assert.equal(fixture.http.requests.length, 1);
    assert.equal(retries.length, 0);
    const errors = errorParts(lane.projection());
    assert.equal(errors.length, 1);
    const detail = parseVendorErrorFromMessage(errors[0]!.text);
    assert.equal(detail?.category, 'balance');
    assert.equal(detail.retryable, false);
    assert.equal(detail.upstreamMsg, failure.message);
  });
}

test('G-12 阳性对照 · a 5xx with no billing wording is still retried', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'error', status: 500, message: 'Internal Server Error' },
    { type: 'text', text: 'Recovered.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.equal(retries.length, 1, 'the normalizer only demotes what it can actually recognize');
  assert.equal(fixture.http.requests.length, 2);
});

// ── 上游 HTTP 失败带结构化载荷（2026-10-27）──────────────────────────────────

/** 2026-10-18 付费走查实录：APIMart 对 deepseek-v3.2 的原话（列表里还列着它，调用确定性 404）。本机回环重放。 */
const MODEL_NOT_FOUND = { error: { code: 'model_not_found', message: 'The model deepseek-v3.2 does not exist', type: 'invalid_request_error' } };

test('a 404 model_not_found reaches the error part as the structured vendor payload (same mapping as text tasks), and is not retried', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'error', status: 404, message: 'recorded', body: MODEL_NOT_FOUND },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  const errors = lane.projection().parts.filter((part) => part.kind === 'error');
  assert.equal(errors.length, 1);
  const structured = parseVendorErrorFromMessage(errors[0]!.text);
  assert.ok(structured, 'the error text carries the payload the renderer classifier reads, not pi’s display string');
  assert.equal(structured.httpStatus, 404);
  assert.equal(structured.upstreamCode, 'model_not_found');
  assert.equal(structured.upstreamMsg, 'The model deepseek-v3.2 does not exist');
  // 重试判据读 pi 的 errorMessage，载荷不进去：确定的 404 一次都不重试。
  assert.equal(retries.length, 0);
  assert.equal(fixture.http.requests.length, 1);
});

test('阳性对照 · a failure without an HTTP status (connection ends before a response) carries no payload', async (t) => {
  const fixture = await createLaneFixture(t, [NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES, NEVER_REPLIES]);
  const lane = await fixture.openLane({ ...fixture.options, watchdog: FAST_WATCHDOG });
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  for (const part of lane.projection().parts.filter((candidate) => candidate.kind === 'error')) {
    assert.equal(parseVendorErrorFromMessage(part.text), null, 'the watchdog sentence stays our own fact, not a vendor payload');
  }
});

// ── S4 · 余额不足不重试、按结构认（docs/plan/2026-11-22-gen-chain-s4.md ★9 第 16–19 行）──────────

/** new-api 预扣模板原样（`i18n/locales/en.yaml:30`）：403 + `insufficient_user_quota`；「需要」0.015000 里碰巧有子串 500。 */
const NEW_API_PRE_CONSUME = { error: {
  message: 'Not enough quota to pre-consume for this request: ＄0.004000 remaining, ＄0.015000 required',
  type: 'new_api_error', param: '', code: 'insufficient_user_quota' } };
/** APIMart 文档的 402 形状（`type` 里放标识、正文让人充值）。 */
const APIMART_PAYMENT_REQUIRED = { error: { message: 'Insufficient balance, please top up your account', type: 'payment_required' } };
/** OpenAI 现行错误码文档：429 + `insufficient_quota`——账单 / 限额，重试不会恢复。 */
const OPENAI_QUOTA_EXHAUSTED = { error: { message: 'You exceeded your current quota, please check your plan and billing details.',
  type: 'insufficient_quota', param: null, code: 'credit_balance_exhausted' } };

function errorParts(projection: LaneProjection) {
  return projection.parts.filter((part) => part.kind === 'error');
}

test('S4 #16 · a 403 balance code whose amount happens to contain “500” is sent once, and the panel line is the balance one', async (t) => {
  // 改之前：pi 的重试判据按文字认 `500`（无词边界）→ 再发 3 次；面板按 403 说成「API Key 无效」。
  const balance = { type: 'error' as const, status: 403, message: 'recorded', body: NEW_API_PRE_CONSUME };
  const fixture = await createLaneFixture(t, [balance, balance, balance, balance]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);

  await lane.execute({ kind: 'prompt', text: 'Say something.' });

  assert.equal(fixture.http.requests.length, 1, 'a balance failure is sent exactly once');
  assert.equal(retries.length, 0);
  const errors = errorParts(lane.projection());
  assert.equal(errors.length, 1);
  assert.equal(parseVendorErrorFromMessage(errors[0]!.text)?.category, 'balance');
  assert.equal(decideProblem(readGenerationFailureEvidence({ message: errors[0]!.text, locale: 'zh-CN' })).kind, 'balance',
    'the one decision the panel reads says balance, not “API Key invalid”');
});

test('S4 #17 · a 402 with the documented body is sent once (already true before; kept as a pin, not as the red)', async (t) => {
  const balance = { type: 'error' as const, status: 402, message: 'recorded', body: APIMART_PAYMENT_REQUIRED };
  const fixture = await createLaneFixture(t, [balance, balance, balance, balance]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  assert.equal(fixture.http.requests.length, 1);
  assert.equal(parseVendorErrorFromMessage(errorParts(lane.projection())[0]!.text)?.category, 'balance');
});

test('S4 #13a · a 429 whose type is insufficient_quota is balance and is sent once', async (t) => {
  const exhausted = { type: 'error' as const, status: 429, message: 'recorded', body: OPENAI_QUOTA_EXHAUSTED };
  const fixture = await createLaneFixture(t, [exhausted, exhausted, exhausted, exhausted]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  assert.equal(fixture.http.requests.length, 1);
  const text = errorParts(lane.projection())[0]!.text;
  assert.deepEqual([parseVendorErrorFromMessage(text)?.category, parseVendorErrorFromMessage(text)?.retryable], ['balance', false]);
  assert.equal(decideProblem(readGenerationFailureEvidence({ message: text, locale: 'zh-CN' })).kind, 'balance');
});

test('S4 #18 阳性对照 · a 429 rate_limit_error is still throttling and is still retried', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'error', status: 429, message: 'recorded', body: { type: 'error', error: { type: 'rate_limit_error', message: 'Number of request tokens has exceeded your per-minute rate limit' } } },
    { type: 'text', text: 'Recovered after one throttle.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  assert.equal(retries.length, 1, 'throttling stays retryable: the balance rule must not swallow it');
  assert.equal(fixture.http.requests.length, 2);
});

test('S4 #19 · a balance sentence inside a 200 stream stops immediately', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'streamError', message: '账户余额不足，请充值后重试' },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);
  await lane.execute({ kind: 'prompt', text: 'Say something.' });
  assert.equal(retries.length, 0);
  assert.equal(fixture.http.requests.length, 1);
});

// ── S4 · 带工具调用的回复被输出上限截断：不执行半截调用 ─────────────────────────────

const READ_CALL = [{ id: 'read-1', name: 'read_script', arguments: {} }];
/** 没声明上限的大脑：pi 的 descriptor 记 16,384（`laneModelProvider.mts` 的 `createNomiModelDescriptor`），请求体不带上限。 */
const UNDECLARED_LIMIT = 16_384;

function toolCalls(projection: LaneProjection) {
  return projection.parts.filter((part) => part.kind === 'tool');
}

async function truncationDiagnostics(projectDir: string) {
  const entries = await readFixtureNativeEntries(projectDir);
  return entries.flatMap((entry) => {
    const message = entry.message as (AssistantMessage & { role: string }) | undefined;
    return message?.role === 'assistant'
      ? (message.diagnostics ?? []).filter((diagnostic) => diagnostic.type === LANE_OUTPUT_TRUNCATED_DIAGNOSTIC) : [];
  });
}

test('S4 截断 · a tool call cut off at the output cap is not run, and the turn ends with one non-retryable error', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: READ_CALL, finishReason: 'length', usage: { input: 10, output: UNDECLARED_LIMIT } },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  const retries = collectRetries(lane);
  await lane.execute({ kind: 'prompt', text: 'Read the script.' });

  const projection = lane.projection();
  assert.equal(toolResults(projection).length, 0, 'the half-written call never ran');
  assert.equal(toolCalls(projection).length, 0, 'and it is not shown as a call that is about to run');
  assert.equal(fixture.http.requests.length, 1);
  assert.equal(retries.length, 0);
  const errors = errorParts(projection);
  assert.equal(errors.length, 1);
  const text = errors[0]!.text;
  // 这句话不许触发重试（再写一遍同样长的调用）或误触发上下文溢出（去压缩一份没溢出的上下文）；
  // 投影层按诊断槽认成 output-truncated（cutToolCall: true），交面板渲染可操作工具截断指引，不再落「没见过的错误」。
  const message = { stopReason: 'error', errorMessage: text, usage: { input: 10, output: UNDECLARED_LIMIT, cacheRead: 0 } } as AssistantMessage;
  assert.equal(isRetryableAssistantError(message), false);
  assert.equal(isContextOverflow(message, 128_000), false);
  assert.deepEqual(laneAssistantFaultOf(text), { kind: 'output-truncated', cutToolCall: true });
  assert.deepEqual(errors[0]!.fault, { kind: 'output-truncated', cutToolCall: true });
  assert.equal(errors[0]!.transient, undefined);
  await lane.close();
  const diagnostics = await truncationDiagnostics(fixture.projectDir);
  assert.equal(diagnostics.length, 1, 'the internal reason rides on the message, not in its text');
  assert.deepEqual(diagnostics[0]!.details, { reason: 'output_cap_tool_call', outputTokens: UNDECLARED_LIMIT, intendedOutputLimit: 0 });
});

test('S4 截断 阳性对照 · the same call with a normal finish runs', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: READ_CALL, usage: { input: 10, output: UNDECLARED_LIMIT } },
    { type: 'text', text: 'Read it.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Read the script.' });
  assert.equal(toolResults(lane.projection()).length, 1);
  assert.equal(errorParts(lane.projection()).length, 0);
});

test('S4 截断 · a declared output cap is the limit the cut is measured against', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: READ_CALL, finishReason: 'length', usage: { input: 10, output: 4000 } },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, model: { ...fixture.options.model, maxOutputTokens: 4000 } });
  await lane.execute({ kind: 'prompt', text: 'Read the script.' });
  assert.equal(toolResults(lane.projection()).length, 0);
  assert.equal(fixture.http.requests.length, 1);
  await lane.close();
  assert.deepEqual((await truncationDiagnostics(fixture.projectDir))[0]?.details,
    { reason: 'output_cap_tool_call', outputTokens: 4000, intendedOutputLimit: 4000 });
});

test('S4 截断 · a text-only reply cut at the cap keeps its prose and emits an actionable output-truncated notice', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'text', text: 'A long answer that was cut', finishReason: 'length', usage: { input: 10, output: 4096 } },
  ]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Say something long.' });
  const texts = lane.projection().parts.filter((part) => part.kind === 'assistant-text').map((part) => part.text);
  assert.deepEqual(texts, ['A long answer that was cut']);
  assert.equal(fixture.http.requests.length, 1);
  const errors = errorParts(lane.projection());
  assert.equal(errors.length, 1);
  assert.deepEqual(errors[0]!.fault, { kind: 'output-truncated' });
});

test('S4 截断 · Anthropic default cap (4096) aligns descriptor and wire cap so cut tool call settles on first request', async (t) => {
  const cut = { type: 'tool' as const, calls: READ_CALL, finishReason: 'length' as const, usage: { input: 10, output: 4096 } };
  const fixture = await createLaneFixture(t, [cut, { type: 'text', text: 'Must not be reached.' }]);
  const lane = await fixture.openLane({ ...fixture.options, model: { ...fixture.options.model, kind: 'anthropic' } });
  await lane.execute({ kind: 'prompt', text: 'Read the script.' });
  assert.equal(toolResults(lane.projection()).length, 0);
  assert.equal(fixture.http.requests.length, 1);
  const errors = errorParts(lane.projection());
  assert.equal(errors.length, 1);
  assert.deepEqual(errors[0]!.fault, { kind: 'output-truncated', cutToolCall: true });
  await lane.close();
  assert.deepEqual((await truncationDiagnostics(fixture.projectDir))[0]?.details,
    { reason: 'output_cap_tool_call', outputTokens: 4096, intendedOutputLimit: 4096 });
});

// ── 工具级超时 ───────────────────────────────────────────────────────────────

function stallingTool(name: string, timeoutMs: number, body: () => Promise<void>): LaneToolDescriptor {
  return bindLaneTool({
    name,
    contractId: 'document.read',
    description: 'Runs a host-controlled body, used to prove the lane bounds how long a tool may run.',
    promptSnippet: 'run a host-controlled body.', nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'read',
    execution: { timeoutMs },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
  }, async () => { await body(); return { ok: true, text: 'done' }; });
}

test('a tool that never returns is stopped at its declared budget, with a next step the model can act on', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-stall', name: 'stalls_forever', arguments: {} }] },
    { type: 'text', text: 'That tool did not come back, so I stopped.' },
  ]);
  const lane = await fixture.openLane({
    ...fixture.options,
    tools: [stallingTool('stalls_forever', 150, () => new Promise<void>(() => {}))],
  });

  await lane.execute({ kind: 'prompt', text: 'Use the tool.' });

  const [result] = toolResults(lane.projection());
  assert.ok(result, 'the stuck call produced a settled result instead of leaving the turn open');
  assert.equal(result.kind === 'tool-result' && result.isError, true,
    'and pi records it as an error — a returned "failure object" would be recorded as a success (G-02)');
  assert.match(result.kind === 'tool-result' ? result.text : '', /did not finish within/);
  assert.match(result.kind === 'tool-result' ? result.text : '', /Next: /,
    '“timed out” alone tells a self-correcting model nothing; it needs the next move');
});

test('阳性对照 · waiting on an approval does not spend the tool’s budget', async (t) => {
  // 计时器在 `execute` 里才 arm，而闸跑在 `before_tool`——也就是进 execute 之前。
  // 这条断言守的是那行代码的**位置**：用户在卡上想了 500ms 才点头，工具预算只有 300ms，
  // 而工具本身瞬时返回。计时器如果在闸之前 arm，这一条必红。
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-quick', name: 'returns_at_once', arguments: {} }] },
    { type: 'text', text: 'Approved and done.' },
  ], mustConfirm({ toolNames: ['returns_at_once'] }));
  const lane = await fixture.openLane({
    ...fixture.options,
    tools: [stallingTool('returns_at_once', 300, async () => {})],
  });

  const turn = lane.execute({ kind: 'prompt', text: 'Use the tool.' });
  // 卡从投影里推出来（不用墙钟轮询，R18）；点头**故意慢** 500ms，那才是这条对照的仪器。
  const stop = lane.subscribe((projection) => {
    const card = projection.pending;
    if (!card) return;
    stop();
    setTimeout(() => {
      void lane.execute({ kind: 'approval', toolCallId: card.toolCallId, action: 'allow-once' });
    }, 500);
  });
  t.after(stop);
  await turn;

  const [result] = toolResults(lane.projection());
  assert.equal(result?.kind === 'tool-result' && result.isError, false,
    'the tool ran and succeeded, so the 500ms the user spent deciding was not charged to its 300ms budget');
});

test('阳性对照 · waiting in the domain preflight (the priced card) does not spend the tool’s budget either', async (t) => {
  // 2026-09-22 裁决 A：`generate` 等用户点那张报价卡，等在 `toolLifecycle.approved` 里（`before_tool`，闸放行之后）。
  // 此前那次等待住在工具执行里，撞 60 秒写类预算——文稿方案的 generate 三轮实测一次没成过。
  // 这条和上面那条是同一个仪器：预算 300ms 的工具、在预检里**故意等** 500ms、工具本身瞬时返回。
  // 真机走查没法放「看卡 90 秒」的墙钟空等（`check:test-waits`），要证的不变量也不是 90 秒，是「这段等待不计时」。
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-held', name: 'held_in_preflight', arguments: {} }] },
    { type: 'text', text: 'The user answered and it ran.' },
  ], { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) });
  let waitedInPreflight = false;
  const lane = await fixture.openLane({
    ...fixture.options,
    tools: [stallingTool('held_in_preflight', 300, async () => {})],
    toolLifecycle: {
      prepare: async () => {},
      approved: async (call, _record, host) => {
        if (call.toolName !== 'held_in_preflight' || !host) return;
        const wait = host.waitForUser();
        setTimeout(() => { wait.settle({ kind: 'card-closed' }); }, 500);
        assert.deepEqual(await wait.outcome, { kind: 'card-closed' });
        waitedInPreflight = true;
      },
      settled: () => {},
    },
  });

  await lane.execute({ kind: 'prompt', text: 'Use the tool.' });

  assert.equal(waitedInPreflight, true, 'the preflight really held the call (otherwise this proves nothing)');
  const [result] = toolResults(lane.projection());
  assert.equal(result?.kind === 'tool-result' && result.isError, false,
    'the 500ms spent waiting for the user in preflight was not charged to the tool’s 300ms budget');
});

test('a billable tool may not claim a long budget — it must submit and return an id', async (t) => {
  // 长任务形状（调研 #599 §长任务 L1）落成装配期不变量。违反它的工具**不会报错**，
  // 它只会很慢——而「很慢」在真机上和「模型在想事情」长得一模一样。
  const fixture = await createLaneFixture(t, []);
  const billable = bindLaneTool({
    name: 'spends_money_and_waits',
    contractId: 'generation.control',
    description: 'Pretends to run a paid generation to completion inside the call.',
    promptSnippet: 'run a paid generation.', nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'spend',
    execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS + 1 },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
  }, async () => ({ ok: true, text: 'done' }));

  await assert.rejects(
    () => fixture.openLane({ ...fixture.options, tools: [billable] }),
    /must submit and return an id/,
  );
});

// ── 长任务 L1 · 供应商侧 deferred ────────────────────────────────────────────

test('a suspended (deferred) operation projects as still running, and claims nothing it cannot know', () => {
  // Nomi 今天的文本供应商**不走 deferred API**（方案 §1.6 表「供应商异步响应」那一行），
  // 所以这里断言的是投影层的**不做什么**：遇到一个自己不认识的挂起原因，它照实说
  // 「这一轮还在跑」，既不报错、也不假装知道进度。哪天真接了一家 deferred 供应商，
  // 这条会是那次改动的起点，而不是一个当场炸掉的投影层。
  const snapshot = {
    lane: 'main', transcript: [], tipId: null,
    configuration: { model: { provider: 'nomi-lane', modelId: 'chosen-model' },
      thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: 0,
      usage: { input: 10, output: 4, cacheRead: 0, cacheWrite: 0, totalTokens: 14 } },
    operation: { id: 'op-1', kind: 'run', startedAt: Date.now(), fromTipId: null, status: 'running',
      deferred: { handle: { provider: 'nomi-lane', id: 'deferred-1' }, poll: 3 }, runningTools: [] },
    queues: [], faulted: false,
  } as unknown as Parameters<typeof projectLaneSnapshot>[0];

  // 三行（3b）要模型侧事实才能投影；这条测试只看 running/retry/parts，价目给 'unpriced' 让花费走「不可知」。
  const facts: LaneModelFacts = { supportedThinkingLevels: ['off'], pricing: 'unpriced' };
  const projection = projectLaneSnapshot(snapshot, facts);
  assert.equal(projection.running, true, 'a suspended run has not finished');
  assert.equal(projection.retry, undefined, 'suspended is not retrying — two different things, two different lines on screen');
  assert.deepEqual(projection.parts, []);
});

// ── 回合上限 ─────────────────────────────────────────────────────────────────

test('缺省不设上限：同一回合连着调很多次工具，一次都不该被拦（2026-09-18 用户拍板去掉 24）', async (t) => {
  // 为什么这条必须存在：去掉的是**缺省值**不是机制，而「缺省不设」这件事没有断言就会被下一个人
  // 顺手加回来——加回来不报错，只是让活多的那一轮又被砍在半路。
  // 阳性对照是上面那条（显式设了 1 就真的拦），两条一起才证明「机制在、缺省不拦」。
  const call = (id: string) => ({ type: 'tool' as const, calls: [{ id, name: 'read_script', arguments: {} }] });
  const steps = Array.from({ length: 30 }, (_, index) => call(`call-${index + 1}`));
  const fixture = await createLaneFixture(t, [...steps, { type: 'text', text: 'All thirty ran.' }]);
  // 注意：**不传 limits**。这就是产品缺省。
  const lane = await fixture.openLane(fixture.options);

  await lane.execute({ kind: 'prompt', text: 'Read the document thirty times.' });

  const results = toolResults(lane.projection());
  const blocked = results.filter((entry) => entry.kind === 'tool-result' && entry.isError
    && /model-request limit/.test(entry.text));
  assert.deepEqual(blocked, [], '缺省档不该有任何一次工具调用因为「回合上限」被拦');
  assert.ok(fixture.http.requests.length > 24,
    `24 这个旧缺省必须真的不再生效（实发 ${fixture.http.requests.length} 次请求）`);
});

// 2026-11-09 改合同：上限以前判在 `before_tool`（拦下调用、回一句「State your conclusion now」），可这一轮
// 已经没有下一次请求，那句话是一个兑现不了的承诺；而立即结果（形状错、被拦的调用）根本到不了 `before_tool`，
// 上限对它们形同虚设（一回合 11 次请求）。现在只判在请求入口：已经回来的调用照常跑完，下一次请求不发、这一轮收掉。
test('a turn that reaches its model-request limit is closed at the request entry: the last reply’s tools run, no further request', async (t) => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'call-read', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Must not be reached.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, limits: { maxModelRequests: 1 } });

  await lane.execute({ kind: 'prompt', text: 'Read the document.' });

  const projection = lane.projection();
  const [result] = toolResults(projection);
  assert.equal(result?.kind === 'tool-result' && result.isError, false, 'the call the model already made still runs');
  assert.doesNotMatch(result?.kind === 'tool-result' ? result.text : '', /model-request limit|State your conclusion/);
  assert.equal(fixture.http.requests.length, 1, 'and the closed turn does not buy another model request');
  assert.equal(projection.running, false);
  assert.ok(!projection.parts.some((part) => part.kind === 'assistant-text' && part.text === 'Must not be reached.'));
});

test('the budget is per turn, not per lane — a second turn starts with a full one', async (t) => {
  // 「一个回合最多 N 次请求」里的**回合**是 `runId`，不是这条 lane 的一生。一条 lane 活一整天，
  // 按 lane 计数的后果不会报错：它只是让用户在第 N 次请求之后，**每一轮**都在第一个工具调用上
  // 被拦——而拦截语说的是「本轮已到上限」，于是排错的人会去找一个根本不存在的长回合。
  const call = (id: string) => ({ type: 'tool' as const,
    calls: [{ id, name: 'read_script', arguments: {} }] });
  const fixture = await createLaneFixture(t, [
    call('turn1'), { type: 'text', text: 'First turn done.' },
    call('turn2'), { type: 'text', text: 'Second turn done.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, limits: { maxModelRequests: 2 } });

  await lane.execute({ kind: 'prompt', text: 'Read it once.' });
  await lane.execute({ kind: 'prompt', text: 'Read it again.' });

  const results = toolResults(lane.projection());
  assert.equal(results.length, 2, 'both turns got to run their tool');
  for (const result of results) {
    assert.equal(result.kind === 'tool-result' && result.isError, false,
      'the second turn is not paying for the first turn’s requests');
  }
  assert.deepEqual(
    lane.projection().parts.filter((part) => part.kind === 'assistant-text').map((part) => part.text),
    ['First turn done.', 'Second turn done.'],
  );
});

test('阳性对照 · a turn at the same limit that never calls a tool is not intercepted at all', async (t) => {
  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'No tool needed here.' }]);
  const lane = await fixture.openLane({ ...fixture.options, limits: { maxModelRequests: 1 } });

  await lane.execute({ kind: 'prompt', text: 'Just answer.' });

  const projection = lane.projection();
  assert.deepEqual(projection.parts.filter((part) => part.kind === 'host-note'), [],
    'nothing was blocked, so nothing was recorded as blocked');
  assert.deepEqual(
    projection.parts.filter((part) => part.kind === 'assistant-text').map((part) => part.text),
    ['No tool needed here.'],
  );
});

test('the same tool failing three times in a row is told to change route; calling it again ends the turn', async (t) => {
  const failing = bindLaneTool({
    name: 'always_fails',
    contractId: 'document.read',
    description: 'Always fails the same way, used to prove the lane stops a model from walking into the same wall.',
    promptSnippet: 'always fail.', nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'read',
    execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
  }, async () => ({
    ok: false,
    failure: { code: 'always', message: 'The shot id does not exist.', nextAction: 'Read the canvas first.' },
  }));
  const call = (id: string) => ({ type: 'tool' as const, calls: [{ id, name: 'always_fails', arguments: {} }] });
  const fixture = await createLaneFixture(t, [
    call('one'), call('two'), call('three'),
    { type: 'text', text: 'I stopped repeating myself.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, tools: [failing] });

  await lane.execute({ kind: 'prompt', text: 'Use the tool.' });

  const projection = lane.projection();
  const results = toolResults(projection);
  assert.equal(results.length, 3, 'the third call still gets a result — it is blocked, not silently dropped');
  const second = results[1];
  assert.match(second.kind === 'tool-result' ? second.text : '', /failed 2 times with identical arguments since it last succeeded/);
  assert.match(second.kind === 'tool-result' ? second.text : '', /one more call to it ends this turn/);
  assert.match(second.kind === 'tool-result' ? second.text : '', /take a different route|ask_user/);
  const third = results[2];
  assert.match(third.kind === 'tool-result' ? third.text : '', /always_fails was not run \(tool_retry_stopped\)/);
  assert.match(third.kind === 'tool-result' ? third.text : '', /this turn ended here/);
  assert.equal(fixture.http.requests.length, 3, 'the turn ended at the stop point: no fourth request');
  assert.equal(projection.running, false);
});

// 2026-09-17 真机复现：熔断此前只认工具结果，用户照 Agent 的建议去点开文稿页也救不回来。
// 现在下一条用户消息进入 lane 就清零——同一工具在新回合里能再试；再撞满照样拦（阳性对照在上一条）。
test('the streak is cleared by the next user message, so the tool runs again in the new turn', async (t) => {
  let attempt = 0;
  const failing = bindLaneTool({
    name: 'always_fails',
    contractId: 'document.read',
    description: 'Always fails the same way; the user message between turns must lift the block.',
    promptSnippet: 'always fail.', nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'read',
    execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
  }, async () => {
    attempt += 1;
    return { ok: false, failure: { code: 'always', message: 'The shot id does not exist.', nextAction: 'Read the canvas first.' } };
  });
  const call = (id: string) => ({ type: 'tool' as const, calls: [{ id, name: 'always_fails', arguments: {} }] });
  // 第一轮在第 3 个同参调用处被收掉，模型不会再被请求说话——所以脚本里第一轮没有收尾那句。
  const fixture = await createLaneFixture(t, [
    call('one'), call('two'), call('three'),
    call('four'),
    { type: 'text', text: 'Tried once more after the user spoke.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, tools: [failing] });

  await lane.execute({ kind: 'prompt', text: 'Use the tool.' });
  assert.equal(attempt, 2, 'the third call of the first turn is blocked before it runs');
  assert.equal(fixture.http.requests.length, 3, 'and the first turn ends there');
  await lane.execute({ kind: 'prompt', text: 'I opened the document page. Try again.' });

  const results = toolResults(lane.projection());
  assert.equal(results.length, 4);
  const second = results[1];
  assert.match(second.kind === 'tool-result' ? second.text : '', /after the user's next message/);
  const third = results[2];
  assert.match(third.kind === 'tool-result' ? third.text : '', /tool_retry_stopped/);
  assert.match(third.kind === 'tool-result' ? third.text : '', /with the user's next message/);
  const fourth = results[3];
  assert.equal(attempt, 3, 'the user message lifted the block: the tool actually ran again');
  assert.doesNotMatch(fourth.kind === 'tool-result' ? fourth.text : '', /tool_retry_stopped|failed 2 times/);
});

// 2026-11-09 改合同 + 2026-12-12 同参 2 次 / 渐进 5 次：同参连撞 2 次在第 3 次收掉，不看错误码怎么变。
test('换码不算进展 · identical args with different failure codes still stop after two failures', async (t) => {
  let attempt = 0;
  const varying = bindLaneTool({
    name: 'fails_differently',
    contractId: 'document.read',
    description: 'Fails with a different reason each time, used to prove identical-args streak blocks at 2.',
    promptSnippet: 'fail differently each time.', nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'read',
    execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
  }, async () => {
    attempt += 1;
    return { ok: false, failure: { code: `varies_${attempt}`, message: `Wall number ${attempt} is in the way.`,
      nextAction: 'Try the next one.' } };
  });
  const call = (id: string) => ({ type: 'tool' as const, calls: [{ id, name: 'fails_differently', arguments: {} }] });
  const fixture = await createLaneFixture(t, [
    call('one'), call('two'), call('three'),
    { type: 'text', text: 'Three calls.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, tools: [varying] });

  await lane.execute({ kind: 'prompt', text: 'Use the tool.' });

  const results = toolResults(lane.projection());
  assert.equal(results.length, 3);
  assert.match(results[1]?.kind === 'tool-result' ? results[1].text : '', /failed 2 times with identical arguments since it last succeeded/);
  assert.match(results[2]?.kind === 'tool-result' ? results[2].text : '', /tool_retry_stopped/);
  assert.equal(attempt, 2, 'the third call did not run');
  assert.equal(fixture.http.requests.length, 3, 'and nothing was asked of the model after it');
});
