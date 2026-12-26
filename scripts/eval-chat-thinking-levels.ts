import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nomiModelConfigFor } from '../electron/ai/vendorModelConnection';
import { readCatalog } from '../electron/catalog/catalogStore';
import type { Model } from '../electron/catalog/types';
import {
  UPSTREAM_TEXT_MODEL_FACTS,
  type ActiveThinkingLevel,
  type TextModelProtocol,
  type ThinkingLevel,
  type UpstreamTextModelFact,
  type UpstreamTextModelKey,
} from '../electron/shared/modelFacts.generated';
import { createHttpFixture, type FixtureReply } from '../tests/agent-runtime/httpFixture.mjs';
import { buildWorld } from '../tests/world';

export type ProbeTier = 'mock' | 'single';

export type LowHighPair = Readonly<{
  low: ActiveThinkingLevel;
  high: ActiveThinkingLevel;
}>;

export type ProbeCellResult = Readonly<{
  modelKey: UpstreamTextModelKey;
  slot: 'low' | 'high';
  level: ActiveThinkingLevel;
  protocol: TextModelProtocol;
  path: string;
  status: number;
  requestCount: number;
  expectedWireToken: string;
  observedWireToken: string | null;
  wireMatched: boolean;
  includeThoughts: boolean | null;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  estimatedCostUsd: number;
  assistantReplyNonEmpty: boolean;
  latencyMs: number;
  turnSucceeded: boolean;
  error: string | null;
}>;

export type ModelComparisonResult = Readonly<{
  modelKey: UpstreamTextModelKey;
  protocol: TextModelProtocol;
  pair: LowHighPair;
  supportedLevels: readonly ThinkingLevel[];
  readinessIssues: readonly string[];
  low: ProbeCellResult;
  high: ProbeCellResult;
  wireDiffers: boolean;
  passed: boolean;
  panelEligible: boolean;
}>;

export type ThinkingLevelsReport = Readonly<{
  tier: ProbeTier;
  recordedAt: string;
  maxBudgetUsd: number;
  maxOutputTokens: number;
  targetModelCount: number;
  totalRequests: number;
  totalEstimatedCostUsd: number;
  budgetStopped: boolean;
  passed: boolean;
  models: readonly ModelComparisonResult[];
}>;

export const DEFAULT_MAX_BUDGET_USD = 0.5;
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const ESTIMATED_PROMPT_INPUT_TOKENS = 250;
const PROBE_PROMPT =
  'A studio has 3 scenes. Scene 1 takes 17 seconds. Scene 2 takes twice Scene 1 minus 5 seconds. '
  + 'Scene 3 takes the average of Scenes 1 and 2 rounded up to an integer. Reply with ONLY the total seconds.';

/** 从单一生成真源取全部当前关闭思考档（declareReasoning === false）的聊天模型键。 */
export function selectDisabledReasoningModels(
  facts: Readonly<Record<string, UpstreamTextModelFact>> = UPSTREAM_TEXT_MODEL_FACTS,
): UpstreamTextModelKey[] {
  return (Object.keys(facts) as UpstreamTextModelKey[])
    .filter((key) => facts[key]?.declareReasoning === false)
    .sort((a, b) => a.localeCompare(b));
}

/** 从模型的有效推理档位里派生对照用的低/高两档（优先 low vs high，缺失则取最低 vs 最高有效档）。 */
export function selectLowHighPair(fact: Pick<UpstreamTextModelFact, 'reasoningLevels'>): LowHighPair {
  const active = fact.reasoningLevels.filter((level): level is ActiveThinkingLevel => level !== 'off');
  if (active.length < 2) {
    throw new Error(`Model must have at least 2 active reasoning levels, got: ${JSON.stringify(fact.reasoningLevels)}`);
  }
  const low: ActiveThinkingLevel = active.includes('low') ? 'low' : active[0]!;
  const high: ActiveThinkingLevel = active.includes('high') && low !== 'high' ? 'high' : active[active.length - 1]!;
  if (low === high) {
    throw new Error(`Could not derive distinct low/high levels from ${JSON.stringify(active)}`);
  }
  return { low, high };
}

