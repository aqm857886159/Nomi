// Agent lane · pi provider 的**唯一装配点**（阶段 4 前置 ③ 从 `harness/runtime/pi/model.mts` 搬来）
//
// 为什么搬：`laneHost.mts` 每开一条 lane 都要调 `createNomiProvider`，而它原来住在
// 阶段 4 要整个删掉的 `electron/harness/runtime/` 里——新通路依赖旧通路目录，这条反向边
// 会让「删旧目录」变成「顺手删掉新通路的模型装配」。搬过来之后旧位置只留一条 re-export
// （`pi/model.mts` 仍导出 `createNomiModelRuntime`，那是旧路 `session.mts` 的专属接缝，
// 随本目录一起死），**不是第二份实现**（P1）。
import { createAssistantMessageEventStream, createProvider, InMemoryCredentialStore, isContextOverflow, isRecoverableLength, type Api, type AssistantMessage,
  type AssistantMessageEventStream, type Model, type ProviderHeaders, type ProviderResponse, type ProviderStreams,
  type StreamOptions, type TranscriptContext } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy';
import { z } from 'zod';
import type { NomiModelConfig, NomiPricingBasis } from '../shared/agentLane/laneModelConfig.js';
import { GENERATED_THINKING_LEVELS, type ThinkingLevelMap } from '../shared/modelFacts.generated.js';
import { LANE_OUTPUT_TRUNCATED_DIAGNOSTIC, LANE_VENDOR_FAILURE_DIAGNOSTIC } from '../shared/agentLane/laneAssistantFault.js';
import { resolveStrictToolCallingSupport } from '../shared/textModelCapabilities.js';
import { modelCost } from './laneModelCost.mjs';
import { fitModelImages } from './laneModelImages.mjs';
import { thoughtSignatureLedger, type ThoughtSignatureLedger } from './laneThoughtSignatures.mjs';
import { BALANCE_CLASSIFIER_MARKER, guardProviderStreams, laneErrorAssistant, withClassifierMarker, type NomiStreamGuard } from './laneProviderGuard.mjs';
import { observeModelFetch, urlWithoutQuery, type ModelCallRecorder } from '../ai/modelCallFetch.js';
import { modelCallFailure } from '../ai/runtimeVendorError.js';
import { isThoughtSignatureRefusal, VendorRequestError } from '../shared/vendorFailure.js';
import { describeAgentError } from '../ai/agentError.js';
import { illegalHeaderRequestError } from '../jsonUtils.js';
import { appVersion, logInfo, logWarn } from '../logging/logger.js';

export type { NomiStreamGuard } from './laneProviderGuard.mjs';

export type { NomiModelConfig } from '../shared/agentLane/laneModelConfig.js';

const THINKING_LEVEL_KEY_SET = new Set<string>(GENERATED_THINKING_LEVELS);
const thinkingLevelMapSchema: z.ZodType<ThinkingLevelMap> = z
  .record(z.string(), z.string().nullable())
  .refine((value) => Object.keys(value).every((key) => THINKING_LEVEL_KEY_SET.has(key)), 'thinkingLevelMap keys must be valid ThinkingLevel');

