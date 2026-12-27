import fs from 'node:fs/promises';
import path from 'node:path';
import type { Model } from '../electron/catalog/types';
import {
  UPSTREAM_TEXT_MODEL_FACTS,
  type ActiveThinkingLevel,
  type TextModelProtocol,
  type UpstreamTextModelFact,
  type UpstreamTextModelKey,
} from '../electron/shared/modelFacts.generated';
import type { FixtureReply } from '../tests/agent-runtime/httpFixture.mjs';

export type ProbeTier = 'mock' | 'single';

export type LowHighPair = Readonly<{
  low: ActiveThinkingLevel;
  high: ActiveThinkingLevel;
}>;

export const DEFAULT_MAX_BUDGET_USD = 0.5;
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const ESTIMATED_PROMPT_INPUT_TOKENS = 250;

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

export function expectedPathFor(protocol: TextModelProtocol, modelId: string): string {
  if (protocol === 'google-generative-ai') return `/v1beta/models/${modelId}:streamGenerateContent`;
  if (protocol === 'openai-responses') return '/v1/responses';
  if (protocol === 'anthropic') return '/v1/messages';
  return '/v1/chat/completions';
}

export function mockReplyFor(protocol: TextModelProtocol, slot: 'low' | 'high'): FixtureReply {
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
  const hasCompleteUsagePayload = rawInput !== null && rawOutput !== null && totalInput > 0 && rawOutput > 0;
  if (!hasCompleteUsagePayload) {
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
