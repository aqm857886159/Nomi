import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs';
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts';
import {
  laneCompactionSettings,
  maybeCompactLaneSession,
  recordSupersededReadEdits,
} from './laneContextBudget.mts';
import { openLaneSession } from './laneSession.mts';
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog';
import type { OpenLaneOptions } from './laneRuntimePort';
import { createLaneStreamFn } from './laneProviderGuard.mts';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir);
});

const makeInput = (content: string, extra?: Partial<LaneInputMessage['context']>): LaneInputMessage => ({
  role: 'nomi.input',
  timestamp: Date.now(),
  content,
  context: {
    approvalPolicy: { mode: 'request' },
    ...extra,
  },
});

const makeFauxSetup = (contextWindow = 128_000) => {
  const faux = fauxProvider({
    provider: 'fixture',
    models: [{ id: 'm1', contextWindow, maxTokens: 4_096 }],
  });
  const models = createModels();
  models.setProvider(faux.provider);
  return { faux, models, model: faux.getModel('m1')! };
};

describe('Compaction nomi.input + system-prompt blindspot, cut-point, stale index & keepRecentTokens', () => {
  it('counts projected nomi.input and systemTokens when context_edit invalidates lastUsageIndex (63k blindspot repro)', async () => {
    const projectDir = makeTempDir('nomi-p0-compact-blindspot-');
    tempDirs.push(projectDir);
    const opened = await openLaneSession({ projectDir, laneName: 'main' });
    const { faux, models, model } = makeFauxSetup(128_000);
    const docSpec = LANE_MODEL_TOOL_CATALOG.find((s) => s.name === 'read_script')!;
    const options: OpenLaneOptions = {
      projectDir,
      tools: [{ ...docSpec, execute: async () => ({ ok: true as const, text: '' }) }],
      systemPrompt: 'sys',
      fetch: globalThis.fetch,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'm1', baseURL: 'https://fixture.invalid', authType: 'none' },
      input: {
        capture: () => ({ approvalPolicy: { mode: 'request' } }),
        activate: vi.fn(),
        rewritePayload: (p) => p,
        providerContent: async (msg) => msg.content,
      },
    };
    try {
      const { session } = opened;
      // Older turn (large enough to exceed keepRecentTokens=5_000 and be summarized)
      await session.appendMessage(makeInput('OLD_SCRIPT_BRIEF '.repeat(2_000)));
      await session.appendMessage({
        ...fauxAssistantMessage([fauxToolCall('read_script', {}, { id: 'c1' })], { stopReason: 'toolUse' }),
        usage: { input: 62_000, output: 150, cacheRead: 0, cacheWrite: 0, totalTokens: 63_150, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      });
      await session.appendMessage({
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'read_script',
        content: [{ type: 'text', text: 'R1 '.repeat(100) }],
        details: {},
        isError: false,
        timestamp: Date.now(),
      });
      // Recent turn (~5,500 tokens) kept intact after cut
      await session.appendMessage(makeInput('RECENT_CREATOR_REQUEST '.repeat(1_000)));
      await session.appendMessage({
        ...fauxAssistantMessage([fauxToolCall('read_script', {}, { id: 'c2' })], { stopReason: 'toolUse' }),
        usage: { input: 62_500, output: 150, cacheRead: 0, cacheWrite: 0, totalTokens: 63_150, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      });
      const latestId = await session.appendMessage({
        role: 'toolResult',
        toolCallId: 'c2',
        toolName: 'read_script',
        content: [{ type: 'text', text: 'R2 '.repeat(100) }],
        details: {},
        isError: false,
        timestamp: Date.now(),
      });
      // Appending context_edit invalidates lastUsageIndex -> forces fallback estimate!
      const edited = await recordSupersededReadEdits(session, [docSpec], latestId);
      expect(edited).toBe(true);

      faux.setResponses([fauxAssistantMessage('Compacted cleanly.')]);
      // Budget 80k -> threshold 60k. Without systemTokens (48k) + nomi.input (~14.5k), fallback collapses far below 60k!
      const compacted = await maybeCompactLaneSession({
        session,
        model,
        options,
        settings: laneCompactionSettings(128_000, 80_000),
        streamFn: createLaneStreamFn(models, options, { rewritePayload: false }),
        retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
        systemTokens: 48_000,
      });
      expect(compacted).toBe(true);
      const compactionEntry = session.branchEntries().find((e) => e.type === 'compaction');
      expect(compactionEntry).toBeDefined();
      if (compactionEntry?.type === 'compaction') {
        expect(compactionEntry.tokensBefore).toBeGreaterThan(60_000);
      }
    } finally {
      await opened.release();
    }
  });

  it('recognizes nomi.input as a valid turn-start cut point and preserves its exact entry ID', async () => {
    const projectDir = makeTempDir('nomi-p0-compact-cutpoint-');
    tempDirs.push(projectDir);
    const opened = await openLaneSession({ projectDir, laneName: 'main' });
    const { faux, models, model } = makeFauxSetup(128_000);
    const options: OpenLaneOptions = {
      projectDir,
      tools: [],
      systemPrompt: 'sys',
      fetch: globalThis.fetch,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'm1', baseURL: 'https://fixture.invalid', authType: 'none' },
      input: {
        capture: () => ({ approvalPolicy: { mode: 'request' } }),
        activate: vi.fn(),
        rewritePayload: (p) => p,
        providerContent: async (msg) => msg.content,
      },
    };
    try {
      const { session } = opened;
      await session.appendMessage(makeInput('OLD_USER_TURN '.repeat(300)));
      await session.appendMessage(fauxAssistantMessage('OLD_ASSISTANT_REPLY '.repeat(300)));
      const recentInputId = await session.appendMessage(makeInput('RECENT_USER_REQUEST '.repeat(80)));
      await session.appendMessage(fauxAssistantMessage('RECENT_ASSISTANT_REPLY '.repeat(80)));

      const seenPrompts: string[] = [];
      const baseStream = createLaneStreamFn(models, options, { rewritePayload: false });
      faux.setResponses([fauxAssistantMessage('Old turn summary.')]);
      const compacted = await maybeCompactLaneSession({
        session,
        model,
        options,
        force: true,
        settings: { enabled: true, reserveTokens: 1_000, keepRecentTokens: 500 },
        streamFn: (m, ctx, opts) => {
          seenPrompts.push(JSON.stringify(ctx.messages));
          return baseStream(m, ctx, opts);
        },
        retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
      });
      expect(compacted).toBe(true);
      const compactionEntry = session.branchEntries().find((e) => e.type === 'compaction');
      expect(compactionEntry?.type).toBe('compaction');
      if (compactionEntry?.type === 'compaction') {
        expect(compactionEntry.firstKeptEntryId).toBe(recentInputId);
      }
      expect(seenPrompts.join('')).toContain('OLD_USER_TURN');
      expect(seenPrompts.join('')).not.toContain('RECENT_USER_REQUEST');
    } finally {
      await opened.release();
    }
  });

  it('does not concatenate stale defaults-less model index onto persisted compaction summary', async () => {
    const projectDir = makeTempDir('nomi-p0-compact-summary-');
    tempDirs.push(projectDir);
    const opened = await openLaneSession({ projectDir, laneName: 'main' });
    const { faux, models, model } = makeFauxSetup(128_000);
    const options: OpenLaneOptions = {
      projectDir,
      tools: [],
      systemPrompt: 'sys',
      fetch: globalThis.fetch,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'm1', baseURL: 'https://fixture.invalid', authType: 'none' },
      input: {
        capture: () => ({ approvalPolicy: { mode: 'request' } }),
        activate: vi.fn(),
        rewritePayload: (p) => p,
        providerContent: async (msg) => msg.content,
      },
    };
    try {
      const { session } = opened;
      await session.appendMessage(makeInput('Turn 1 '.repeat(100)));
      await session.appendMessage(fauxAssistantMessage('Reply 1 '.repeat(100)));
      await session.appendMessage(makeInput('Turn 2 '.repeat(50), {
        availableModels: [{
          vendor: 'apimart',
          modelId: 'seedream-5-5',
          modelAlias: 'seedream-5-5',
          kind: 'image',
          label: 'Seedream 5.5',
          displayName: 'Seedream 5.5',
          defaultModeId: 't2i',
          modes: [{ modeId: 't2i', vendorTerm: 't2i', intent: 'text_to_image', hint: 't2i', params: [], slots: [] }],
        }],
      }));
      await session.appendMessage(fauxAssistantMessage('Reply 2 '.repeat(50)));

      faux.setResponses([fauxAssistantMessage('PURE_SUMMARY_ONLY')]);
      const compacted = await maybeCompactLaneSession({
        session,
        model,
        options,
        force: true,
        settings: { enabled: true, reserveTokens: 1_000, keepRecentTokens: 150 },
        streamFn: createLaneStreamFn(models, options, { rewritePayload: false }),
        retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 },
      });
      expect(compacted).toBe(true);
      const compactionEntry = session.branchEntries().find((e) => e.type === 'compaction');
      expect(compactionEntry?.type).toBe('compaction');
      if (compactionEntry?.type === 'compaction') {
        expect(compactionEntry.summary).toContain('PURE_SUMMARY_ONLY');
        expect(compactionEntry.summary).not.toContain('可用模型索引');
        expect(compactionEntry.summary).not.toContain('seedream-5-5@apimart');
      }
    } finally {
      await opened.release();
    }
  });

  it('makes KEEP_RECENT_TOKENS (5_000) reachable at default 80k budget (threshold 60k)', () => {
    const settings = laneCompactionSettings(128_000, 80_000);
    expect(settings.keepRecentTokens).toBe(5_000);
    const smaller = laneCompactionSettings(128_000, 40_000);
    expect(smaller.keepRecentTokens).toBe(Math.floor(30_000 / 8));
  });
});

