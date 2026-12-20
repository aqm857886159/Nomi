import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { nomiModelConfigFor } from '../electron/ai/vendorModelConnection';
import { readCatalog } from '../electron/catalog/catalogStore';
import { buildWorld } from '../tests/world';
import { terminalOf } from '../tests/ux/_responsesObserver.mjs';
import { createHttpFixture, type FixtureReply } from '../tests/agent-runtime/httpFixture.mjs';

const models = ['gpt-6-luna', 'gpt-6.1-terra'] as const;
const efforts = ['low', 'high'] as const;
const cells = models.flatMap(modelId => efforts.map(effort => ({ modelId, effort })));
type Cell = typeof cells[number];
type Tier = 'mock' | 'single';
const policy = { maxRetries: 0, maxOutputTokens: 4096 } as const;
const evidenceDir = new URL('../docs/evidence/2026-12-19-gpt6-luna-terra-reasoning-r13/', import.meta.url);
const prompt = 'A studio has 3 scenes. Scene 1 takes 17 seconds. Scene 2 takes twice Scene 1 minus 5 seconds. '
  + 'Scene 3 takes the average of Scenes 1 and 2 rounded up to an integer. Reply with ONLY the total seconds.';

function mockReply({ effort }: Cell): FixtureReply {
  const reasoning = effort === 'high' ? 128 : 16;
  return {
    type: 'message',
    parts: [
      { type: 'responsesReasoning', id: 'rs_probe', encryptedContent: 'fixture-only' },
      { type: 'text', text: '69' },
    ],
    usage: { input: 80, output: reasoning + 1, reasoning },
  };
}

function tokenCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// 回显属于外部输入。只保留受测档位，其他非空值一律判为不匹配。
function safeEffort(value: unknown) {
  if (value == null) return null;
  return value === 'low' || value === 'high' ? value : 'unexpected';
}

function measurements(terminal: ReturnType<typeof terminalOf>) {
  const usage = terminal?.usage;
  const reasoningTokens = tokenCount(usage?.output_tokens_details?.reasoning_tokens);
  const items: { encrypted: number }[] = terminal?.reasoningItems ?? [];
  return {
    echoedEffort: safeEffort(terminal?.reasoning?.effort),
    inputTokens: tokenCount(usage?.input_tokens),
    outputTokens: tokenCount(usage?.output_tokens),
    reasoningTokens,
    reasoningItemCount: items.length,
    encryptedReasoningBytes: items.reduce((sum, item) => sum + item.encrypted, 0),
    reasoningObserved: (reasoningTokens ?? 0) > 0 || items.length > 0,
  };
}