const modelConfigSchema = z.object({
  kind: z.enum(['openai-compatible', 'openai-responses', 'anthropic', 'google-generative-ai']),
  providerId: z.string().min(1).refine((value) => value === value.trim(), 'providerId must be exact'),
  modelId: z.string().min(1).refine((value) => value === value.trim(), 'modelId must be exact'),
  baseURL: z.url().refine((value) => /^https?:\/\//.test(value), 'HTTP model endpoint required'),
  authType: z.enum(['api-key', 'none']),
  apiKey: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  contextWindow: z.int().positive().optional(),
  maxOutputTokens: z.int().positive().optional(),
  temperature: z.number().optional(),
  tokenPricing: z.object({
    inputPerMTokUsd: z.number().nonnegative(),
    outputPerMTokUsd: z.number().nonnegative(),
    cacheReadPerMTokUsd: z.number().nonnegative().optional(),
    cacheWritePerMTokUsd: z.number().nonnegative().optional(),
  }).optional(),
  free: z.literal(true).optional(),
  reasoning: z.boolean().optional(),
  thinkingLevelMap: thinkingLevelMapSchema.optional(),
  compat: z.record(z.string(), z.unknown()).optional(),
  requestBodyOverrides: z.strictObject({ temperature: z.number().optional(), enable_thinking: z.boolean().optional() }).optional(),
}).superRefine((model, ctx) => {
  // 一个模型不能既有价目又声明免费：那样「花费」这一行有两个互相矛盾的答案，
  // 而下游必须在两者之间挑一个——挑哪个都是我们在替用户猜。
  if (model.tokenPricing && model.free) {
    ctx.addIssue({ code: "custom", message: 'tokenPricing and free are mutually exclusive' });
  }
  if (model.authType === 'none' && model.kind !== 'openai-compatible') {
    ctx.addIssue({ code: "custom", message: 'auth:none is supported only by openai-compatible' });
  }
  if (model.authType === 'api-key' && !model.apiKey?.trim()) {
    ctx.addIssue({ code: "custom", message: 'An explicit model API key is required' });
  }
});

// Keep runtime validation private; the CJS/ESM boundary owns the canonical type.
const configCompatibility: z.ZodType<NomiModelConfig> = modelConfigSchema;

const protocols = {
  'openai-compatible': { api: 'openai-completions', streams: openAICompletionsApi },
  'openai-responses': { api: 'openai-responses', streams: openAIResponsesApi },
  anthropic: { api: 'anthropic-messages', streams: anthropicMessagesApi },
  'google-generative-ai': { api: 'google-generative-ai', streams: googleGenerativeAIApi },
} as const;

function anthropicFetch(baseURL: string, fetchRequest: NonNullable<StreamOptions['fetch']>) {
  const base = new URL(baseURL);
  const basePath = base.pathname.replace(/\/+$/, '');
  const send: NonNullable<StreamOptions['fetch']> = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    // Old @ai-sdk/anthropic appends /messages, whereas native Anthropic appends
    // /v1/messages. Rewrite that one known SDK suffix, preserving every user
    // gateway prefix, query parameter and request body (including native PDF).
    if (url.origin !== base.origin || url.pathname !== `${basePath}/v1/messages`) {
      throw new Error('Unexpected Anthropic SDK endpoint');
    }
    url.pathname = `${basePath}/messages`;
    return fetchRequest(input instanceof Request ? new Request(url, input) : url, init);
  };
  return send;
}

/**
 * 预热协议的实现模块，只装调用方点名的那几条（pi 的 `*.lazy` 包装在第一次真发请求时才 import 它们；OpenAI 那两条带着整个 openai SDK，Anthropic 那条带着
 * Anthropic SDK）。只装不调：有意图时的预热（electron/ai/modelCallBridge.ts 的 prewarmModelCall）用它，让第一次用文本任务不再现装 SDK。
 *
 * **一条一条装、中间让出主进程**：Electron 主进程里一个模块图的装载是一整段同步活，三条一起 import 就是一段约 250–500ms 的卡顿
 * （实测，docs/evidence/2026-10-21-text-tasks-pi-ai/c6-prewarm-trigger.txt）；拆开后最长一段约 120ms（openai SDK 那条），
 * 段与段之间 IPC、渲染层的回话都能插进来。
 */
export async function prewarmProviderProtocols(protocols: readonly NomiModelConfig['kind'][]): Promise<void> {
  const load = {
    'openai-compatible': () => import('@earendil-works/pi-ai/api/openai-completions'),
    'openai-responses': () => import('@earendil-works/pi-ai/api/openai-responses'),
    anthropic: () => import('@earendil-works/pi-ai/api/anthropic-messages'),
    'google-generative-ai': () => import('@earendil-works/pi-ai/api/google-generative-ai'),
  } satisfies Record<NomiModelConfig['kind'], () => Promise<unknown>>;
  const yieldToMain = () => new Promise<void>((resolve) => setImmediate(resolve));
  for (const protocol of new Set(protocols)) {
    await yieldToMain();
    await load[protocol]();
  }
  await yieldToMain();
}