describe('when to tidy up older conversation', () => {
  const cachedPrice = { inputPerMTokUsd: 2.4, outputPerMTokUsd: 12, cacheReadPerMTokUsd: 0.12 };
  const line = (window: number, settings: { reserveTokens: number }) => window - settings.reserveTokens;

  it('follows the window when the window is registered and cached reads are cheaper', () => {
    for (const [window, threshold, keep] of [[1_048_576, 360_000, 20_000], [200_000, 160_000, 20_000], [128_000, 102_400, 20_000], [32_000, 24_000, 6_000]] as const) {
      const settings = laneCompactionSettings(window, undefined, { contextWindow: window, tokenPricing: cachedPrice });
      expect([line(window, settings), settings.keepRecentTokens]).toEqual([threshold, keep]);
    }
  });

  it('keeps the 60k line when every request is billed at full price', () => {
    const { cacheReadPerMTokUsd: _cache, ...uncached } = cachedPrice;
    for (const tokenPricing of [uncached, { ...cachedPrice, cacheReadPerMTokUsd: 2.4 }, undefined]) {
      const settings = laneCompactionSettings(1_048_576, undefined, { contextWindow: 1_048_576, tokenPricing });
      expect([line(1_048_576, settings), settings.keepRecentTokens]).toEqual([60_000, 5_000]);
    }
  });

  it('does not guess a window that is not registered', () => {
    const settings = laneCompactionSettings(128_000, undefined, { tokenPricing: cachedPrice });
    expect([line(128_000, settings), settings.keepRecentTokens]).toEqual([60_000, 5_000]);
  });
});