async function sample({ modelId, effort }: Cell, tier: Tier, credential: string, projectDir: string, origin: string) {
  const { openLane } = await import('../electron/agentLane/laneHost.mjs');
  const catalog = readCatalog();
  const vendor = catalog.vendors.find(row => row.key === 'apimart');
  const row = catalog.models.find(row => row.vendorKey === 'apimart' && row.kind === 'text' && row.modelKey === modelId);
  if (!vendor || !row) throw new Error('Missing seed');
  const config = nomiModelConfigFor(tier === 'mock' ? { ...vendor, baseUrlHint: origin } : vendor, row, credential);
  const wire = { path: '', status: 0, requestCount: 0, requestedEffort: null as ReturnType<typeof safeEffort> };
  let attempts = 0;
  let telemetry: Promise<ReturnType<typeof terminalOf>> = Promise.resolve(null);
  const meteredFetch: typeof fetch = async (input, init) => {
    // 每格独立计数，在真正出网前挡住任何额外尝试，重定向也不能产生第二次请求。
    if (++attempts > 1 + policy.maxRetries) throw new Error('Request limit exceeded');
    const request = new Request(input, init);
    if (request.method !== 'POST' || request.url !== origin + '/v1/responses') throw new Error('Unexpected destination');
    wire.path = new URL(request.url).pathname;
    const body = await request.clone().json() as {
      model?: string; input?: unknown; stream?: boolean; max_output_tokens?: number; reasoning?: { effort?: unknown };
    };
    wire.requestedEffort = safeEffort(body.reasoning?.effort);
    if (body.model !== modelId || wire.requestedEffort !== effort || !Array.isArray(body.input)
      || body.stream !== true || body.max_output_tokens !== policy.maxOutputTokens) throw new Error('Unexpected payload');
    wire.requestCount++;
    const response = await fetch(request, {
      redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
    });
    wire.status = response.status;
    if (response.status !== 200) {
      // 错误正文可能含敏感字段，不交给会话记录。
      await response.body?.cancel();
      return new Response(null, { status: response.status });
    }
    // 两路并行消费，原流交给会话，副本只取终态统计。
    telemetry = response.clone().text().then(terminalOf).catch(() => null);
    return response;
  };

  // 每格新开会话，避免复用上次选档或上下文。宿主在引擎空闲后才结算回合。
  let ended = false;
  const lane = await openLane({
    projectDir, laneName: `${modelId}-${effort}`, model: { ...config, maxOutputTokens: policy.maxOutputTokens }, tools: [],
    systemPrompt: 'Solve the problem and respond with one integer.', fetch: meteredFetch,
    limits: { maxModelRequests: 1 },
    onTurnCompleted: turn => { ended = turn.result === 'success' && turn.retryCount === 0; },
  });
  let abortRetry: Promise<unknown> | undefined;
  const stop = lane.subscribe(({ activity }) => {
    if (activity.kind === 'retrying') {
      stop();
      abortRetry = lane.execute({ kind: 'abort' });
    }
  });
  try {
    const thinking = lane.projection().thinking;
    assert.deepEqual(thinking.supportedLevels, ['off', 'low', 'medium', 'high', 'xhigh', 'max']);
    assert.equal(thinking.canTurnOff, true);
    assert.equal(thinking.level, 'medium');
    await lane.execute({ kind: 'thinking-level', level: effort });
    assert.equal(lane.projection().thinking.level, effort);
    await lane.execute({ kind: 'prompt', text: prompt });
    await abortRetry;
    const projection = lane.projection();
    const assistantReplyNonEmpty = projection.parts.some(part =>
      part.kind === 'assistant-text' && !part.streaming && !part.interrupted && part.text.trim().length > 0);
    const terminal = await telemetry;
    const measured = measurements(terminal);
    const turnSucceeded = ended && !projection.running && !projection.parts.some(part => part.kind === 'error')
      && attempts === 1 && wire.requestCount === 1 && wire.path === '/v1/responses' && wire.status === 200
      && terminal?.type === 'response.completed' && terminal.status === 'completed' && !terminal.error
      && assistantReplyNonEmpty && wire.requestedEffort === effort
      && (measured.echoedEffort === null || measured.echoedEffort === effort)
      && (effort !== 'high' || measured.reasoningObserved);
    return {
      modelId, effort, ...wire, ...measured, assistantReplyNonEmpty, turnSucceeded,
      countsAsR13RealModel: tier === 'single' && turnSucceeded,
    };
  } finally {
    stop();
    await lane.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const tier = args.length === 1 && args[0] === '--mock' ? 'mock'
    : args.length === 2 && args[0] === '--tier' && args[1] === 'single' ? 'single' : undefined;
  if (!tier) throw new Error('Invalid arguments');
  const credential = tier === 'mock' ? 'local-fixture' : process.env.APIMART_API_KEY?.trim();
  if (!credential) throw new Error('Missing credential');
  assert.equal(cells.length, 4);
  const world = buildWorld({ builtinSeeds: true, projects: [] });
  const restore = world.activate();
  const results = [];
  try {
    const fixture = tier === 'mock' ? await createHttpFixture(cells.map(mockReply)) : undefined;
    try {
      const origin = fixture ? new URL(fixture.baseURL).origin : 'https://api.apimart.ai';
      for (const cell of cells) {
        const result = await sample(cell, tier, credential, world.projectsDir, origin);
        results.push(result);
        if (!result.turnSucceeded) break;
      }
    } finally {
      await fixture?.close();
    }
  } finally {
    restore();
    world.cleanup();
  }

  const totalRequests = results.reduce((sum, row) => sum + row.requestCount, 0);
  const passed = totalRequests === 4 && results.length === cells.length && results.every(row => row.turnSucceeded);
  const report = {
    tier, countsAsR13RealModel: tier === 'single' && passed, recordedAt: new Date().toISOString(),
    totalRequests, passed, results,
  };
  const json = JSON.stringify(report, null, 2);
  if (json.includes(credential)) throw new Error('Unsafe report');
  await fs.mkdir(evidenceDir, { recursive: true });
  await fs.writeFile(new URL(`eval-${tier}.json`, evidenceDir), json + '\n');
  console.log(json);
  if (!passed) process.exitCode = 1;
}

main().catch(() => {
  console.error('Probe failed. Check arguments, credentials and runtime.');
  process.exitCode = 1;
});