function isBalanceFailure(failure: Error): boolean {
  return failure instanceof VendorRequestError && failure.structured.category === 'balance';
}

/**
 * 将最后一次 HTTP / SSE 失败或本机拒发挂在 diagnostics，避免 pi 从编码后的载荷里误读状态码。
 * 只有余额失败需要给回合重试判据附加停止标记。用户看到的是诊断里的原话和共享类别。
 */
function withVendorFailure(message: AssistantMessage, vendorKey: string, recorder: ModelCallRecorder): AssistantMessage {
  if (message.stopReason !== 'error') return message;
  const attempt = recorder.lastAttempt();
  const hasVendorAttempt = attempt?.kind === 'http' || attempt?.kind === 'refused' || (attempt?.kind === 'response' && Boolean(attempt.sseErrorBody));
  if (!hasVendorAttempt) return message;
  try {
    const failure = modelCallFailure({ vendorKey, errorMessage: message.errorMessage, attempt, redact: recorder.redact });
    const payload = describeAgentError(failure);
    return { ...message,
      ...(isBalanceFailure(failure) ? { errorMessage: withClassifierMarker(message.errorMessage ?? '', BALANCE_CLASSIFIER_MARKER) } : {}),
      diagnostics: [...(message.diagnostics ?? []),
      { type: LANE_VENDOR_FAILURE_DIAGNOSTIC, timestamp: Date.now(), details: { message: payload } }] };
  } catch (error) {
    // 铸不出载荷也不能把这条失败弄丢（终止事件推不出去，回合就一直挂着）：退回 pi 原样那条，记一笔。
    logWarn('agent', 'lane-vendor-failure-annotation-failed', { vendorKey }, error);
    return message;
  }
}

/**
 * 出门前请求头守卫拦下时 pi 看到的那一句（固定、不带码点数字）：pi 的重试判据对 errorMessage 跑状态码正则，
 * 守卫原话里的「码点 5029」一类数字会被认成 502 去重试。给人看的说法由 withVendorFailure 按留证（refused）铸成载荷挂在诊断槽上。
 */
const HEADER_GUARD_TEXT = 'Nomi stopped this model request before sending it: a request header has characters that cannot be sent.';

const TRUNCATED_TOOL_CALL_TEXT = "Nomi stopped this reply: the model's output reached its length cap while it was writing a tool call, "
  + 'so the incomplete tool call was not run.';

const ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS = 4_096;
const INTERNAL_THINKING_CEILING_TOKENS = 16_384;

function declaredOutputCap(config: NomiModelConfig): number | undefined {
  return config.maxOutputTokens ?? (config.kind === 'anthropic' ? ANTHROPIC_DEFAULT_MAX_OUTPUT_TOKENS : undefined);
}

/**
 * 一条回复写到一半撞了输出上限（`finish_reason: length`）、里面还有工具调用，而且不是上下文装不下导致的截断 → 改成一次
 * **不可重试的失败**，工具调用不交出去，并挂上 `LANE_OUTPUT_TRUNCATED_DIAGNOSTIC` 由投影层给出人话指引。
 */
function truncatedToolCallFailure(message: AssistantMessage, intendedOutputLimit: number, contextWindow: number): AssistantMessage | undefined {
  if (message.stopReason !== 'length' || !message.content.some((block) => block.type === 'toolCall')) return undefined;
  if (isContextOverflow(message, contextWindow) || isRecoverableLength(message, intendedOutputLimit)) return undefined;
  return {
    ...message,
    stopReason: 'error',
    errorMessage: TRUNCATED_TOOL_CALL_TEXT,
    content: message.content.filter((block) => block.type !== 'toolCall'),
    diagnostics: [...(message.diagnostics ?? []), { type: LANE_OUTPUT_TRUNCATED_DIAGNOSTIC, timestamp: Date.now(),
      details: { reason: 'output_cap_tool_call', outputTokens: message.usage.output, intendedOutputLimit } }],
  };
}