/** 打开 declareReasoning 前的结构前置缺口（需在 piOwnerMap.json 补齐实测证据后才能翻为 true）。 */
export function probeReadinessIssues(fact: Pick<UpstreamTextModelFact, 'thinkingLevelMap' | 'offToken' | 'reasoning'>): string[] {
  const issues: string[] = [];
  if (!fact.reasoning) issues.push('effective reasoning is false');
  if (fact.thinkingLevelMap === null) issues.push('thinkingLevelMap is null (requires relayOverrides.thinkingLevelMap)');
  if (fact.offToken === undefined) issues.push('offToken is undefined (requires explicit null or wire string via relayOverrides.offToken)');
  return issues;
}

/** 计算给定协议与档位下 pi-ai 期望落到线上的思考档位令牌。 */
export function expectedWireThinkingToken(
  protocol: TextModelProtocol,
  fact: Pick<UpstreamTextModelFact, 'thinkingLevelMap'>,
  level: ActiveThinkingLevel,
): string {
  const mapped = fact.thinkingLevelMap?.[level];
  const raw = typeof mapped === 'string' && mapped.length > 0 ? mapped : level;
  return protocol === 'google-generative-ai' ? raw.toUpperCase() : raw;
}

/** 从实际出站 HTTP JSON 请求体中提取思考档位令牌。 */
export function extractWireThinkingSignal(
  protocol: TextModelProtocol,
  body: Record<string, unknown>,
): { token: string | null; includeThoughts: boolean | null } {
  if (protocol === 'google-generative-ai') {
    const genCfg = body.generationConfig as Record<string, unknown> | undefined;
    const config = (genCfg ?? (body.config as Record<string, unknown> | undefined)) ?? {};
    const thinkingCfg = config.thinkingConfig as Record<string, unknown> | undefined;
    const rawLevel = thinkingCfg?.thinkingLevel;
    const rawBudget = thinkingCfg?.thinkingBudget;
    const token = typeof rawLevel === 'string'
      ? rawLevel
      : typeof rawBudget === 'number'
        ? `budget:${rawBudget}`
        : null;
    const includeThoughts = typeof thinkingCfg?.includeThoughts === 'boolean' ? thinkingCfg.includeThoughts : null;
    return { token, includeThoughts };
  }
  if (protocol === 'openai-responses') {
    const reasoning = body.reasoning as Record<string, unknown> | undefined;
    return { token: typeof reasoning?.effort === 'string' ? reasoning.effort : null, includeThoughts: null };
  }
  if (protocol === 'anthropic') {
    const outputConfig = body.output_config as Record<string, unknown> | undefined;
    if (typeof outputConfig?.effort === 'string') return { token: outputConfig.effort, includeThoughts: null };
    const thinking = body.thinking as Record<string, unknown> | undefined;
    if (typeof thinking?.budget_tokens === 'number') return { token: `budget:${thinking.budget_tokens}`, includeThoughts: null };
    return { token: null, includeThoughts: null };
  }
  if (typeof body.reasoning_effort === 'string') return { token: body.reasoning_effort, includeThoughts: null };
  const nestedReasoning = body.reasoning as Record<string, unknown> | undefined;
  if (typeof nestedReasoning?.effort === 'string') return { token: nestedReasoning.effort, includeThoughts: null };
  if (typeof body.thinking === 'string') return { token: body.thinking, includeThoughts: null };
  return { token: null, includeThoughts: null };
}

/** 按单价与输出上限估算单次请求最坏费用（USD），供付费预检在出网前硬停。 */
export function estimateMaxCallCostUsd(
  pricing: Model['tokenPricing'] | undefined,
  maxOutputTokens: number,
  estimatedInputTokens = ESTIMATED_PROMPT_INPUT_TOKENS,
): number {
  if (!pricing) return 0;
  return (pricing.inputPerMTokUsd * estimatedInputTokens + pricing.outputPerMTokUsd * maxOutputTokens) / 1_000_000;
}

