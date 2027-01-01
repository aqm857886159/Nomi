import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { nomiModelConfigFor } from '../electron/ai/vendorModelConnection';
import { readCatalog } from '../electron/catalog/catalogStore';
import type { Model } from '../electron/catalog/types';
import type { LaneThinkingLevel } from '../electron/shared/agentLane/laneContracts';
import { projectSingleShotResponse } from '../electron/shared/agentLane/laneProjection';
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
import {
  DEFAULT_MAX_BUDGET_USD,
  DEFAULT_MAX_OUTPUT_TOKENS,
  estimateMaxCallCostUsd,
  expectedPathFor,
  expectedWireThinkingToken,
  extractWireThinkingSignal,
  formatProbeError,
  mockReplyFor,
  parseArgs,
  probeReadinessIssues,
  redactSecrets,
  resolveCellUsageAndCost,
  selectDisabledReasoningModels,
  selectLowHighPair,
  writeProbeReportFile,
  type LowHighPair,
  type ProbeTier,
} from './eval-chat-thinking-levels-helpers';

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

const PROBE_PROMPT =
  'A studio has 3 scenes. Scene 1 takes 17 seconds. Scene 2 takes twice Scene 1 minus 5 seconds. '
  + 'Scene 3 takes the average of Scenes 1 and 2 rounded up to an integer. Reply with ONLY the total seconds.';

