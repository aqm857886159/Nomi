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
  probeReadinessIssues,
  runThinkingLevelsRehearsal,
  selectDisabledReasoningModels,
  selectLowHighPair,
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

    // OpenAI-compatible relay models route to /v1/chat/completions with distinct reasoning_effort tokens.
    const deepseek = byKey.get('deepseek-v4-pro')!;
    expect(deepseek.protocol).toBe('openai-compatible');
    expect(deepseek.low.observedWireToken).toBe('high');
    expect(deepseek.high.observedWireToken).toBe('max');
    expect(deepseek.wireDiffers).toBe(true);

    const qwenMax = byKey.get('qwen3.8-max')!;
    expect(qwenMax.low.observedWireToken).toBe('low');
    expect(qwenMax.high.observedWireToken).toBe('xhigh');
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
});