function estimateActualCostUsd(
  pricing: Model['tokenPricing'] | undefined,
  inputTokens: number,
  outputTokens: number,
): number {
  if (!pricing) return 0;
  return (pricing.inputPerMTokUsd * inputTokens + pricing.outputPerMTokUsd * outputTokens) / 1_000_000;
}

function expectedPathFor(protocol: TextModelProtocol, modelId: string): string {
  if (protocol === 'google-generative-ai') return `/v1beta/models/${modelId}:streamGenerateContent`;
  if (protocol === 'openai-responses') return '/v1/responses';
  if (protocol === 'anthropic') return '/v1/messages';
  return '/v1/chat/completions';
}

function mockReplyFor(protocol: TextModelProtocol, slot: 'low' | 'high'): FixtureReply {
  const reasoningTokens = slot === 'high' ? 128 : 16;
  if (protocol === 'google-generative-ai' || protocol === 'anthropic') {
    return { type: 'text', text: '69', usage: { input: 80, output: reasoningTokens + 2, reasoning: reasoningTokens } };
  }
  if (protocol === 'openai-responses') {
    return {
      type: 'message',
      parts: [
        { type: 'responsesReasoning', id: 'rs_probe', encryptedContent: 'fixture-only' },
        { type: 'text', text: '69' },
      ],
      usage: { input: 80, output: reasoningTokens + 2, reasoning: reasoningTokens },
    };
  }
  return {
    type: 'message',
    parts: [
      { type: 'thinking', text: slot === 'high' ? 'step-by-step reasoning' : 'brief reasoning' },
      { type: 'text', text: '69' },
    ],
    usage: { input: 80, output: reasoningTokens + 2, reasoning: reasoningTokens },
  };
}

function safeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