async function probeCell(params: {
  modelKey: UpstreamTextModelKey;
  fact: UpstreamTextModelFact;
  slot: 'low' | 'high';
  level: ActiveThinkingLevel;
  tier: ProbeTier;
  credential: string;
  send?: ProbeTransport;
  projectDir: string;
  origin: string;
  maxOutputTokens: number;
  spentUsd: number;
  maxBudgetUsd: number;
  pricing: Model['tokenPricing'] | undefined;
  worstCaseUsd: number;
}): Promise<ProbeCellResult> {
  const [
    { Agent },
    { createModels, getSupportedThinkingLevels },
    { createNomiProvider },
    { createLaneStreamFn, LANE_STREAM_WATCHDOG },
  ] = await Promise.all([
    import('@earendil-works/pi-agent-core'),
    import('@earendil-works/pi-ai'),
    import('../electron/agentLane/laneModelProvider.mjs'),
    import('../electron/agentLane/laneProviderGuard.mjs'),
  ]);
  const catalog = readCatalog();
  const vendor = catalog.vendors.find((item) => item.key === 'apimart');
  const row = catalog.models.find((item) => item.vendorKey === 'apimart' && item.kind === 'text' && item.modelKey === params.modelKey);
  if (!vendor || !row) throw new Error(`Missing seeded apimart text model: ${params.modelKey}`);

  const candidateMeta: Record<string, unknown> = {
    ...(row.meta as Record<string, unknown> | undefined),
    reasoning: params.fact.reasoning,
    ...(params.fact.thinkingLevelMap ? { thinkingLevelMap: params.fact.thinkingLevelMap } : {}),
  };
  const candidateRow: Model = { ...row, tokenPricing: params.pricing, meta: candidateMeta };
  const targetVendor = params.tier === 'mock' ? { ...vendor, baseUrlHint: params.origin } : vendor;
  const config = nomiModelConfigFor(targetVendor, candidateRow, params.credential);
  const protocol = config.kind;
  const expectedPath = expectedPathFor(protocol, config.modelId);
  const expectedToken = expectedWireThinkingToken(protocol, params.fact, params.level);

  const projectedUsd = params.spentUsd + params.worstCaseUsd;
  if (projectedUsd > params.maxBudgetUsd) {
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
      error: `budget_exceeded: projected $${projectedUsd.toFixed(6)} (spent $${params.spentUsd.toFixed(6)} + worst-case $${params.worstCaseUsd.toFixed(6)}) > cap $${params.maxBudgetUsd.toFixed(6)}`,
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
      wireError = redactSecrets(
        `Unexpected destination ${request.method} ${parsedUrl.origin}${observedPath} (expected POST ${params.origin}${expectedPath})`,
        { extraSecrets: [params.credential] },
      );
      throw new Error(wireError);
    }
    const body = (await request.clone().json()) as Record<string, unknown>;
    const signal = extractWireThinkingSignal(protocol, body);
    observedWireToken = signal.token;
    observedIncludeThoughts = signal.includeThoughts;
    requestCount += 1;
    const response = await (params.send
      ? params.send(request)
      : fetch(request, { redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]) }));
    observedStatus = response.status;
    if (response.status !== 200) {
      await response.body?.cancel();
      return new Response(null, { status: response.status });
    }
    return response;
  };

  const modelConfig = { ...config, maxOutputTokens: params.maxOutputTokens };
  const { provider, model, credentials, pricingBasis } = await createNomiProvider(
    modelConfig,
    meteredFetch,
    LANE_STREAM_WATCHDOG,
  );
  const supportedThinkingLevels = getSupportedThinkingLevels(model);
  assert.deepEqual(supportedThinkingLevels, [...params.fact.reasoningLevels]);

  const models = createModels({ credentials });
  models.setProvider(provider);
  const systemPrompt = 'Solve the problem and respond with one integer.';
  const baseStream = createLaneStreamFn(models, {
    model: modelConfig,
    fetch: meteredFetch,
    projectDir: params.projectDir,
    tools: [],
    systemPrompt,
  });

  let ended = false;
  const agent = new Agent({
    initialState: {
      model,
      systemPrompt,
      tools: [],
      thinkingLevel: params.level,
    },
    identity: { attribution: null },
    streamFn: (chosen, ctx, streamOpts) => baseStream(chosen, ctx, { ...streamOpts, maxRetries: 0 }),
    finishTurn: () => ({ action: 'end' }),
  });
  agent.subscribe((event) => {
    if (event.type === 'agent_end') ended = true;
  });

  const startedAt = Date.now();
  await agent.prompt(PROBE_PROMPT);

  const assistantMessage = [...agent.state.messages]
    .reverse()
    .find((msg): msg is AssistantMessage => msg.role === 'assistant');
  const projection = assistantMessage
    ? projectSingleShotResponse(assistantMessage, {
        supportedThinkingLevels: supportedThinkingLevels as readonly LaneThinkingLevel[],
        pricing: pricingBasis,
        ...(modelConfig.contextWindow === undefined ? {} : { contextWindow: modelConfig.contextWindow }),
      })
    : null;
  const assistantReplyNonEmpty = projection
    ? projection.parts.some(
        (part) => part.kind === 'assistant-text' && !part.streaming && !part.interrupted && part.text.trim().length > 0,
      )
    : false;
  const accounted = resolveCellUsageAndCost({
    usage: projection?.usage,
    pricing: params.pricing,
    worstCaseUsd: params.worstCaseUsd,
    requestCount,
  });
  const wireMatched =
    observedWireToken === expectedToken
    && (protocol !== 'google-generative-ai' || observedIncludeThoughts === true);
  const hasErrorPart = projection ? projection.parts.some((part) => part.kind === 'error') : true;
  const turnSucceeded =
    ended
    && !agent.state.isStreaming
    && !agent.state.errorMessage
    && !hasErrorPart
    && attempts === 1
    && requestCount === 1
    && observedPath === expectedPath
    && observedStatus === 200
    && assistantReplyNonEmpty
    && wireMatched;

  const rawError =
    wireError
    ?? (agent.state.errorMessage ? String(agent.state.errorMessage) : null)
    ?? (assistantMessage?.errorMessage ? String(assistantMessage.errorMessage) : null)
    ?? (wireMatched ? null : `wire mismatch: expected ${expectedToken}, observed ${String(observedWireToken)}`);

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
    inputTokens: accounted.inputTokens,
    outputTokens: accounted.outputTokens,
    reasoningTokens: accounted.reasoningTokens,
    estimatedCostUsd: accounted.estimatedCostUsd,
    assistantReplyNonEmpty,
    latencyMs: Date.now() - startedAt,
    turnSucceeded,
    error: rawError ? redactSecrets(rawError, { extraSecrets: [params.credential] }) : null,
  };
}

/** 付费档的出网口：拿着密钥的那一方（被测 App 主进程）替探针把请求发出去。这里只有占位串。 */
export type ProbeTransport = (request: Request) => Promise<Response>;

