import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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

const ENV_SECRET_NAME_RE = /(?:API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH)/i;
const KEY_PREFIX_RE = /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{4,}|AIza[0-9A-Za-z_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|gsk_[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b/g;
const SECRET_FIELD_NAMES =
  'api[_-]?key|x-api-key|authorization|proxy-authorization|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|secret[_-]?key|token|password|passwd|credential';
const DQ_STRING_VALUE = String.raw`"(?:\\.|[^"\\\r\n])*"`;
const SQ_STRING_VALUE = String.raw`'(?:\\.|[^'\\\r\n])*'`;
const JSON_SECRET_KV_RE = new RegExp(
  `((["'])(?:${SECRET_FIELD_NAMES})\\2\\s*[:=]\\s*)(?:(${DQ_STRING_VALUE})|(${SQ_STRING_VALUE}))`,
  'gi',
);
const ESCAPED_JSON_SECRET_KV_RE = new RegExp(
  String.raw`(\\"(?:${SECRET_FIELD_NAMES})\\"\s*[:=]\s*\\")(?:\\\\\\\\|\\\\\\"|\\\\(?!\\")|[^"\\\r\n])*(\\")`,
  'gi',
);
const AUTH_HEADER_RE =
  /\b((?:proxy-)?authorization\s*[:=]\s*)(?:(?:Basic|Bearer|Token|Digest|ApiKey|Api-Key|OAuth|Negotiate|AWS4-HMAC-SHA256)\s+[^\s"',;}{]+|[^\s"',;}{]+)/gi;
const AUTH_KV_RE = new RegExp(
  `\\b((?:${SECRET_FIELD_NAMES})\\s*[:=]\\s*)(?:${DQ_STRING_VALUE}|${SQ_STRING_VALUE}|[^\\s"',;}{]+)`,
  'gi',
);
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const BASIC_AUTH_RE = /\b(Basic\s+)[A-Za-z0-9._~+/=-]+/gi;

function collectEnvSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const secrets: string[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    const trimmed = value.trim();
    if (trimmed.length < 6) continue;
    if (ENV_SECRET_NAME_RE.test(name)) secrets.push(trimmed);
  }
  return secrets;
}

/** 统一脱敏所有错误 / stderr / 报告输出中的密钥、JSON 凭据、Authorization 鉴权头与环境变量凭据。 */
export function redactSecrets(
  input: string,
  options?: { extraSecrets?: readonly (string | undefined)[]; env?: NodeJS.ProcessEnv },
): string {
  let out = input;
  const literals = new Set<string>();
  for (const item of options?.extraSecrets ?? []) {
    const trimmed = item?.trim();
    if (trimmed && trimmed.length >= 4 && trimmed !== 'local-fixture') literals.add(trimmed);
  }
  for (const item of collectEnvSecrets(options?.env)) {
    if (item && item.length >= 6 && item !== 'local-fixture') literals.add(item);
  }
  for (const secret of [...literals].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(
    JSON_SECRET_KV_RE,
    (_match, prefix: string, _keyQuote: string, dqVal?: string) =>
      `${prefix}${dqVal !== undefined ? '"[REDACTED]"' : "'[REDACTED]'"}`,
  );
  out = out.replace(ESCAPED_JSON_SECRET_KV_RE, '$1[REDACTED]$2');
  out = out.replace(AUTH_HEADER_RE, '$1[REDACTED]');
  out = out.replace(AUTH_KV_RE, '$1[REDACTED]');
  out = out.replace(BEARER_RE, '$1[REDACTED]');
  out = out.replace(BASIC_AUTH_RE, '$1[REDACTED]');
  out = out.replace(KEY_PREFIX_RE, '[REDACTED]');
  return out;
}

export function formatProbeError(error: unknown, extraSecrets: readonly (string | undefined)[] = []): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecrets(raw, { extraSecrets });
}

function hasValidPricing(pricing: Model['tokenPricing'] | undefined): pricing is NonNullable<Model['tokenPricing']> {
  return (
    Boolean(pricing)
    && typeof pricing!.inputPerMTokUsd === 'number'
    && Number.isFinite(pricing!.inputPerMTokUsd)
    && pricing!.inputPerMTokUsd >= 0
    && typeof pricing!.outputPerMTokUsd === 'number'
    && Number.isFinite(pricing!.outputPerMTokUsd)
    && pricing!.outputPerMTokUsd >= 0
  );
}

/** 按单价与输出上限估算单次请求最坏费用（USD），缺价目直接 fail-closed 抛错，绝不回退 $0。 */
export function estimateMaxCallCostUsd(
  pricing: Model['tokenPricing'] | undefined,
  maxOutputTokens: number,
  estimatedInputTokens = ESTIMATED_PROMPT_INPUT_TOKENS,
): number {
  if (!hasValidPricing(pricing)) {
    throw new Error('pricing_missing: model lacks valid tokenPricing (fail-closed; refusing $0 fallback)');
  }
  if (!Number.isFinite(maxOutputTokens) || maxOutputTokens <= 0) {
    throw new Error(`Invalid maxOutputTokens: ${String(maxOutputTokens)}`);
  }
  if (!Number.isFinite(estimatedInputTokens) || estimatedInputTokens < 0) {
    throw new Error(`Invalid estimatedInputTokens: ${String(estimatedInputTokens)}`);
  }
  return (pricing.inputPerMTokUsd * estimatedInputTokens + pricing.outputPerMTokUsd * maxOutputTokens) / 1_000_000;
}

function estimateActualCostUsd(
  pricing: Model['tokenPricing'] | undefined,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
): number {
  if (!hasValidPricing(pricing)) {
    throw new Error('pricing_missing: cannot compute actual cost without valid tokenPricing');
  }
  const cacheReadPrice = pricing.cacheReadPerMTokUsd ?? pricing.inputPerMTokUsd;
  const cacheWritePrice = pricing.cacheWritePerMTokUsd ?? pricing.inputPerMTokUsd;
  return (
    pricing.inputPerMTokUsd * inputTokens
    + cacheReadPrice * cacheReadTokens
    + cacheWritePrice * cacheWriteTokens
    + pricing.outputPerMTokUsd * outputTokens
  ) / 1_000_000;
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

/** 从 `LaneMetric`（`{ state: 'known', value: number } | ...`）解包数值；非 known 一律返回 null。 */
export function unwrapLaneMetric(metric: unknown): number | null {
  if (!metric || typeof metric !== 'object') return null;
  const record = metric as { state?: unknown; value?: unknown };
  if (record.state !== 'known') return null;
  return safeTokenCount(record.value);
}

/**
 * 结算单格用量与费用：
 * - 未出网（requestCount === 0）→ $0；
 * - 已出网但上游省略或未报全 usage（含 pi-ai 初始全 0）→ 强制按 worstCaseUsd 记账（绝不记 $0）；
 * - 上游报全正输入与正输出 → 按价目据实计费。
 */
export function resolveCellUsageAndCost(params: {
  usage:
    | {
        inputTokens?: unknown;
        outputTokens?: unknown;
        cacheReadTokens?: unknown;
        cacheWriteTokens?: unknown;
        reasoningTokens?: unknown;
      }
    | null
    | undefined;
  pricing: Model['tokenPricing'] | undefined;
  worstCaseUsd: number;
  requestCount: number;
}): {
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  estimatedCostUsd: number;
  usageOmitted: boolean;
} {
  const reasoningTokens = unwrapLaneMetric(params.usage?.reasoningTokens);
  if (params.requestCount === 0) {
    return {
      inputTokens: null,
      outputTokens: null,
      reasoningTokens,
      estimatedCostUsd: 0,
      usageOmitted: false,
    };
  }
  const rawInput = safeTokenCount(params.usage?.inputTokens);
  const rawOutput = safeTokenCount(params.usage?.outputTokens);
  const rawCacheRead = safeTokenCount(params.usage?.cacheReadTokens) ?? 0;
  const rawCacheWrite = safeTokenCount(params.usage?.cacheWriteTokens) ?? 0;
  const totalInput = (rawInput ?? 0) + rawCacheRead + rawCacheWrite;
  const usageReported = rawInput !== null && rawOutput !== null && totalInput > 0 && rawOutput > 0;
  if (!usageReported) {
    return {
      inputTokens: totalInput > 0 ? rawInput : null,
      outputTokens: rawOutput !== null && rawOutput > 0 ? rawOutput : null,
      reasoningTokens,
      estimatedCostUsd: params.worstCaseUsd,
      usageOmitted: true,
    };
  }
  return {
    inputTokens: rawInput,
    outputTokens: rawOutput,
    reasoningTokens,
    estimatedCostUsd: estimateActualCostUsd(params.pricing, rawInput, rawOutput, rawCacheRead, rawCacheWrite),
    usageOmitted: false,
  };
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

export async function runThinkingLevelsRehearsal(options: {
  tier: ProbeTier;
  credential?: string;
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
  const credential = tier === 'mock' ? 'local-fixture' : options.credential?.trim();
  if (!credential) throw new Error('Missing APIMART_API_KEY for live tier');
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

export function parseArgs(argv: readonly string[]) {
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
      else throw new Error('Invalid --tier value (expected "single")');
    } else if (arg === '--max-budget-usd') {
      const next = argv[++i];
      if (next === undefined) throw new Error('Missing value for --max-budget-usd (expected positive number)');
      maxBudgetUsd = Number(next);
      if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) {
        throw new Error('Invalid --max-budget-usd value (expected positive number)');
      }
    } else if (arg === '--max-output-tokens') {
      const next = argv[++i];
      if (next === undefined) throw new Error('Missing value for --max-output-tokens (expected positive integer)');
      maxOutputTokens = Number(next);
      if (!Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) {
        throw new Error('Invalid --max-output-tokens value (expected positive integer)');
      }
    } else if (arg === '--models') {
      const raw = argv[++i];
      if (!raw) throw new Error('Missing or empty --models value (expected comma-separated model keys)');
      const keys = raw.split(',').map((item) => item.trim()).filter(Boolean) as UpstreamTextModelKey[];
      if (keys.length === 0) throw new Error('Empty --models list');
      for (const key of keys) {
        if (!Object.hasOwn(UPSTREAM_TEXT_MODEL_FACTS, key)) {
          throw new Error('Unknown model key in --models (must match UPSTREAM_TEXT_MODEL_FACTS)');
        }
      }
      modelKeys = keys;
    } else if (arg === '--out') {
      const next = argv[++i];
      if (!next) throw new Error('Missing value for --out (expected output file path)');
      outPath = next;
    } else {
      throw new Error(
        'Unsupported CLI argument (allowed: --mock, --tier single, --max-budget-usd, --max-output-tokens, --models, --out)',
      );
    }
  }
  if (!tier) throw new Error('Specify --mock (free rehearsal) or --tier single (paid live run)');
  return { tier, maxBudgetUsd, maxOutputTokens, modelKeys, outPath };
}

export async function writeProbeReportFile(outPath: string, content: string): Promise<void> {
  const resolved = path.resolve(outPath);
  let failedCode: string | null = null;
  try {
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, content, 'utf8');
  } catch (error) {
    const candidateCode =
      error && typeof error === 'object' && 'code' in error
        ? (error as NodeJS.ErrnoException).code
        : undefined;
    const rawCode = typeof candidateCode === 'string' ? candidateCode : '';
    failedCode = /^[A-Z0-9_]+$/.test(rawCode) ? rawCode : 'WRITE_FAILED';
  }
  if (failedCode !== null) {
    throw new Error(`Failed to write --out report (${failedCode})`);
  }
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
  const rawJson = JSON.stringify(report, null, 2);
  if (credential && parsed.tier === 'single' && rawJson.includes(credential)) {
    throw new Error('Unsafe report: credential leaked');
  }
  const json = redactSecrets(rawJson, { extraSecrets: [credential] });
  if (parsed.outPath) {
    await writeProbeReportFile(parsed.outPath, `${json}\n`);
  }
  console.log(json);
  if (!report.passed) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cliMain().catch((error) => {
    console.error(`Thinking-level probe failed: ${formatProbeError(error, [process.env.APIMART_API_KEY])}`);
    process.exitCode = 1;
  });
}