/**
 * 原样、按序转交一条流，只在终止事件上定结果（`settle`）：失败挂载荷；成功收场若被 `settle` 改成失败（截断的工具调用），
 * 推出去的就是一条 `error` 事件而不是 `done`。终止事件就是 `result()` 的来源，所以这一步发生在**推出去之前**
 * （与 laneProviderGuard 的归一同理）；没推终止事件、只被 `end(result)` 收尾的流，按结果再定一次。
 *
 * `sendAgain`：一个字都还没出就失败时问它一次，说是就从头再发，最多一次。被换下的那次不往外推，所以对话、用量和 pi 的重试都只看见一次调用；
 * 两次的 `start`（响应头到了）只推先来的那个。
 */
function settleTerminal(
  chosen: Pick<Model<Api>, 'api' | 'provider' | 'id'>,
  start: () => AssistantMessageEventStream | Promise<AssistantMessageEventStream>,
  settle: (message: AssistantMessage) => AssistantMessage,
  sendAgain?: (message: AssistantMessage) => boolean,
): AssistantMessageEventStream {
  const output = createAssistantMessageEventStream();
  void (async () => {
    const forward = async (mayAskAgain: boolean, headersSeen: boolean): Promise<void> => {
      const stream = await start();
      let settled: AssistantMessage | undefined;
      let spoke = false;
      for await (const event of stream) {
        if (event.type === 'start') {
          if (!headersSeen) output.push(event);
          headersSeen = true;
          continue;
        }
        if (event.type === 'error' && mayAskAgain && !spoke && sendAgain?.(event.error)) return forward(false, headersSeen);
        spoke = true;
        if (event.type === 'error') {
          settled = settle(event.error);
          output.push({ ...event, error: settled });
        } else if (event.type === 'done') {
          settled = settle(event.message);
          output.push(settled.stopReason === 'error' ? { type: 'error', reason: 'error', error: settled } : { ...event, message: settled });
        } else {
          output.push(event);
        }
      }
      output.end(settled ?? settle(await stream.result()));
    };
    try {
      await forward(true, false);
    } catch (err) {
      let error = laneErrorAssistant(chosen, err);
      try { error = settle(error); } catch { /* Preserve the original failure if annotation itself fails. */ }
      output.push({ type: 'error', reason: 'error', error });
      output.end(error);
    }
  })();
  return output;
}

/** 按 token 花了多少钱这件事的三态：只看目录里写了什么（为什么不能从算出来的 0 反推，见 `NomiPricingBasis`）。 */
export function pricingBasisOf(config: Pick<NomiModelConfig, 'tokenPricing' | 'free'>): NomiPricingBasis {
  return config.tokenPricing ? 'priced' : config.free ? 'free' : 'unpriced';
}

/**
 * Provider assembly, extracted so the two Nomi call sites build **one** pi provider
 * instead of two lookalikes: the legacy `createAgentSession` path
 * (`harness/runtime/pi/model.mts`) and the `AgentHarness` lane (`laneHost.mts`), which
 * needs a `Models` rather than a `ModelRuntime`. P1: a second copy of this would be a
 * parallel version, and the copy that drifts is always the one nobody is looking at.
 *
 * Literal configuration only; never use registerProvider's command/env-valued config surface.
 *
 * `guard` 装上传输层看门狗与厂商报文归一（`laneProviderGuard.mts`）。**旧路不传**——它在
 * `run.mts:164` 有自己那处接线（同一个 `observeNativeStream`，不同的预算与失败出口：
 * 旧路要 rejection，harness 要一条可重试的助手消息）。传了就会包两层看门狗。
 */
