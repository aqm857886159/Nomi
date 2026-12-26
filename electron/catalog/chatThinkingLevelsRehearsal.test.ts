import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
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

import { UPSTREAM_TEXT_MODEL_FACTS } from '../shared/modelFacts.generated';
import {
  estimateMaxCallCostUsd,
  expectedWireThinkingToken,
  extractWireThinkingSignal,
  formatProbeError,
  parseArgs,
  probeReadinessIssues,
  redactSecrets,
  resolveCellUsageAndCost,
  runThinkingLevelsRehearsal,
  selectDisabledReasoningModels,
  selectLowHighPair,
  unwrapLaneMetric,
} from '../../scripts/eval-chat-thinking-levels';

describe('Issue #350 Item 2 · 16 chat models thinking-level free rehearsal', () => {
  it('discovers all 16 declareReasoning=false models from UPSTREAM_TEXT_MODEL_FACTS and derives distinct low/high pairs', () => {
    const targets = selectDisabledReasoningModels();
    expect(targets).toHaveLength(16);
    expect(targets).toContain('gemini-4-neon');
    expect(targets).toContain('deepseek-v4-pro');
    expect(targets).not.toContain('gpt-6-luna');

    for (const modelKey of targets) {
      const fact = UPSTREAM_TEXT_MODEL_FACTS[modelKey];
      const pair = selectLowHighPair(fact);
      expect(pair.low, `${modelKey}: distinct low/high`).not.toBe(pair.high);
      expect(fact.reasoningLevels, `${modelKey}: low supported`).toContain(pair.low);
      expect(fact.reasoningLevels, `${modelKey}: high supported`).toContain(pair.high);
    }

    // Specific non-standard level maps stay faithful to upstream facts:
    expect(selectLowHighPair(UPSTREAM_TEXT_MODEL_FACTS['deepseek-v4-pro'])).toEqual({ low: 'high', high: 'max' });
    expect(selectLowHighPair(UPSTREAM_TEXT_MODEL_FACTS['qwen3.8-max'])).toEqual({ low: 'low', high: 'xhigh' });
    expect(selectLowHighPair(UPSTREAM_TEXT_MODEL_FACTS['gemini-4-neon'])).toEqual({ low: 'low', high: 'high' });
  });

  it('rehearses all 16 models end-to-end over real pi-ai wire serialization with $0 external calls', async () => {
    const report = await runThinkingLevelsRehearsal({ tier: 'mock' });

    expect(report.tier).toBe('mock');
    expect(report.targetModelCount).toBe(16);
    expect(report.totalRequests).toBe(32);
    expect(report.budgetStopped).toBe(false);
    expect(report.passed).toBe(true);
    expect(report.models).toHaveLength(16);

    const byKey = new Map(report.models.map((item) => [item.modelKey, item]));

    // 4 Google native models route to /v1beta/...:streamGenerateContent with uppercase thinkingLevel + includeThoughts=true.
    for (const geminiKey of ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-3.8-flash'] as const) {
      const row = byKey.get(geminiKey)!;
      expect(row.protocol).toBe('google-generative-ai');
      expect(row.low.path).toBe(`/v1beta/models/${geminiKey}:streamGenerateContent`);
      expect(row.low.observedWireToken).toBe('LOW');
      expect(row.high.observedWireToken).toBe('HIGH');
      expect(row.low.includeThoughts).toBe(true);
      expect(row.high.includeThoughts).toBe(true);
      expect(row.wireDiffers).toBe(true);
      expect(row.passed).toBe(true);
    }

    // OpenAI-compatible relay models route to /v1/chat/completions with distinct reasoning_effort tokens
    // and unwrap LaneMetric reasoningTokens accurately (low=16, high=128).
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

    // Readiness blockers surface models missing explicit offToken or thinkingLevelMap before declareReasoning can flip true.
    expect(byKey.get('minimax-m3')!.readinessIssues.some((msg) => msg.includes('thinkingLevelMap'))).toBe(true);
    for (const missingOff of ['claude-haiku-5-5', 'deepseek-v4-pro', 'minimax-m3', 'qwen3.8-flash', 'qwen3.8-max'] as const) {
      expect(byKey.get(missingOff)!.readinessIssues.some((msg) => msg.includes('offToken'))).toBe(true);
      expect(byKey.get(missingOff)!.panelEligible).toBe(false);
    }
    expect(byKey.get('gemini-4-neon')!.readinessIssues).toEqual([]);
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
      credential: 'sk-never-sent',
      modelKeys: ['claude-fable-5.1'],
      maxBudgetUsd: 0.0001,
      maxOutputTokens: 1024,
    });
    expect(budgetCapped.budgetStopped).toBe(true);
    expect(budgetCapped.totalRequests).toBe(0);
    expect(budgetCapped.passed).toBe(false);
    expect(budgetCapped.models[0]?.low.error).toMatch(/^budget_exceeded:/);
  });

  it('fails closed on missing pricing, charges worst-case on omitted usage, stops Fable 2x at 8192 before $0.50, and never retries on 429', async () => {
    // 1) Missing pricing fails closed (never $0 fallback).
    expect(() => estimateMaxCallCostUsd(undefined, 1024)).toThrow(/pricing_missing/);
    await expect(
      runThinkingLevelsRehearsal({
        tier: 'single',
        credential: 'sk-never-sent',
        modelKeys: ['claude-fable-5.1'],
        pricingOverrides: { 'claude-fable-5.1': undefined },
      }),
    ).rejects.toThrow(/pricing_missing/);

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

      // Fable at 8192 tokens with $0.50 cap: req 1 omits usage → charged $0.32968; req 2 projected $0.65936 > $0.50 → blocked!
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
      expect(report.models[0]?.low.estimatedCostUsd).toBeCloseTo(0.32968, 6);
      expect(report.models[0]?.high.requestCount).toBe(0);
      expect(report.models[0]?.high.estimatedCostUsd).toBe(0);
      expect(report.models[0]?.high.error).toMatch(/^budget_exceeded:.*0\.659360/);
      expect(report.totalEstimatedCostUsd).toBeCloseTo(0.32968, 6);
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

  it('unwraps LaneMetric objects accurately and redacts secrets from all arg/error/stderr paths', () => {
    // LaneMetric unwrapping
    expect(unwrapLaneMetric({ state: 'known', value: 128 })).toBe(128);
    expect(unwrapLaneMetric({ state: 'known', value: 0 })).toBe(0);
    expect(unwrapLaneMetric({ state: 'unknown', reason: 'provider-omits-reasoning' })).toBeNull();
    expect(unwrapLaneMetric({ state: 'not-applicable', reason: 'model-has-no-reasoning' })).toBeNull();
    expect(unwrapLaneMetric({ state: 'known', value: -5 })).toBeNull();
    expect(unwrapLaneMetric({ state: 'known', value: Number.NaN })).toBeNull();
    expect(unwrapLaneMetric(42)).toBeNull();
    expect(unwrapLaneMetric(null)).toBeNull();

    // Secret redaction helper
    const fakeKey = 'sk-fake-never-echo-1234567890abcdef';
    const fakeEnvSecret = 'apimart-env-secret-99887766';
    expect(redactSecrets(`Bearer ${fakeKey} api_key=abc123456789 ${fakeEnvSecret}`, {
      env: { APIMART_API_KEY: fakeEnvSecret },
    })).not.toContain(fakeKey);
    expect(redactSecrets(`Failed with ${fakeEnvSecret}`, {
      env: { APIMART_API_KEY: fakeEnvSecret },
    })).toBe('Failed with [REDACTED]');
    expect(formatProbeError(new Error(`Invalid header Bearer ${fakeKey}`), [fakeKey])).not.toContain(fakeKey);

    // parseArgs never echoes key-like string passed via --models
    let caughtMessage = '';
    try {
      parseArgs(['--mock', '--models', fakeKey]);
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }
    expect(caughtMessage).toContain('[REDACTED]');
    expect(caughtMessage).not.toContain(fakeKey);

    // Real CLI subprocess regression: passing fake key via --models never echoes it to stderr
    const scriptPath = path.resolve(process.cwd(), 'scripts/eval-chat-thinking-levels.ts');
    const cli = spawnSync(
      process.execPath,
      ['--import=tsx', scriptPath, '--mock', '--models', fakeKey],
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
    expect(cli.stderr).toContain('[REDACTED]');
  });
});
