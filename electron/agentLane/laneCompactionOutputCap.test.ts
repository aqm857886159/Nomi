import { describe, expect, it } from 'vitest';
import type { Api, Model } from '@earendil-works/pi-ai';
import { createAssistantMessageEventStream, normalizeContext } from '@earendil-works/pi-ai';
import { capCompactionStreamFn } from './laneContextBudget.mjs';
import { createNomiProvider, type NomiModelConfig } from './laneModelProvider.mjs';

const MODEL_BASE = {
  id: 'm1',
  name: 'm1',
  provider: 'p',
  api: 'openai-completions',
  baseUrl: 'http://127.0.0.1:9',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 0,
} as Model<Api>;

function capturingStream(captured: { maxTokens?: number; payload?: unknown }) {
  return ((chosenModel, _ctx, opts) => {
    captured.maxTokens = opts?.maxTokens;
    const stream = createAssistantMessageEventStream();
    void (async () => {
      captured.payload = await opts?.onPayload?.({ max_tokens: 16_000 }, chosenModel);
      stream.end({
        role: 'assistant', content: [], api: chosenModel.api, provider: chosenModel.provider, model: chosenModel.id,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop', timestamp: Date.now(),
      });
    })();
    return stream;
  }) as Parameters<typeof capCompactionStreamFn>[0];
}

function wireBody(kind: NomiModelConfig['kind'], maxOutputTokens?: number, requestBodyOverrides?: Record<string, unknown>) {
  let captured: Record<string, unknown> | undefined;
  const fakeFetch: typeof globalThis.fetch = async (_url, init) => {
    captured = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const body = kind === 'anthropic'
      ? 'event: message_start\ndata: {"type":"message_start","message":{"id":"m","type":"message","role":"assistant","content":[],"model":"m1","stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":0}}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n'
      : kind === 'openai-responses'
        ? 'event: response.completed\ndata: {"type":"response.completed","response":{"id":"r","status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n'
        : kind === 'google-generative-ai'
          ? 'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1,"totalTokenCount":2}}\n\n'
          : 'data: {"id":"c","object":"chat.completion.chunk","created":1,"model":"m1","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\ndata: [DONE]\n\n';
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const config: NomiModelConfig = {
    kind, providerId: 'p', modelId: 'm1', baseURL: 'http://127.0.0.1:9', authType: 'api-key', apiKey: 'test-key',
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(requestBodyOverrides ? { requestBodyOverrides } : {}),
  };
  return {
    config,
    fakeFetch,
    read: () => captured,
  };
}

describe('capCompactionStreamFn', () => {
  it('takes min of 5120, declared model maxTokens, and caller maxTokens', async () => {
    const cases: Array<[number, number | undefined, number]> = [
      [0, undefined, 5_120],
      [2_048, undefined, 2_048],
      [32_768, undefined, 5_120],
      [32_768, 1_024, 1_024],
      [2_048, 4_096, 2_048],
    ];
    for (const [modelCap, callerCap, expected] of cases) {
      const seen: { maxTokens?: number; payload?: unknown } = {};
      const wrapped = capCompactionStreamFn(capturingStream(seen));
      const stream = wrapped({ ...MODEL_BASE, maxTokens: modelCap }, normalizeContext({ messages: [] }), callerCap ? { maxTokens: callerCap } : undefined);
      await (await stream).result();
      expect(seen.maxTokens).toBe(expected);
      expect((seen.payload as Record<string, unknown>).max_tokens).toBe(expected);
    }
  });

  it('caps summary output across all 4 wire protocols while preserving smaller defaults and body overrides', async () => {
    const matrix: Array<{ kind: NomiModelConfig['kind']; field: string; nested?: string; declared?: number; expected: number }> = [
      { kind: 'openai-compatible', field: 'max_completion_tokens', expected: 5_120 },
      { kind: 'openai-compatible', field: 'max_completion_tokens', declared: 2_048, expected: 2_048 },
      { kind: 'openai-compatible', field: 'max_completion_tokens', declared: 32_768, expected: 5_120 },
      { kind: 'openai-responses', field: 'max_output_tokens', expected: 5_120 },
      { kind: 'openai-responses', field: 'max_output_tokens', declared: 32_768, expected: 5_120 },
      { kind: 'anthropic', field: 'max_tokens', expected: 4_096 },
      { kind: 'anthropic', field: 'max_tokens', declared: 16_384, expected: 5_120 },
      { kind: 'google-generative-ai', field: 'maxOutputTokens', nested: 'generationConfig', expected: 5_120 },
      { kind: 'google-generative-ai', field: 'maxOutputTokens', nested: 'generationConfig', declared: 1_536, expected: 1_536 },
    ];
    for (const row of matrix) {
      const probe = wireBody(row.kind, row.declared);
      const created = await createNomiProvider(probe.config, probe.fakeFetch);
      const capped = capCompactionStreamFn((m, ctx, opts) => created.provider.streamSimple(m, ctx, { ...opts, apiKey: 'test-key' }));
      const stream = capped(created.model, normalizeContext({ messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }));
      await (await stream).result();
      const body = probe.read()!;
      const target = row.nested ? (body[row.nested] as Record<string, unknown>) : body;
      const actual = row.kind === 'openai-compatible'
        ? (target.max_completion_tokens ?? target.max_tokens)
        : target[row.field];
      expect(actual, `${row.kind} declared=${row.declared} body=${JSON.stringify(body)}`).toBe(row.expected);
    }
  });
});
