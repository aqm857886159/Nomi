import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage, type AssistantMessageEvent,
  type AssistantMessageEventStream } from '@earendil-works/pi-ai';
import { observeNativeStream, type NativeClock } from '../../electron/agentLane/laneStreamObserver.mjs';
import { LANE_STREAM_WATCHDOG } from '../../electron/agentLane/laneProviderGuard.mjs';

const message = (text = 'Ready'): AssistantMessage => ({ role: 'assistant', content: [{ type: 'text', text }],
  api: 'openai-completions', provider: 'fixture', model: 'chosen', stopReason: 'stop', timestamp: 1,
  usage: { input: 10, output: 4, cacheRead: 2, cacheWrite: 1, totalTokens: 17,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });

class Clock implements NativeClock {
  now = 0;
  timers = new Map<object, { at: number; callback: () => void }>();
  set(callback: () => void, milliseconds: number) {
    const token = {};
    this.timers.set(token, { at: this.now + milliseconds, callback });
    return token;
  }
  clear(timer: unknown) { this.timers.delete(timer as object); }
  advance(milliseconds: number) {
    this.now += milliseconds;
    for (const [token, timer] of this.timers) {
      if (timer.at <= this.now) { this.timers.delete(token); timer.callback(); }
    }
  }
}

function observed(upstream: AssistantMessageEventStream, clock = new Clock()) {
  const events: AssistantMessageEvent[] = [];
  const results: AssistantMessage[] = [];
  const output = observeNativeStream(() => upstream, { clock, firstTokenMs: 300, idleMs: 120,
    onEvent: (event) => events.push(event), onResult: (result) => results.push(result) });
  return { output, events, results, clock };
}

test('one native pump observes prebuffered start and completes a result-only summary consumer', async () => {
  const upstream = createAssistantMessageEventStream();
  const final = message();
  upstream.push({ type: 'start', partial: final });
  upstream.push({ type: 'done', reason: 'stop', message: final });
  const { output, events, results, clock } = observed(upstream);
  assert.equal(await output.result(), final);
  assert.deepEqual(events.map((event) => event.type), ['start', 'done']);
  assert.deepEqual(results, [final]);
  assert.equal(output.result(), output.result(), 'result() is one stable completion promise');
  assert.equal(clock.timers.size, 0);
});

test('ordinary async iteration receives each native event once and retains the original error message', async () => {
  const upstream = createAssistantMessageEventStream();
  const final = { ...message(), stopReason: 'error' as const, errorMessage: 'Provider failed' };
  upstream.push({ type: 'start', partial: final });
  upstream.push({ type: 'error', reason: 'error', error: final });
  const { output, events, results } = observed(upstream);
  const iterated: AssistantMessageEvent[] = [];
  for await (const event of output) iterated.push(event);
  assert.deepEqual(events, iterated);
  assert.equal(await output.result(), final);
  assert.deepEqual(results, [final]);
});

test('first-token timeout wakes iterator and result consumers without a fabricated assistant', async () => {
  const upstream = createAssistantMessageEventStream();
  const { output, events, results, clock } = observed(upstream);
  assert.equal(clock.timers.size, 1, 'the request is watched before upstream progress');
  const rejected = assert.rejects(output.result(), /first.token/i);
  const end = output[Symbol.asyncIterator]().next();
  clock.advance(300);
  await rejected;
  assert.equal((await end).done, true);
  assert.deepEqual(events, []);
  assert.deepEqual(results, []);
  assert.equal(clock.timers.size, 0);
});

test('native activity resets idle and terminal output clears the timer before an arbitrarily long approval', async () => {
  const upstream = createAssistantMessageEventStream();
  const { output, clock } = observed(upstream);
  assert.equal(clock.timers.size, 1);
  const final = message();
  upstream.push({ type: 'start', partial: final });
  await setImmediate();
  clock.advance(100);
  upstream.push({ type: 'text_delta', contentIndex: 0, delta: 'Ready', partial: final });
  await setImmediate();
  clock.advance(100);
  upstream.push({ type: 'done', reason: 'stop', message: final });
  await output.result();
  assert.equal(clock.timers.size, 0);
  clock.advance(5 * 60_000);
  assert.equal(await output.result(), final);
});

test('idle timeout rejects a result-only consumer after native activity stops', async () => {
  const upstream = createAssistantMessageEventStream();
  const { output, clock } = observed(upstream);
  assert.equal(clock.timers.size, 1);
  const final = message();
  upstream.push({ type: 'start', partial: final });
  upstream.push({ type: 'text_delta', contentIndex: 0, delta: 'Re', partial: final });
  await setImmediate();
  const rejected = assert.rejects(output.result(), /idle/i);
  clock.advance(120);
  await rejected;
  assert.equal(clock.timers.size, 0);
});

// NF-1001-0004（真实反馈）：响应头到了、模型还在想、一个字没出——这段静默归思考预算，不归空闲表。
// 相位矩阵：每一行是「静默开始前流已经走到哪一步」→ 该由哪个预算管。改回「start 就开空闲表」时
// first-token 那一行会在 120ms 就被掐（红）。
const PHASE_MATRIX = [
  { phase: 'first-token', before: [] as const, budget: 300 },
  { phase: 'first-token', before: ['start'] as const, budget: 300 },
  { phase: 'idle', before: ['start', 'delta'] as const, budget: 120 },
] as const;
for (const row of PHASE_MATRIX) {
  test(`silence after [${row.before.join(', ') || 'request'}] is governed by the ${row.phase} budget (${row.budget}ms)`, async () => {
    const upstream = createAssistantMessageEventStream();
    const { output, clock } = observed(upstream);
    const final = message();
    for (const step of row.before) {
      if (step === 'start') upstream.push({ type: 'start', partial: final });
      else upstream.push({ type: 'text_delta', contentIndex: 0, delta: 'Re', partial: final });
    }
    await setImmediate();
    let settled = false;
    const rejected = assert.rejects(output.result().finally(() => { settled = true; }),
      new RegExp(`^Error: Nomi model ${row.phase} timeout after ${row.budget}ms$|${row.phase} timeout after ${row.budget}ms`));
    clock.advance(row.budget - 1);
    await setImmediate();
    assert.equal(settled, false, `still within the ${row.phase} budget at ${row.budget - 1}ms`);
    clock.advance(1);
    await rejected;
    assert.equal(clock.timers.size, 0);
  });
}

for (const phase of ['delegate', 'iterator', 'next', 'result'] as const) {
  test(`native ${phase} throw rejects the stable completion and wakes consumers`, async () => {
    const upstream = createAssistantMessageEventStream();
    const expected = new Error(`Original ${phase} failure`);
    if (phase === 'iterator') upstream[Symbol.asyncIterator] = () => { throw expected; };
    if (phase === 'next') upstream[Symbol.asyncIterator] = () => ({
      next: () => Promise.reject(expected), [Symbol.asyncIterator]() { return this; },
    });
    if (phase === 'result') { upstream.end(); upstream.result = () => Promise.reject(expected); }
    const clock = new Clock();
    const output = observeNativeStream(() => {
      if (phase === 'delegate') throw expected;
      return upstream;
    }, { clock, firstTokenMs: 300, idleMs: 120 });
    await assert.rejects(output.result(), (error) => error === expected);
    assert.equal((await output[Symbol.asyncIterator]().next()).done, true);
    assert.equal(clock.timers.size, 0);
  });
}

test('end(originalResult) without a terminal event forwards the same original result', async () => {
  const upstream = createAssistantMessageEventStream();
  const final = message('Ended without a done event.');
  upstream.end(final);
  const { output, events, results, clock } = observed(upstream);
  assert.equal(await output.result(), final);
  assert.deepEqual(events, []);
  assert.deepEqual(results, [final]);
  assert.equal(clock.timers.size, 0);
});

test('end without a result cannot leave the result-only consumer permanently pending', async () => {
  const upstream = createAssistantMessageEventStream();
  upstream.end();
  const { output, clock } = observed(upstream);
  await setImmediate();
  const rejected = assert.rejects(output.result(), /first.token/i);
  clock.advance(300);
  await rejected;
  assert.equal(clock.timers.size, 0);
});

test('pre-abort dispatches no delegate; an uncooperative iterator return cannot delay abort', async () => {
  const cancelled = new AbortController();
  cancelled.abort(new Error('Pre-cancelled'));
  let delegated = 0;
  const before = observeNativeStream(() => {
    delegated += 1;
    return createAssistantMessageEventStream();
  }, { signal: cancelled.signal, firstTokenMs: 300, idleMs: 120 });
  await assert.rejects(before.result(), /Pre-cancelled/);
  assert.equal(delegated, 0);

  const controller = new AbortController();
  const clock = new Clock();
  const upstream = createAssistantMessageEventStream();
  let returned = 0;
  upstream[Symbol.asyncIterator] = () => ({
    next: () => new Promise(() => {}),
    return: () => { returned += 1; return new Promise(() => {}); },
    [Symbol.asyncIterator]() { return this; },
  });
  const output = observeNativeStream(() => upstream, { clock, signal: controller.signal, firstTokenMs: 300, idleMs: 120 });
  await setImmediate();
  const rejected = assert.rejects(output.result(), /Abort/);
  controller.abort();
  await rejected;
  assert.equal(returned, 1);
  assert.equal(clock.timers.size, 0);
});

test('abort wins a just-resolved next() and suppresses all late events and usage', async () => {
  const controller = new AbortController();
  const upstream = createAssistantMessageEventStream();
  const events: AssistantMessageEvent[] = [];
  const results: AssistantMessage[] = [];
  const clock = new Clock();
  const output = observeNativeStream(() => upstream, { clock, signal: controller.signal, firstTokenMs: 300, idleMs: 120,
    onEvent: (event) => events.push(event), onResult: (result) => results.push(result) });
  await setImmediate();
  const final = message();
  upstream.push({ type: 'start', partial: final });
  const rejected = assert.rejects(output.result(), /Abort/);
  controller.abort();
  upstream.push({ type: 'done', reason: 'stop', message: final });
  await rejected;
  await setImmediate();
  assert.deepEqual(events, []);
  assert.deepEqual(results, []);
  assert.equal(clock.timers.size, 0);
});

test('a delayed delegate cannot attach a pump or forward buffered output after abort', async () => {
  const controller = new AbortController();
  const upstream = createAssistantMessageEventStream();
  let release!: (stream: AssistantMessageEventStream) => void;
  const pending = new Promise<AssistantMessageEventStream>((resolve) => { release = resolve; });
  const events: AssistantMessageEvent[] = [];
  const output = observeNativeStream(() => pending, { signal: controller.signal, firstTokenMs: 300, idleMs: 120,
    onEvent: (event) => events.push(event) });
  const rejected = assert.rejects(output.result(), /Abort/);
  controller.abort();
  release(upstream);
  upstream.push({ type: 'done', reason: 'stop', message: message() });
  await rejected;
  await setImmediate();
  assert.deepEqual(events, []);
});

// 目标判据（生产预算 + 假时钟）：「什么都不做」（留着 90 秒那一档）在 120 秒那一行红；
// 「全部拦下」（永远不掐）在 300 秒那一行红。
for (const row of [
  { name: 'the provider holds the response headers for 120s and then answers', headersAt: 120_000, answersAt: 121_000, ends: 'answer' },
  { name: 'headers arrive at 299s and then nothing: the budget does not restart', headersAt: 299_000, answersAt: undefined, ends: 'cut' },
  { name: 'the provider never responds at all', headersAt: undefined, answersAt: undefined, ends: 'cut' },
] as const) {
  test(`production budgets · ${row.name}`, async () => {
    const upstream = createAssistantMessageEventStream();
    const clock = new Clock();
    const output = observeNativeStream(() => upstream, { ...LANE_STREAM_WATCHDOG, clock });
    const final = message();
    let outcome = 'pending';
    void output.result().then(() => { outcome = 'answer'; }, () => { outcome = 'cut'; });
    const at = async (milliseconds: number) => { await setImmediate(); clock.advance(milliseconds - clock.now); await setImmediate(); };
    if (row.headersAt !== undefined) {
      await at(row.headersAt);
      assert.equal(outcome, 'pending', `still waiting when the headers arrive at ${row.headersAt}ms`);
      upstream.push({ type: 'start', partial: final });
    }
    if (row.answersAt !== undefined) {
      await at(row.answersAt);
      upstream.push({ type: 'done', reason: 'stop', message: final });
    } else {
      await at(299_999);
      assert.equal(outcome, 'pending', 'still within the 300s budget');
      await at(300_000);
    }
    await setImmediate();
    assert.equal(outcome, row.ends);
    assert.equal(clock.timers.size, 0);
  });
}
