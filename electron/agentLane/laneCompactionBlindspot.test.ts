import { afterEach, describe, expect, it, vi } from 'vitest';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs';
import { laneInputMessage } from '../shared/agentLane/laneInputMessage';
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts';
import { openLaneSession } from './laneSession.mts';
import { tidySession } from '../../tests/agent-runtime/laneTidyFixture.mjs';
import type { OpenLaneOptions } from './laneRuntimePort';

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir);
});

const makeInput = (content: string, extra?: Partial<LaneInputMessage['details']>): LaneInputMessage =>
  laneInputMessage(content, { approvalPolicy: { mode: 'request' }, ...extra });

const summaryModel = () => fauxProvider({
  provider: 'fixture',
  models: [{ id: 'm1', contextWindow: 128_000, maxTokens: 4_096 }],
});

describe('整理旧对话：切在创作者的话上、摘要里不带过期的模型单子', () => {
  it('recognizes nomi.input as a valid turn-start cut point and preserves its exact entry ID', async () => {
    const projectDir = makeTempDir('nomi-p0-compact-cutpoint-');
    tempDirs.push(projectDir);
    const opened = await openLaneSession({ projectDir, laneName: 'main' });
    const faux = summaryModel();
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

      faux.setResponses([fauxAssistantMessage('Old turn summary.')]);
      const { entry, requests } = await tidySession({
        session, faux, options, settings: { enabled: true, reserveTokens: 1_000, keepRecentTokens: 500 },
      });
      expect(entry.firstKeptEntryId).toBe(recentInputId);
      expect(requests.join('')).toContain('OLD_USER_TURN');
      expect(requests.join('')).not.toContain('RECENT_USER_REQUEST');
    } finally {
      await opened.release();
    }
  });

  it('does not concatenate stale defaults-less model index onto persisted compaction summary', async () => {
    const projectDir = makeTempDir('nomi-p0-compact-summary-');
    tempDirs.push(projectDir);
    const opened = await openLaneSession({ projectDir, laneName: 'main' });
    const faux = summaryModel();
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
      const { entry } = await tidySession({
        session, faux, options, settings: { enabled: true, reserveTokens: 1_000, keepRecentTokens: 150 },
      });
      expect(entry.summary).toContain('PURE_SUMMARY_ONLY');
      expect(entry.summary).not.toContain('可用模型索引');
      expect(entry.summary).not.toContain('seedream-5-5@apimart');
    } finally {
      await opened.release();
    }
  });
});