async function probeCell(params: {
  modelKey: UpstreamTextModelKey;
  fact: UpstreamTextModelFact;
  slot: 'low' | 'high';
  level: ActiveThinkingLevel;
  tier: ProbeTier;
  credential: string;
  projectDir: string;
  origin: string;
  maxOutputTokens: number;
  remainingBudgetUsd: number;
}): Promise<ProbeCellResult> {
  const { openLane } = await import('../electron/agentLane/laneHost.mjs');
  const catalog = readCatalog();
  const vendor = catalog.vendors.find((item) => item.key === 'apimart');
  const row = catalog.models.find((item) => item.vendorKey === 'apimart' && item.kind === 'text' && item.modelKey === params.modelKey);
  if (!vendor || !row) throw new Error(`Missing seeded apimart text model: ${params.modelKey}`);

  const candidateMeta: Record<string, unknown> = {
    ...(row.meta as Record<string, unknown> | undefined),
    reasoning: params.fact.reasoning,
    ...(params.fact.thinkingLevelMap ? { thinkingLevelMap: params.fact.thinkingLevelMap } : {}),
  };
  const candidateRow: Model = { ...row, meta: candidateMeta };
  const targetVendor = params.tier === 'mock' ? { ...vendor, baseUrlHint: params.origin } : vendor;
  const config = nomiModelConfigFor(targetVendor, candidateRow, params.credential);
  const protocol = config.kind;
  const expectedPath = expectedPathFor(protocol, config.modelId);
  const expectedToken = expectedWireThinkingToken(protocol, params.fact, params.level);

  const worstCaseUsd = estimateMaxCallCostUsd(row.tokenPricing, params.maxOutputTokens);
  if (params.tier === 'single' && worstCaseUsd > params.remainingBudgetUsd) {
    return {
      modelKey: params.modelKey,
      slot: params.slot,
      level: params.level,
      protocol,
      path: expectedPath,
      status: 0,
      requestCount: 0,
      expectedWireToken: expectedToken,
      observedWireToken: null,
      wireMatched: false,
      includeThoughts: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      estimatedCostUsd: 0,
      assistantReplyNonEmpty: false,
      latencyMs: 0,
      turnSucceeded: false,
      error: `budget_exceeded: worst-case $${worstCaseUsd.toFixed(4)} > remaining $${params.remainingBudgetUsd.toFixed(4)}`,
    };
  }

  let attempts = 0;
  let observedPath = '';
  let observedStatus = 0;
  let requestCount = 0;
  let observedWireToken: string | null = null;
  let observedIncludeThoughts: boolean | null = null;
  let wireError: string | null = null;

  const meteredFetch: typeof fetch = async (input, init) => {
    if (++attempts > 1) throw new Error('Request limit exceeded (maxRetries=0)');
    const request = new Request(input, init);
    const parsedUrl = new URL(request.url);
    observedPath = parsedUrl.pathname;
    if (request.method !== 'POST' || parsedUrl.origin !== params.origin || observedPath !== expectedPath) {
      wireError = `Unexpected destination ${request.method} ${parsedUrl.origin}${observedPath} (expected POST ${params.origin}${expectedPath})`;
      throw new Error(wireError);
    }
    const body = (await request.clone().json()) as Record<string, unknown>;
    const signal = extractWireThinkingSignal(protocol, body);
    observedWireToken = signal.token;
    observedIncludeThoughts = signal.includeThoughts;
    requestCount += 1;
    const response = await fetch(request, {
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
    });
    observedStatus = response.status;
    if (response.status !== 200) {
      await response.body?.cancel();
      return new Response(null, { status: response.status });
    }
    return response;
  };

  let ended = false;
  const startedAt = Date.now();
  const lane = await openLane({
    projectDir: params.projectDir,
    laneName: `think-${params.modelKey}-${params.slot}`,
    model: { ...config, maxOutputTokens: params.maxOutputTokens },
    tools: [],
    systemPrompt: 'Solve the problem and respond with one integer.',
    fetch: meteredFetch,
    limits: { maxModelRequests: 1 },
    onTurnCompleted: (turn) => {
      ended = turn.result === 'success' && turn.retryCount === 0;
    },
  });

  let abortRetry: Promise<unknown> | undefined;
  const stop = lane.subscribe(({ retry }) => {
    if (retry) {
      stop();
      abortRetry = lane.execute({ kind: 'abort' });
    }
  });

  try {
    const thinking = lane.projection().thinking;
    assert.deepEqual(thinking.supportedLevels, [...params.fact.reasoningLevels]);
    await lane.execute({ kind: 'thinking-level', level: params.level });
    assert.equal(lane.projection().thinking.level, params.level);
    await lane.execute({ kind: 'prompt', text: PROBE_PROMPT });
    await abortRetry;

    const projection = lane.projection();
    const assistantReplyNonEmpty = projection.parts.some(
      (part) => part.kind === 'assistant-text' && !part.streaming && !part.interrupted && part.text.trim().length > 0,
    );
    const usage = projection.usage;
    const inputTokens = safeTokenCount(usage.inputTokens);
    const outputTokens = safeTokenCount(usage.outputTokens);
    const reasoningTokens = safeTokenCount((usage as { reasoningTokens?: unknown }).reasoningTokens);
    const estimatedCostUsd =
      inputTokens !== null && outputTokens !== null
        ? estimateActualCostUsd(row.tokenPricing, inputTokens, outputTokens)
        : worstCaseUsd;
    const wireMatched =
      observedWireToken === expectedToken
      && (protocol !== 'google-generative-ai' || observedIncludeThoughts === true);
    const hasErrorPart = projection.parts.some((part) => part.kind === 'error');
    const turnSucceeded =
      ended
      && !projection.running
      && !hasErrorPart
      && attempts === 1
      && requestCount === 1
      && observedPath === expectedPath
      && observedStatus === 200
      && assistantReplyNonEmpty
      && wireMatched;

    return {
      modelKey: params.modelKey,
      slot: params.slot,
      level: params.level,
      protocol,
      path: observedPath || expectedPath,
      status: observedStatus,
      requestCount,
      expectedWireToken: expectedToken,
      observedWireToken,
      wireMatched,
      includeThoughts: observedIncludeThoughts,
      inputTokens,
      outputTokens,
      reasoningTokens,
      estimatedCostUsd,
      assistantReplyNonEmpty,
      latencyMs: Date.now() - startedAt,
      turnSucceeded,
      error: wireError ?? (wireMatched ? null : `wire mismatch: expected ${expectedToken}, observed ${String(observedWireToken)}`),
    };
  } finally {
    stop();
    await lane.close();
  }
}