export function createNomiModelDescriptor(config: NomiModelConfig): Model<Api> {
  const protocol = protocols[config.kind];
  const baseUrl = config.baseURL.replace(/\/+$/, '');
  // pi-ai 对 openai-completions 默认按网址猜测开启 strict: true，但第三方 openai-compatible 中转站普遍不支持
  // strict JSON Schema / anyOf[..., null] 并直接报 HTTP 400；这里对 openai-compatible 显式默认关闭，仅在模型行
  // 明确声明 compat.supportsStrictMode === true 时启用；openai-responses 与 anthropic 保持原样按声明透传。
  const compat = config.kind === 'openai-compatible'
    ? { ...config.compat, supportsStrictMode: resolveStrictToolCallingSupport(config).supported }
    : config.compat;
  const model: Model<Api> = {
    provider: config.providerId, id: config.modelId, name: config.modelId,
    api: protocol.api, baseUrl, reasoning: config.reasoning ?? false, input: ['text', 'image'],
    // 契约层不认识 pi 的 `ThinkingLevelMap`（它是 `Partial<Record<ModelThinkingLevel, …>>`），
    // 键的合法性由 pi 自己在 `getSupportedThinkingLevels` 里过滤：认不出的键被忽略、
    // 值为 null 的档被剔掉。这里只负责原样递过去，不在两侧各维护一份档位清单。
    ...(config.thinkingLevelMap
      ? { thinkingLevelMap: config.thinkingLevelMap as Model<Api>['thinkingLevelMap'] } : {}),
    ...(compat ? { compat: compat as Model<Api>['compat'] } : {}),
    cost: modelCost(config.tokenPricing),
    // Descriptor maxTokens reflects only the actual wire output cap (4096 default on Anthropic, 0 when undeclared),
    // preventing pi-agent-core from misdiagnosing server-side 4K/8K output limits as context-window overflow.
    contextWindow: config.contextWindow ?? 128_000, maxTokens: declaredOutputCap(config) ?? 0,
  };
  return model;
}

/**
 * 交给协议实现之前的最后一步：`picked` 为假就把推理能力摘掉，只摘这一次请求用的那份模型（描述层仍按声明给 pi，
 * laneHost 算出的可选档 = 声明）。未声明输出上限时给 SDK 内部思考预算留 16,384 基数，线上请求体仍由 onPayload 按声明裁剪。
 *
 * `streamSimple` 一律 `picked`：照 pi 的约定，`reasoning: undefined` 就是「关」，由 pi 发档位表的 `off` 那一格（Chat 的
 * `reasoning_effort: "none"`、Responses 的 `reasoning.effort: "none"`）——lane 的「关」走的就是这条，上游才真不想。
 * 「没提档 = 普通请求」是一次性调用自己的事，在它唯一的主人 `callModelOnce` 里摘（laneModelCall.mts），不在这里猜。
 * 12-05 之前在这里按「夹档后是不是关」一起摘，lane 选「关」也被摘成普通请求：界面写关、上游照默认档推理。
 */
function sdkModelForCall(model: Model<Api>, picked: boolean): Model<Api> {
  const shaped = picked || !model.reasoning ? model : withoutReasoning(model);
  return shaped.maxTokens > 0 ? shaped : { ...shaped, maxTokens: INTERNAL_THINKING_CEILING_TOKENS };
}

/** 不推理的那份模型：pi 见到 `reasoning: false` 就不改请求（不发推理参数、系统提示不变 developer、Anthropic 不发 thinking）。 */
export function withoutReasoning(model: Model<Api>): Model<Api> {
  return { ...model, reasoning: false, thinkingLevelMap: undefined };
}

/** `stream`（协议原生选项）这次点名了推理：OpenAI 两条的 `reasoningEffort` / `reasoningSummary`，Anthropic 的 `thinkingEnabled: true`，Google 的 `thinking.enabled: true`。 */
function streamPicksReasoning(options: StreamOptions | undefined): boolean {
  const picked = options as {
    reasoningEffort?: unknown;
    reasoningSummary?: unknown;
    thinkingEnabled?: unknown;
    thinking?: { enabled?: unknown };
  } | undefined;
  return Boolean(
    picked?.reasoningEffort
    || picked?.reasoningSummary
    || picked?.thinkingEnabled === true
    || picked?.thinking?.enabled === true,
  );
}