export async function runThinkingLevelsRehearsal(options: {
  tier: ProbeTier;
  send?: ProbeTransport;
  modelKeys?: readonly UpstreamTextModelKey[];
  maxBudgetUsd?: number;
  maxOutputTokens?: number;
  mockReplies?: readonly FixtureReply[];
  /** 仅限 mock 单测注入价目覆盖（例如设为 undefined 验证缺价目 fail-closed）；非 mock 档位一律拒绝。 */
  pricingOverrides?: Readonly<Partial<Record<UpstreamTextModelKey, Model['tokenPricing'] | undefined>>>;
  /** 仅限 mock 单测指向本机 loopback 测试桩（拒绝非 loopback 地址）。 */
  mockOrigin?: string;
}): Promise<ThinkingLevelsReport> {
  const tier = options.tier;
  const maxBudgetUsd = options.maxBudgetUsd ?? DEFAULT_MAX_BUDGET_USD;
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const credential = tier === 'mock' ? 'local-fixture' : 'app-held-key';
  if (tier !== 'mock' && !options.send) throw new Error('Paid tier starts from tests/ux/chat-thinking-levels.paid.mjs');
  if (tier === 'mock' && options.send) throw new Error('send is only allowed in the paid tier');
  if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) throw new Error(`Invalid maxBudgetUsd: ${String(maxBudgetUsd)}`);
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) {
    throw new Error(`Invalid maxOutputTokens: ${String(maxOutputTokens)}`);
  }
  if (options.pricingOverrides !== undefined && tier !== 'mock') {
    throw new Error('pricingOverrides is only allowed in mock tier');
  }
  if (options.mockReplies !== undefined && tier !== 'mock') {
    throw new Error('mockReplies is only allowed in mock tier');
  }
  if (options.mockOrigin !== undefined) {
    if (tier !== 'mock') throw new Error('mockOrigin is only allowed in mock tier');
    const parsedOrigin = new URL(options.mockOrigin);
    if (parsedOrigin.hostname !== '127.0.0.1' && parsedOrigin.hostname !== 'localhost') {
      throw new Error('mockOrigin must use loopback host (127.0.0.1 or localhost)');
    }
  }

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

    // 出网前全量预检：每个目标模型都必须有完整 facts、种子行与有效价目（缺价目直接 fail-closed，零请求）。
    const preflightPlan = targetKeys.map((modelKey) => {
      const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey];
      const row = catalog.models.find((item) => item.vendorKey === 'apimart' && item.kind === 'text' && item.modelKey === modelKey);
      if (!fact || !row) throw new Error(`Missing model facts or seed row for ${modelKey}`);
      const hasOverride =
        tier === 'mock' && options.pricingOverrides !== undefined && Object.hasOwn(options.pricingOverrides, modelKey);
      const pricing = hasOverride ? options.pricingOverrides![modelKey] : row.tokenPricing;
      let worstCaseUsd: number;
      try {
        worstCaseUsd = estimateMaxCallCostUsd(pricing, maxOutputTokens);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Model ${modelKey} failed pricing preflight: ${detail}`, { cause: error });
      }
      const pair = selectLowHighPair(fact);
      const protocol = nomiModelConfigFor(vendor, row, credential).kind;
      return { modelKey, fact, row, pricing, worstCaseUsd, pair, protocol };
    });

    const plannedReplies: FixtureReply[] = [];
    if (tier === 'mock' && !options.mockOrigin) {
      if (options.mockReplies) {
        plannedReplies.push(...options.mockReplies);
      } else {
        for (const item of preflightPlan) {
          plannedReplies.push(mockReplyFor(item.protocol, 'low'), mockReplyFor(item.protocol, 'high'));
        }
      }
    }

    const fixture = tier === 'mock' && !options.mockOrigin ? await createHttpFixture(plannedReplies) : undefined;
    try {
      const origin = options.mockOrigin
        ? new URL(options.mockOrigin).origin
        : fixture
          ? new URL(fixture.baseURL).origin
          : 'https://api.apimart.ai';
      for (const item of preflightPlan) {
        const { modelKey, fact, pair, pricing, worstCaseUsd } = item;
        const readinessIssues = probeReadinessIssues(fact);

        const low = await probeCell({
          modelKey,
          fact,
          slot: 'low',
          level: pair.low,
          tier,
          credential,
          send: options.send,
          projectDir: world.projectsDir,
          origin,
          maxOutputTokens,
          spentUsd: totalEstimatedCostUsd,
          maxBudgetUsd,
          pricing,
          worstCaseUsd,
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
              send: options.send,
              projectDir: world.projectsDir,
              origin,
              maxOutputTokens,
              spentUsd: totalEstimatedCostUsd,
              maxBudgetUsd,
              pricing,
              worstCaseUsd,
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

async function cliMain() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.tier !== 'mock') throw new Error('Paid tier starts from tests/ux/chat-thinking-levels.paid.mjs');
  const report = await runThinkingLevelsRehearsal({
    tier: parsed.tier,
    modelKeys: parsed.modelKeys,
    maxBudgetUsd: parsed.maxBudgetUsd,
    maxOutputTokens: parsed.maxOutputTokens,
  });
  const rawJson = JSON.stringify(report, null, 2);
  const json = redactSecrets(rawJson);
  if (parsed.outPath) {
    await writeProbeReportFile(parsed.outPath, `${json}\n`);
  }
  console.log(json);
  if (!report.passed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cliMain().catch((error) => {
    console.error(`Thinking-level probe failed: ${formatProbeError(error)}`);
    process.exitCode = 1;
  });
}