export async function runThinkingLevelsRehearsal(options: {
  tier: ProbeTier;
  credential?: string;
  modelKeys?: readonly UpstreamTextModelKey[];
  maxBudgetUsd?: number;
  maxOutputTokens?: number;
}): Promise<ThinkingLevelsReport> {
  const tier = options.tier;
  const maxBudgetUsd = options.maxBudgetUsd ?? DEFAULT_MAX_BUDGET_USD;
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const credential = tier === 'mock' ? 'local-fixture' : options.credential?.trim();
  if (!credential) throw new Error('Missing APIMART_API_KEY for live tier');
  if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) throw new Error(`Invalid maxBudgetUsd: ${String(maxBudgetUsd)}`);

  const targetKeys = options.modelKeys ? [...options.modelKeys] : selectDisabledReasoningModels();
  const world = buildWorld({ builtinSeeds: true, projects: [] });
  const restore = world.activate();
  const models: ModelComparisonResult[] = [];
  let totalEstimatedCostUsd = 0;
  let budgetStopped = false;

  try {
    const catalog = readCatalog();
    const vendor = catalog.vendors.find((item) => item.key === 'apimart');
    if (!vendor) throw new Error('Missing seeded apimart vendor');

    const plannedReplies: FixtureReply[] = [];
    if (tier === 'mock') {
      for (const modelKey of targetKeys) {
        const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey];
        const row = catalog.models.find((item) => item.vendorKey === 'apimart' && item.kind === 'text' && item.modelKey === modelKey);
        if (!fact || !row) throw new Error(`Missing model facts or seed row for ${modelKey}`);
        const protocol = nomiModelConfigFor(vendor, row, credential).kind;
        plannedReplies.push(mockReplyFor(protocol, 'low'), mockReplyFor(protocol, 'high'));
      }
    }

    const fixture = tier === 'mock' ? await createHttpFixture(plannedReplies) : undefined;
    try {
      const origin = fixture ? new URL(fixture.baseURL).origin : 'https://api.apimart.ai';
      for (const modelKey of targetKeys) {
        const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey];
        if (!fact) throw new Error(`Unknown model key: ${modelKey}`);
        const pair = selectLowHighPair(fact);
        const readinessIssues = probeReadinessIssues(fact);

        const low = await probeCell({
          modelKey,
          fact,
          slot: 'low',
          level: pair.low,
          tier,
          credential,
          projectDir: world.projectsDir,
          origin,
          maxOutputTokens,
          remainingBudgetUsd: Math.max(0, maxBudgetUsd - totalEstimatedCostUsd),
        });
        totalEstimatedCostUsd += low.estimatedCostUsd;
        if (low.error?.startsWith('budget_exceeded:')) budgetStopped = true;

        const high = budgetStopped
          ? {
              ...low,
              slot: 'high' as const,
              level: pair.high,
              expectedWireToken: expectedWireThinkingToken(low.protocol, fact, pair.high),
              observedWireToken: null,
              wireMatched: false,
              requestCount: 0,
              estimatedCostUsd: 0,
              turnSucceeded: false,
              error: 'budget_exceeded: skipped after low probe hit budget cap',
            }
          : await probeCell({
              modelKey,
              fact,
              slot: 'high',
              level: pair.high,
              tier,
              credential,
              projectDir: world.projectsDir,
              origin,
              maxOutputTokens,
              remainingBudgetUsd: Math.max(0, maxBudgetUsd - totalEstimatedCostUsd),
            });
        totalEstimatedCostUsd += high.estimatedCostUsd;
        if (high.error?.startsWith('budget_exceeded:')) budgetStopped = true;

        const wireDiffers =
          low.observedWireToken !== null
          && high.observedWireToken !== null
          && low.observedWireToken !== high.observedWireToken;
        const passed = low.turnSucceeded && high.turnSucceeded && wireDiffers;
        models.push({
          modelKey,
          protocol: low.protocol,
          pair,
          supportedLevels: fact.reasoningLevels,
          readinessIssues,
          low,
          high,
          wireDiffers,
          passed,
          panelEligible: passed && readinessIssues.length === 0,
        });
        if (budgetStopped) break;
      }
    } finally {
      await fixture?.close();
    }
  } finally {
    restore();
    world.cleanup();
  }

  const totalRequests = models.reduce((sum, item) => sum + item.low.requestCount + item.high.requestCount, 0);
  const passed =
    !budgetStopped
    && models.length === targetKeys.length
    && totalRequests === targetKeys.length * 2
    && models.every((item) => item.passed);

  return {
    tier,
    recordedAt: new Date().toISOString(),
    maxBudgetUsd,
    maxOutputTokens,
    targetModelCount: targetKeys.length,
    totalRequests,
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
    budgetStopped,
    passed,
    models,
  };
}