export async function createNomiProvider(input: NomiModelConfig, fetchRequest: typeof globalThis.fetch, guard?: NomiStreamGuard) {
  if (typeof fetchRequest !== 'function') throw new Error('agent_lane_transport_required');
  const config = configCompatibility.parse(input);
  const credentials = new InMemoryCredentialStore();
  if (config.authType === 'api-key') {
    await credentials.modify(config.providerId, async () => ({ type: 'api_key', key: config.apiKey }));
  }
  const protocol = protocols[config.kind];
  const baseUrl = config.baseURL.replace(/\/+$/, '');
  const model = createNomiModelDescriptor(config);
  const headers: ProviderHeaders = { ...config.headers };
  if (config.authType === 'none') {
    for (const name of Object.keys(headers)) {
      if (['authorization', 'x-api-key', 'cf-aig-authorization'].includes(name.toLowerCase())) delete headers[name];
    }
    headers.Authorization = null;
  }
  const native = protocol.streams();
  const requestOptions = <T extends StreamOptions>(options: T | undefined, recorder: ModelCallRecorder, signatures: ThoughtSignatureLedger) => ({
    ...options,
    // 对供应商报的是 Nomi，不是 pi。
    identity: { userAgent: { custom: `Nomi/${appVersion()}` }, attribution: null },
    // 等多久算断由我们的看门狗说（`LANE_STREAM_WATCHDOG`）；pi 自己那份数会变成一个请求头发出去。
    timeoutMs: undefined,
    // pi requires a nonempty constructor key, even for keyless servers. This is
    // NOT a credential: the public null header suppression removes it on wire.
    ...(config.authType === 'none' ? { apiKey: 'nomi-keyless-constructor-only' } : {}),
    headers: { ...options?.headers, ...headers },
    fetch: config.kind === 'anthropic' ? anthropicFetch(baseUrl, recorder.fetch) : recorder.fetch,
    // pi 的 retryProviderRequest 先等 onResponse 再按状态码退避。此时还没生成终止消息，
    // 只靠 withVendorFailure 的回合标记挡不住单次模型调用内部的重发。
    onResponse: async (response: ProviderResponse, selected: Model<Api>) => {
      await options?.onResponse?.(response, selected);
      const attempt = recorder.lastAttempt();
      if (!options?.maxRetries || attempt?.kind !== 'http') return;
      const failure = modelCallFailure({ vendorKey: config.providerId, attempt, redact: recorder.redact });
      if (isBalanceFailure(failure)) throw failure;
    },
    onPayload: async (payload: unknown, selected: Model<Api>) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Expected a provider request object');
      }
      const body = { ...payload } as Record<string, unknown>;
      const cap = options?.maxTokens ?? declaredOutputCap(config);
      if (config.kind === 'google-generative-ai') {
        const currentConfig = body.config && typeof body.config === 'object' && !Array.isArray(body.config)
          ? { ...(body.config as Record<string, unknown>) }
          : {};
        if (cap === undefined) delete currentConfig.maxOutputTokens;
        else currentConfig.maxOutputTokens = cap;
        if (config.temperature !== undefined) currentConfig.temperature = config.temperature;
        body.config = currentConfig;
        return signatures.outgoing(((await options?.onPayload?.(body, selected)) ?? body) as object);
      }
      const wantsMaxCompletionTokens = config.kind === 'openai-compatible'
        && (config.compat?.maxTokensField === 'max_completion_tokens'
          || Object.prototype.hasOwnProperty.call(body, 'max_completion_tokens'));
      delete body.max_tokens;
      delete body.max_completion_tokens;
      delete body.max_output_tokens;
      if (cap !== undefined) {
        const tokenField = config.kind === 'openai-responses' ? 'max_output_tokens'
          : wantsMaxCompletionTokens ? 'max_completion_tokens' : 'max_tokens';
        body[tokenField] = cap;
      }
      if (config.temperature !== undefined) body.temperature = config.temperature;
      // 目录行声明的请求体覆盖（o1/o3 只收 temperature 1、kimi 的 enable_thinking…）只在这一处套：lane、文本任务、编译器
      // 同一份请求体规矩。值由写入口的初值函数写进目录，这里只读声明、不认模型名。Anthropic 那条协议不吃这些字段。
      const declared = config.kind === 'anthropic' || !config.requestBodyOverrides ? body : { ...body, ...config.requestBodyOverrides };
      return (await options?.onPayload?.(declared, selected)) ?? declared;
    },
  });
  // 每一次调用一份留证（最后那次尝试的事实 + 这次真正发出去的秘密）：失败收场时按它铸结构化载荷（withVendorFailure）。
  // lane 工作区、一次性提问、文本任务、编译器都经这一处出网——载荷在这里铸一次，谁都不用再各包一层。
  // 出门前先过请求头守卫（与生成同一份判据）：这次真正要带上的头 + 密钥（SDK 会把它拼进鉴权头）。
  const headerFailure = (options: StreamOptions | undefined) => {
    const outgoing: Record<string, string> = {};
    for (const [name, value] of Object.entries({ ...options?.headers, ...headers })) if (typeof value === 'string') outgoing[name] = value;
    if (config.authType === 'api-key' && config.apiKey) outgoing.Authorization = config.apiKey;
    return illegalHeaderRequestError(outgoing, { vendorKey: config.providerId, method: 'POST', url: urlWithoutQuery(baseUrl) });
  };
  const observed = (chosen: Model<Api>, context: TranscriptContext, options: StreamOptions | undefined,
    send: (context: TranscriptContext, recorder: ModelCallRecorder, signatures: ThoughtSignatureLedger) => AssistantMessageEventStream): AssistantMessageEventStream => {
    const recorder = observeModelFetch(fetchRequest, { modelId: config.modelId, knownSecrets: config.apiKey ? [config.apiKey] : [] });
    const settle = (message: AssistantMessage) => withVendorFailure(message, config.providerId, recorder);
    // 头里有发不出去的字符：一个字节都不出本机，把守卫的结构化失败记成这次调用的事实（文本任务 / 编译器读同一份留证），
    // 回一条已收场的失败流；不交给 SDK（它拼头时同步抛英文 ByteString 原文，分类器只能判「未知」）。
    const refused = headerFailure(options);
    if (refused) {
      recorder.refuse(refused);
      return settleTerminal(chosen, () => { throw new Error(HEADER_GUARD_TEXT); }, settle);
    }
    const intendedLimit = options?.maxTokens ?? chosen.maxTokens;
    const signatures = thoughtSignatureLedger();
    let fitted: Promise<TranscriptContext> | undefined;
    return settleTerminal(chosen, async () => send(await (fitted ??= fitModelImages(context)), recorder, signatures), (message) =>
      withVendorFailure(truncatedToolCallFailure(message, intendedLimit, chosen.contextWindow) ?? message, config.providerId, recorder),
    (message) => {
      const attempt = recorder.lastAttempt();
      const said = attempt?.kind === 'http' ? attempt.body : attempt?.kind === 'response' ? attempt.sseErrorBody : undefined;
      if (options?.signal?.aborted || !isThoughtSignatureRefusal(said ?? message.errorMessage ?? '')) return false;
      const signed = signatures.refuse();
      if (signed.length) logInfo('agent', 'lane-model-request-resent', { provider: chosen.provider, model: chosen.id, reason: 'thought-signature', signed: signed.join(' ') });
      return signed.length > 0;
    });
  };
  const base: ProviderStreams = {
    stream: (chosen, context, options) => observed(chosen, context, options, (fitted, ...call) =>
      native.stream(sdkModelForCall(chosen, streamPicksReasoning(options)), fitted, requestOptions(options, ...call))),
    streamSimple: (chosen, context, options) => observed(chosen, context, options, (fitted, ...call) =>
      native.streamSimple(sdkModelForCall(chosen, true), fitted, requestOptions(options, ...call))),
  };
  const streams = guard ? guardProviderStreams(base, guard) : base;
  const provider = createProvider({
    id: config.providerId, baseUrl, models: [model], api: streams,
    auth: { apiKey: {
      name: 'Nomi-owned credentials',
      resolve: async ({ credential }) => config.authType === 'none'
        ? { auth: { headers }, source: 'Nomi auth:none' }
        : credential?.key ? { auth: { apiKey: credential.key, headers }, source: 'Nomi memory credential' } : undefined,
    } },
  });
  return { provider, model, credentials, pricingBasis: pricingBasisOf(config) };
}
