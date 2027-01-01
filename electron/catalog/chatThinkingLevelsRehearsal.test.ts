import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fsSync from 'node:fs';
import fsPromises from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    app: { getPath: () => String(process.env.NOMI_SETTINGS_DIR), getAppPath: () => process.cwd(), isPackaged: false },
    ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(value),
      decryptString: (value: Buffer) => value.toString(),
    },
  };
});

import { UPSTREAM_TEXT_MODEL_FACTS, type UpstreamTextModelFact, type UpstreamTextModelKey } from '../shared/modelFacts.generated';
import { runThinkingLevelsRehearsal } from '../../scripts/eval-chat-thinking-levels';
import {
  estimateMaxCallCostUsd,
  expectedWireThinkingToken,
  extractWireThinkingSignal,
  formatProbeError,
  parseArgs,
  probeReadinessIssues,
  redactSecrets,
  resolveCellUsageAndCost,
  selectDisabledReasoningModels,
  selectLowHighPair,
  unwrapLaneMetric,
  writeProbeReportFile,
} from '../../scripts/eval-chat-thinking-levels-helpers';

describe('Issue #350 Item 2 · chat models thinking-level free rehearsal', () => {
  it('dynamically discovers all declareReasoning=false models from real UPSTREAM_TEXT_MODEL_FACTS and rehearses 2 cells (low+high) per discovered model', async () => {
    const expectedDisabled = (Object.keys(UPSTREAM_TEXT_MODEL_FACTS) as UpstreamTextModelKey[])
      .filter((key) => UPSTREAM_TEXT_MODEL_FACTS[key].declareReasoning === false)
      .sort((a, b) => a.localeCompare(b));
    const expectedEnabled = (Object.keys(UPSTREAM_TEXT_MODEL_FACTS) as UpstreamTextModelKey[])
      .filter((key) => UPSTREAM_TEXT_MODEL_FACTS[key].declareReasoning === true);

    const discovered = selectDisabledReasoningModels();
    expect(discovered).toEqual(expectedDisabled);
    expect(discovered.length).toBeGreaterThanOrEqual(1);
    for (const enabledKey of expectedEnabled) {
      expect(discovered).not.toContain(enabledKey);
    }

    for (const modelKey of discovered) {
      const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey];
      expect(fact.declareReasoning).toBe(false);
      const pair = selectLowHighPair(fact);
      expect(pair.low, `${modelKey}: distinct low/high`).not.toBe(pair.high);
      expect(fact.reasoningLevels, `${modelKey}: low supported`).toContain(pair.low);
      expect(fact.reasoningLevels, `${modelKey}: high supported`).toContain(pair.high);
    }

    const report = await runThinkingLevelsRehearsal({ tier: 'mock' });
    expect(report.tier).toBe('mock');
    expect(report.targetModelCount).toBe(discovered.length);
    expect(report.totalRequests).toBe(discovered.length * 2);
    expect(report.budgetStopped).toBe(false);
    expect(report.passed).toBe(true);
    expect(report.models).toHaveLength(discovered.length);
    expect(report.models.map((item) => item.modelKey)).toEqual(discovered);

    for (const row of report.models) {
      const fact = UPSTREAM_TEXT_MODEL_FACTS[row.modelKey];
      expect(row.low.requestCount).toBe(1);
      expect(row.high.requestCount).toBe(1);
      expect(row.low.turnSucceeded).toBe(true);
      expect(row.high.turnSucceeded).toBe(true);
      expect(row.low.wireMatched).toBe(true);
      expect(row.high.wireMatched).toBe(true);
      expect(row.wireDiffers).toBe(true);
      expect(row.passed).toBe(true);
      if (row.protocol === 'openai-compatible' || row.protocol === 'openai-responses') {
        expect(row.low.reasoningTokens).toBe(16);
        expect(row.high.reasoningTokens).toBe(128);
      }
      if (row.protocol === 'google-generative-ai') {
        expect(row.low.path).toBe(`/v1beta/models/${row.modelKey}:streamGenerateContent`);
        expect(row.low.includeThoughts).toBe(true);
        expect(row.high.includeThoughts).toBe(true);
        expect(row.low.observedWireToken).toBe(row.low.observedWireToken?.toUpperCase());
        expect(row.high.observedWireToken).toBe(row.high.observedWireToken?.toUpperCase());
      }
      const expectedIssues = probeReadinessIssues(fact);
      expect(row.readinessIssues).toEqual(expectedIssues);
      expect(row.panelEligible).toBe(row.passed && expectedIssues.length === 0);
    }
  }, 60_000);

  it('validates fixed synthetic fixtures, protocol wire serialization, and simulated completed default registrations (N -> N-2)', async () => {
    // 1) Fixed synthetic fixture: exact target count independent of real catalog changes.
    const baseFact = UPSTREAM_TEXT_MODEL_FACTS['gemini-4-neon'];
    const syntheticFacts: Record<string, UpstreamTextModelFact> = {
      'synth-disabled-b': { ...baseFact, declareReasoning: false },
      'synth-enabled-a': { ...baseFact, declareReasoning: true },
      'synth-disabled-a': { ...baseFact, declareReasoning: false },
      'synth-enabled-b': { ...baseFact, declareReasoning: true },
    };
    expect(selectDisabledReasoningModels(syntheticFacts)).toEqual(['synth-disabled-a', 'synth-disabled-b']);

    // 2) Simulated completed default registrations turning target count from N -> N-2 cleanly passes.
    const simulatedDefaults: readonly UpstreamTextModelKey[] = ['gemini-4-neon', 'deepseek-v4-pro'];
    const beforeRegistration: Record<string, UpstreamTextModelFact> = { ...UPSTREAM_TEXT_MODEL_FACTS };
    for (const key of simulatedDefaults) {
      beforeRegistration[key] = { ...beforeRegistration[key]!, declareReasoning: false };
    }
    const beforeTargets = selectDisabledReasoningModels(beforeRegistration);

    const afterRegistration: Record<string, UpstreamTextModelFact> = { ...beforeRegistration };
    for (const key of simulatedDefaults) {
      afterRegistration[key] = { ...afterRegistration[key]!, declareReasoning: true };
    }
    const afterTargets = selectDisabledReasoningModels(afterRegistration);

    expect(afterTargets).toHaveLength(beforeTargets.length - 2);
    for (const key of simulatedDefaults) {
      expect(beforeTargets).toContain(key);
      expect(afterTargets).not.toContain(key);
    }

    const reducedReport = await runThinkingLevelsRehearsal({ tier: 'mock', modelKeys: afterTargets });
    expect(reducedReport.targetModelCount).toBe(afterTargets.length);
    expect(reducedReport.totalRequests).toBe(afterTargets.length * 2);
    expect(reducedReport.budgetStopped).toBe(false);
    expect(reducedReport.passed).toBe(true);

    // 3) Explicit fixed model subset verifies Google native + OpenAI-compatible wire tokens & LaneMetric unwrapping
    //    regardless of whether those models remain declareReasoning=false in the real catalog.
    const fixedModels: readonly UpstreamTextModelKey[] = ['gemini-4-neon', 'deepseek-v4-pro', 'qwen3.8-max'];
    const fixedReport = await runThinkingLevelsRehearsal({ tier: 'mock', modelKeys: fixedModels });
    expect(fixedReport.targetModelCount).toBe(3);
    expect(fixedReport.totalRequests).toBe(6);
    expect(fixedReport.passed).toBe(true);

    const byKey = new Map(fixedReport.models.map((item) => [item.modelKey, item]));

    const gemini = byKey.get('gemini-4-neon')!;
    expect(gemini.protocol).toBe('google-generative-ai');
    expect(gemini.low.path).toBe('/v1beta/models/gemini-4-neon:streamGenerateContent');
    expect(gemini.low.observedWireToken).toBe('LOW');
    expect(gemini.high.observedWireToken).toBe('HIGH');
    expect(gemini.low.includeThoughts).toBe(true);
    expect(gemini.high.includeThoughts).toBe(true);
    expect(gemini.wireDiffers).toBe(true);
    expect(gemini.passed).toBe(true);

    const deepseek = byKey.get('deepseek-v4-pro')!;
    expect(deepseek.protocol).toBe('openai-compatible');
    expect(deepseek.low.observedWireToken).toBe('high');
    expect(deepseek.high.observedWireToken).toBe('max');
    expect(deepseek.low.reasoningTokens).toBe(16);
    expect(deepseek.high.reasoningTokens).toBe(128);
    expect(deepseek.wireDiffers).toBe(true);

    const qwenMax = byKey.get('qwen3.8-max')!;
    expect(qwenMax.low.observedWireToken).toBe('low');
    expect(qwenMax.high.observedWireToken).toBe('xhigh');
    expect(qwenMax.low.reasoningTokens).toBe(16);
    expect(qwenMax.high.reasoningTokens).toBe(128);
    expect(qwenMax.wireDiffers).toBe(true);

    // 4) Synthetic readiness issue checks (independent of real catalog registration progress).
    expect(probeReadinessIssues({ reasoning: true, thinkingLevelMap: null, offToken: null })).toEqual([
      'thinkingLevelMap is null (requires relayOverrides.thinkingLevelMap)',
    ]);
    expect(probeReadinessIssues({ reasoning: true, thinkingLevelMap: { low: 'low', high: 'high' }, offToken: undefined })).toEqual([
      'offToken is undefined (requires explicit null or wire string via relayOverrides.offToken)',
    ]);
    expect(probeReadinessIssues({ reasoning: true, thinkingLevelMap: { low: 'low', high: 'high' }, offToken: null })).toEqual([]);
  }, 60_000);

  it('extracts wire signals accurately and enforces the $0.50 paid budget cap before sending requests', async () => {
    expect(
      extractWireThinkingSignal('google-generative-ai', {
        generationConfig: { thinkingConfig: { includeThoughts: true, thinkingLevel: 'HIGH' } },
      }),
    ).toEqual({ token: 'HIGH', includeThoughts: true });

    expect(extractWireThinkingSignal('openai-compatible', { reasoning_effort: 'xhigh' })).toEqual({
      token: 'xhigh',
      includeThoughts: null,
    });

    expect(extractWireThinkingSignal('openai-compatible', { model: 'gemini-4-neon' })).toEqual({
      token: null,
      includeThoughts: null,
    });

    expect(expectedWireThinkingToken('google-generative-ai', UPSTREAM_TEXT_MODEL_FACTS['gemini-4-neon'], 'high')).toBe('HIGH');
    expect(expectedWireThinkingToken('openai-compatible', UPSTREAM_TEXT_MODEL_FACTS['deepseek-v4-pro'], 'max')).toBe('max');
    expect(probeReadinessIssues({ reasoning: false, thinkingLevelMap: null, offToken: undefined })).toHaveLength(3);

    // Paid tier stops BEFORE hitting network when maxBudgetUsd is below worst-case call cost.
    const worstCase = estimateMaxCallCostUsd(
      { inputPerMTokUsd: 8, outputPerMTokUsd: 40, source: { url: 'https://api.apimart.ai', checkedAt: '2026-12-26' } },
      1024,
    );
    expect(worstCase).toBeGreaterThan(0.04);

    const budgetCapped = await runThinkingLevelsRehearsal({
      tier: 'single',
      send: async () => { throw new Error('must not be sent'); },
      modelKeys: ['claude-fable-5.1'],
      maxBudgetUsd: 0.0001,
      maxOutputTokens: 1024,
    });
    expect(budgetCapped.budgetStopped).toBe(true);
    expect(budgetCapped.totalRequests).toBe(0);
    expect(budgetCapped.passed).toBe(false);
    expect(budgetCapped.models[0]?.low.error).toMatch(/^budget_exceeded:/);
  });

  it('blocks pricingOverrides on paid single tier, fails closed on missing pricing, charges worst-case on omitted usage, stops Fable 2x at 8192 before $0.50, and never retries on 429', async () => {
    // 0) Paid single tier MUST reject pricingOverrides immediately before sending any request (zero-price bypass blocked).
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(
        runThinkingLevelsRehearsal({
          tier: 'single',
          send: async () => { throw new Error('must not be sent'); },
          modelKeys: ['claude-fable-5.1'],
          maxBudgetUsd: 0.0001,
          pricingOverrides: {
            'claude-fable-5.1': {
              inputPerMTokUsd: 0,
              outputPerMTokUsd: 0,
              source: { url: 'https://example.invalid', checkedAt: '2026-12-26' },
            },
          },
        }),
      ).rejects.toThrow(/pricingOverrides is only allowed in mock tier/);
      await expect(
        runThinkingLevelsRehearsal({
          tier: 'single',
          send: async () => { throw new Error('must not be sent'); },
          modelKeys: ['claude-fable-5.1'],
          pricingOverrides: { 'claude-fable-5.1': undefined },
        }),
      ).rejects.toThrow(/pricingOverrides is only allowed in mock tier/);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }

    // The paid tier has no network path of its own: without the app's sender it refuses before anything runs.
    await expect(runThinkingLevelsRehearsal({ tier: 'single', modelKeys: ['deepseek-v4-pro'] }))
      .rejects.toThrow(/starts from tests\/ux\/chat-thinking-levels\.paid\.mjs/);

    // 1) Missing pricing fails closed (never $0 fallback).
    expect(() => estimateMaxCallCostUsd(undefined, 1024)).toThrow(/pricing_missing/);

    // 2) Unit verification: omitted / zero-filled usage charges worstCaseUsd (never $0).
    const fablePricing = {
      inputPerMTokUsd: 8,
      outputPerMTokUsd: 40,
      source: { url: 'https://api.apimart.ai', checkedAt: '2026-12-26' },
    };
    const fableWorstAt8192 = estimateMaxCallCostUsd(fablePricing, 8192);
    expect(fableWorstAt8192).toBeCloseTo(0.32968, 6);
    expect(fableWorstAt8192 * 2).toBeCloseTo(0.65936, 6);

    const zeroUsage = resolveCellUsageAndCost({
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      pricing: fablePricing,
      worstCaseUsd: fableWorstAt8192,
      requestCount: 1,
    });
    expect(zeroUsage.usageOmitted).toBe(true);
    expect(zeroUsage.inputTokens).toBeNull();
    expect(zeroUsage.outputTokens).toBeNull();
    expect(zeroUsage.estimatedCostUsd).toBeCloseTo(0.32968, 6);

    // 3) End-to-end: local SSE server omits `usage` completely on claude-fable-5.1 at 8192 tokens with $0.50 cap.
    // Request 1 charges $0.32968 worst-case; Request 2 projects $0.65936 > $0.50 and STOPS BEFORE hitting wire.
    let noUsageServerHits = 0;
    const noUsageServer = createServer(async (req, res) => {
      for await (const _chunk of req) {
        // drain
      }
      noUsageServerHits += 1;
      res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
      res.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-no-usage',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'claude-fable-5.1',
          choices: [{ index: 0, delta: { role: 'assistant', content: '69' }, finish_reason: null }],
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-no-usage',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'claude-fable-5.1',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    });
    noUsageServer.listen(0, '127.0.0.1');
    await once(noUsageServer, 'listening');
    const addr = noUsageServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected ephemeral TCP port');
    const noUsageOrigin = `http://127.0.0.1:${addr.port}`;

    try {
      // Missing pricing also fails closed BEFORE hitting the local server (0 hits).
      await expect(
        runThinkingLevelsRehearsal({
          tier: 'mock',
          modelKeys: ['claude-fable-5.1'],
          mockOrigin: noUsageOrigin,
          pricingOverrides: { 'claude-fable-5.1': undefined },
        }),
      ).rejects.toThrow(/pricing_missing/);
      expect(noUsageServerHits).toBe(0);

      // Fable at 8192 tokens with $0.50 cap: req 1 omits usage → charged $0.391495; req 2 projected $0.78299 > $0.50 → blocked!
      const report = await runThinkingLevelsRehearsal({
        tier: 'mock',
        modelKeys: ['claude-fable-5.1'],
        mockOrigin: noUsageOrigin,
        maxBudgetUsd: 0.5,
        maxOutputTokens: 8192,
      });
      expect(noUsageServerHits).toBe(1);
      expect(report.budgetStopped).toBe(true);
      expect(report.totalRequests).toBe(1);
      expect(report.passed).toBe(false);
      expect(report.models[0]?.low.inputTokens).toBeNull();
      expect(report.models[0]?.low.outputTokens).toBeNull();
      expect(report.models[0]?.low.estimatedCostUsd).toBeCloseTo(0.391495, 6);
      expect(report.models[0]?.high.requestCount).toBe(0);
      expect(report.models[0]?.high.estimatedCostUsd).toBe(0);
      expect(report.models[0]?.high.error).toMatch(/^budget_exceeded:.*0\.782990/);
      expect(report.totalEstimatedCostUsd).toBeCloseTo(0.391495, 6);
      expect(report.totalEstimatedCostUsd).toBeLessThanOrEqual(0.5);
    } finally {
      await new Promise<void>((resolve, reject) => {
        noUsageServer.closeAllConnections();
        noUsageServer.close((err) => (err ? reject(err) : resolve()));
      });
    }

    // 4) maxRetries=0 enforced: HTTP 429 triggers exactly 1 attempt per cell (0 retries).
    let rateLimitHits = 0;
    const rateLimitServer = createServer(async (req, res) => {
      for await (const _chunk of req) {
        // drain
      }
      rateLimitHits += 1;
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'rate limited' } }));
    });
    rateLimitServer.listen(0, '127.0.0.1');
    await once(rateLimitServer, 'listening');
    const rlAddr = rateLimitServer.address();
    if (!rlAddr || typeof rlAddr === 'string') throw new Error('Expected ephemeral TCP port');
    try {
      const rlReport = await runThinkingLevelsRehearsal({
        tier: 'mock',
        modelKeys: ['deepseek-v4-pro'],
        mockOrigin: `http://127.0.0.1:${rlAddr.port}`,
        maxBudgetUsd: 0.5,
        maxOutputTokens: 1024,
      });
      expect(rateLimitHits).toBe(2); // 1 for low + 1 for high, 0 retries
      expect(rlReport.models[0]?.low.requestCount).toBe(1);
      expect(rlReport.models[0]?.high.requestCount).toBe(1);
      expect(rlReport.models[0]?.low.estimatedCostUsd).toBeGreaterThan(0);
      expect(rlReport.passed).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => {
        rateLimitServer.closeAllConnections();
        rateLimitServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('unwraps LaneMetric objects accurately and redacts JSON keys, Basic/Bearer/Token auth headers, and raw CLI args across all paths', async () => {
    // LaneMetric unwrapping
    expect(unwrapLaneMetric({ state: 'known', value: 128 })).toBe(128);
    expect(unwrapLaneMetric({ state: 'known', value: 0 })).toBe(0);
    expect(unwrapLaneMetric({ state: 'unknown', reason: 'provider-omits-reasoning' })).toBeNull();
    expect(unwrapLaneMetric({ state: 'not-applicable', reason: 'model-has-no-reasoning' })).toBeNull();
    expect(unwrapLaneMetric({ state: 'known', value: -5 })).toBeNull();
    expect(unwrapLaneMetric({ state: 'known', value: Number.NaN })).toBeNull();
    expect(unwrapLaneMetric(42)).toBeNull();
    expect(unwrapLaneMetric(null)).toBeNull();

    // Secret redaction helper: env secrets, Bearer/Basic/Token headers, JSON-quoted keys (case-insensitive)
    const fakeKey = 'sk-fake-never-echo-1234567890abcdef';
    const fakeEnvSecret = 'apimart-env-secret-99887766';
    expect(redactSecrets(`Bearer ${fakeKey} api_key=abc123456789 ${fakeEnvSecret}`, {
      env: { APIMART_API_KEY: fakeEnvSecret },
    })).not.toContain(fakeKey);
    expect(redactSecrets(`Failed with ${fakeEnvSecret}`, {
      env: { APIMART_API_KEY: fakeEnvSecret },
    })).toBe('Failed with [REDACTED]');
    expect(formatProbeError(new Error(`Invalid header Bearer ${fakeKey}`), [fakeKey])).not.toContain(fakeKey);

    // Exact P2 counterexample 1: JSON-quoted api_key / authorization / token / access_token (case-insensitive)
    const jsonApiKeyRedacted = redactSecrets('{"api_key":"demo-private-key-only"}');
    expect(jsonApiKeyRedacted).not.toContain('demo-private-key-only');
    expect(jsonApiKeyRedacted).toBe('{"api_key":"[REDACTED]"}');

    const jsonMixedRedacted = redactSecrets(
      '{"API_KEY":"demo-private-key-only","Authorization":"Basic ZGVtbzpleGFtcGxl","token":"tok-secret-99","access_token":"acc-secret-88"}',
    );
    expect(jsonMixedRedacted).not.toContain('demo-private-key-only');
    expect(jsonMixedRedacted).not.toContain('ZGVtbzpleGFtcGxl');
    expect(jsonMixedRedacted).not.toContain('tok-secret-99');
    expect(jsonMixedRedacted).not.toContain('acc-secret-88');

    // Exact P2 counterexample 2: full Authorization: <scheme> <credential> (Basic / Bearer / Token)
    const basicHeaderRedacted = redactSecrets('Upstream rejected Authorization: Basic ZGVtbzpleGFtcGxl on retry');
    expect(basicHeaderRedacted).not.toContain('ZGVtbzpleGFtcGxl');
    expect(basicHeaderRedacted).toBe('Upstream rejected Authorization: [REDACTED] on retry');

    const tokenHeaderRedacted = redactSecrets('Authorization: Token demo-token-xyz-789');
    expect(tokenHeaderRedacted).not.toContain('demo-token-xyz-789');
    expect(tokenHeaderRedacted).toBe('Authorization: [REDACTED]');

    const standaloneBasicRedacted = redactSecrets('Rejected Basic ZGVtbzpleGFtcGxl');
    expect(standaloneBasicRedacted).not.toContain('ZGVtbzpleGFtcGxl');

    // Edge cases (REV-DEFAULT-350-P23-03): single quote inside JSON secret, escaped \" inside JSON secret, short Basic auth token
    const jsonSingleQuoteSecret = redactSecrets('{"api_key":"demo\'s-private-key","model":"gemini-4-neon"}');
    expect(jsonSingleQuoteSecret).not.toContain("demo's-private-key");
    expect(jsonSingleQuoteSecret).toBe('{"api_key":"[REDACTED]","model":"gemini-4-neon"}');

    const jsonEscapedDoubleQuoteSecret = redactSecrets('{"api_key":"sec\\"ret\\"val","model":"deepseek-v4-pro"}');
    expect(jsonEscapedDoubleQuoteSecret).not.toContain('sec');
    expect(jsonEscapedDoubleQuoteSecret).not.toContain('ret');
    expect(jsonEscapedDoubleQuoteSecret).toBe('{"api_key":"[REDACTED]","model":"deepseek-v4-pro"}');

    const escapedJsonWithEscapedQuote = redactSecrets(JSON.stringify('{"api_key":"sec\\"ret\\"val","ok":true}'));
    expect(escapedJsonWithEscapedQuote).not.toContain('sec');
    expect(escapedJsonWithEscapedQuote).not.toContain('ret');
    expect(escapedJsonWithEscapedQuote).toContain('\\"api_key\\":\\"[REDACTED]\\"');

    const shortBasicHeaderYq = redactSecrets('Upstream rejected Authorization: Basic YQ==');
    expect(shortBasicHeaderYq).not.toContain('YQ==');
    expect(shortBasicHeaderYq).toBe('Upstream rejected Authorization: [REDACTED]');

    const shortBasicHeaderAb = redactSecrets('Upstream rejected Authorization: Basic ab');
    expect(shortBasicHeaderAb).not.toContain('Basic ab');
    expect(shortBasicHeaderAb).toBe('Upstream rejected Authorization: [REDACTED]');

    const shortStandaloneBasicYq = redactSecrets('Rejected Basic YQ== on retry');
    expect(shortStandaloneBasicYq).not.toContain('YQ==');
    expect(shortStandaloneBasicYq).toBe('Rejected Basic [REDACTED] on retry');

    const shortStandaloneBasicAb = redactSecrets('Rejected Basic ab on retry');
    expect(shortStandaloneBasicAb).not.toContain('Basic ab');
    expect(shortStandaloneBasicAb).toBe('Rejected Basic [REDACTED] on retry');

    // End-to-end upstream error redaction through runThinkingLevelsRehearsal (SSE error chunk carrying both counterexamples)
    const leakyUpstreamServer = createServer(async (req, res) => {
      for await (const _chunk of req) {
        // drain
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
      res.end(
        `data: ${JSON.stringify({
          error: {
            message: 'Upstream failed with {"api_key":"demo-private-key-only"} and Authorization: Basic ZGVtbzpleGFtcGxl',
          },
        })}\n\n`,
      );
    });
    leakyUpstreamServer.listen(0, '127.0.0.1');
    await once(leakyUpstreamServer, 'listening');
    const leakyAddr = leakyUpstreamServer.address();
    if (!leakyAddr || typeof leakyAddr === 'string') throw new Error('Expected ephemeral TCP port');
    try {
      const leakyReport = await runThinkingLevelsRehearsal({
        tier: 'mock',
        modelKeys: ['deepseek-v4-pro'],
        mockOrigin: `http://127.0.0.1:${leakyAddr.port}`,
      });
      const serialized = JSON.stringify(leakyReport);
      expect(serialized).not.toContain('demo-private-key-only');
      expect(serialized).not.toContain('ZGVtbzpleGFtcGxl');
    } finally {
      await new Promise<void>((resolve, reject) => {
        leakyUpstreamServer.closeAllConnections();
        leakyUpstreamServer.close((err) => (err ? reject(err) : resolve()));
      });
    }

    // Exact P2 counterexample 3: parseArgs & real CLI NEVER echo untrusted raw CLI arg values (keys, JSON, or local paths)
    const rawLocalPath = '/Users/demo-user/private-workspace/secret-notes.json';
    const rawJsonArg = '{"api_key":"demo-private-key-only"}';
    for (const badArgv of [
      ['--mock', '--models', fakeKey],
      ['--mock', '--models', rawJsonArg],
      ['--mock', '--models', rawLocalPath],
      ['--tier', rawLocalPath],
      ['--mock', rawLocalPath],
    ]) {
      let caughtMessage = '';
      try {
        parseArgs(badArgv);
      } catch (error) {
        caughtMessage = error instanceof Error ? error.message : String(error);
      }
      expect(caughtMessage.length).toBeGreaterThan(0);
      expect(caughtMessage).not.toContain(fakeKey);
      expect(caughtMessage).not.toContain('demo-private-key-only');
      expect(caughtMessage).not.toContain(rawLocalPath);
      expect(caughtMessage).not.toContain('demo-user');
    }

    // Real CLI subprocess regressions: passing fake key, JSON secret, or local path never echoes them to stdout/stderr
    const scriptPath = path.resolve(process.cwd(), 'scripts/eval-chat-thinking-levels.ts');
    for (const cliArgs of [
      ['--mock', '--models', fakeKey],
      ['--mock', '--models', rawJsonArg],
      ['--mock', rawLocalPath],
    ]) {
      const cli = spawnSync(
        process.execPath,
        ['--import=tsx', scriptPath, ...cliArgs],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: { ...process.env, APIMART_API_KEY: fakeEnvSecret },
        },
      );
      expect(cli.status).toBe(1);
      expect(cli.stdout).not.toContain(fakeKey);
      expect(cli.stderr).not.toContain(fakeKey);
      expect(cli.stderr).not.toContain(fakeEnvSecret);
      expect(cli.stderr).not.toContain('demo-private-key-only');
      expect(cli.stderr).not.toContain(rawLocalPath);
      expect(cli.stderr).not.toContain('demo-user');
    }

    // Write failure on --out (EACCES / EISDIR / ENOTDIR) MUST emit only sanitized code + --out flag, NEVER raw output path
    const secretOutDir = '/Users/private-secret-user/restricted-dir';
    const secretOutPath = `${secretOutDir}/report.json`;
    const mkdirSpy = vi.spyOn(fsPromises, 'mkdir').mockResolvedValue(undefined);
    const writeFileSpy = vi.spyOn(fsPromises, 'writeFile').mockRejectedValue(
      Object.assign(new Error(`EACCES: permission denied, open '${secretOutPath}'`), { code: 'EACCES' }),
    );
    try {
      let writeErr = '';
      let writeErrCause: unknown;
      try {
        await writeProbeReportFile(secretOutPath, '{"ok":true}\n');
      } catch (error) {
        writeErr = error instanceof Error ? error.message : String(error);
        writeErrCause = error instanceof Error ? error.cause : undefined;
      }
      expect(writeErr).toBe('Failed to write --out report (EACCES)');
      expect(writeErrCause).toBeUndefined();
      expect(writeErr).not.toContain(secretOutPath);
      expect(writeErr).not.toContain('private-secret-user');
      expect(writeErr).not.toContain('restricted-dir');
    } finally {
      writeFileSpy.mockRestore();
      mkdirSpy.mockRestore();
    }

    // End-to-end CLI subprocess write failure: --out pointing to an existing directory triggers EISDIR without echoing path
    const tmpOutDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'nomi-private-out-marker-'));
    try {
      const cliWriteFail = spawnSync(
        process.execPath,
        ['--import=tsx', scriptPath, '--mock', '--models', 'deepseek-v4-pro', '--out', tmpOutDir],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: { ...process.env, APIMART_API_KEY: fakeEnvSecret },
        },
      );
      expect(cliWriteFail.status).toBe(1);
      expect(cliWriteFail.stderr).toMatch(/Failed to write --out report \([A-Z0-9_]+\)/);
      expect(cliWriteFail.stderr).not.toContain(tmpOutDir);
      expect(cliWriteFail.stderr).not.toContain('nomi-private-out-marker');
      expect(cliWriteFail.stderr).not.toContain(fakeEnvSecret);
      expect(cliWriteFail.stdout).not.toContain(tmpOutDir);
      expect(cliWriteFail.stdout).not.toContain('nomi-private-out-marker');
    } finally {
      fsSync.rmSync(tmpOutDir, { recursive: true, force: true });
    }
  });
});