function parseArgs(argv: readonly string[]) {
  let tier: ProbeTier | undefined;
  let maxBudgetUsd = DEFAULT_MAX_BUDGET_USD;
  let maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS;
  let modelKeys: UpstreamTextModelKey[] | undefined;
  let outPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mock') {
      tier = 'mock';
    } else if (arg === '--tier') {
      const next = argv[++i];
      if (next === 'single') tier = 'single';
      else throw new Error(`Unsupported --tier value: ${String(next)}`);
    } else if (arg === '--max-budget-usd') {
      maxBudgetUsd = Number(argv[++i]);
    } else if (arg === '--max-output-tokens') {
      maxOutputTokens = Number(argv[++i]);
    } else if (arg === '--models') {
      const raw = argv[++i] ?? '';
      const keys = raw.split(',').map((item) => item.trim()).filter(Boolean) as UpstreamTextModelKey[];
      for (const key of keys) {
        if (!Object.hasOwn(UPSTREAM_TEXT_MODEL_FACTS, key)) throw new Error(`Unknown model in --models: ${key}`);
      }
      modelKeys = keys;
    } else if (arg === '--out') {
      outPath = argv[++i];
    } else {
      throw new Error(`Unknown argument: ${String(arg)}`);
    }
  }
  if (!tier) throw new Error('Specify --mock (free rehearsal) or --tier single (paid live run)');
  return { tier, maxBudgetUsd, maxOutputTokens, modelKeys, outPath };
}

async function cliMain() {
  const parsed = parseArgs(process.argv.slice(2));
  const credential = parsed.tier === 'mock' ? 'local-fixture' : process.env.APIMART_API_KEY?.trim();
  const report = await runThinkingLevelsRehearsal({
    tier: parsed.tier,
    credential,
    modelKeys: parsed.modelKeys,
    maxBudgetUsd: parsed.maxBudgetUsd,
    maxOutputTokens: parsed.maxOutputTokens,
  });
  const json = JSON.stringify(report, null, 2);
  if (credential && parsed.tier === 'single' && json.includes(credential)) {
    throw new Error('Unsafe report: credential leaked');
  }
  if (parsed.outPath) {
    const resolved = path.resolve(parsed.outPath);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, `${json}\n`, 'utf8');
  }
  console.log(json);
  if (!report.passed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cliMain().catch((error) => {
    console.error(`Thinking-level probe failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
