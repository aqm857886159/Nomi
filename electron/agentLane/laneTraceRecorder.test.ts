import { describe, expect, it } from 'vitest';
import { makeTempDir, cleanupTestTemp } from '../../scripts/_test-temp.mjs';
import type { LaneSession } from './laneSession.mjs';
import { LANE_TRACE_NOTE, deriveLaneTrace, type LaneTraceRun } from './laneTrace.mjs';
import { attachLaneTrace } from './laneTraceRecorder.mjs';
import type { LaneTurnCompletedEvent } from './laneRuntimePort.js';
import type { JsonValue } from '@earendil-works/pi-ai';

function makeSession(dir: string) {
  const customEntries: Array<{ customType: string; data: JsonValue }> = [];
  const entries = () => customEntries.map((item, i) => ({
    type: 'custom' as const,
    id: `c-${i}`,
    parentId: null,
    timestamp: new Date(1000 + i).toISOString(),
    customType: item.customType,
    data: item.data,
  }));
  const session = {
    metadata: { path: `${dir}/session.jsonl`, id: 'sess-trace-g1-g6', cwd: dir },
    entries,
    activeTranscript: () => ({ entries: entries(), headId: null }),
    branchEntries: () => [],
    appendCustomEntry: async (customType: string, data?: JsonValue) => {
      customEntries.push({ customType, data: data ?? null });
      return `c-${customEntries.length - 1}`;
    },
    appendDetachedCustomEntry: async (customType: string, data?: JsonValue) => {
      customEntries.push({ customType, data: data ?? null });
      return `c-${customEntries.length - 1}`;
    },
  } as unknown as LaneSession;
  return { session, customEntries };
}

describe('laneTraceRecorder G1/G6/cacheWrite/frozenModel', () => {
  it('separates transportRetries from toolErrorCount and attributes non-breaker failure to real tool code (not tool_retry_stopped)', async () => {
    const dir = makeTempDir('nomi-trace-g1-g6-');
    try {
      const { session, customEntries } = makeSession(dir);
      const completed: LaneTurnCompletedEvent[] = [];
      const model = { provider: 'apimart', model: 'model-start' };
      const recorder = attachLaneTrace({
        session,
        model,
        pricing: 'unpriced',
        onTurnCompleted: (event) => { completed.push(event); },
      });

      recorder.onRunStart({ runId: 'run-1', startedAt: 100 });
      // Mutating the caller's model object mid-run must not re-attribute the run.
      model.model = 'model-changed-mid-run';

      recorder.onBeforeRetry('run-1');
      recorder.onToolStart({ runId: 'run-1', toolCallId: 'call-1', toolName: 'draft_shots' });
      recorder.noteToolFailure('draft_shots', 'generation_input_invalid', 'call-1', ['shots.0.prompt']);
      recorder.onToolEnd({ runId: 'run-1', toolCallId: 'call-1', toolName: 'draft_shots', isError: true });

      recorder.onRunEnd({ runId: 'run-1', fromTipId: null, tipId: null, endedAt: 250, status: 'failed' });
      await recorder.close();

      const note = customEntries.find((e) => e.customType === LANE_TRACE_NOTE)?.data as unknown as LaneTraceRun;
      expect(note.transportRetries).toBe(1);
      expect(note.toolErrorCount).toBe(1);
      expect(note.retryCount).toBe(2);
      expect(note.stopped).toBe(false);
      expect(note.model).toEqual({ provider: 'apimart', model: 'model-start' });
      expect(completed).toHaveLength(1);
      expect(completed[0]?.breakerTripped).toBe(false);
      expect(completed[0]?.retryCount).toBe(2);
      expect(completed[0]?.problem?.code).toBe('laneTool.generation_input_invalid');
    } finally {
      cleanupTestTemp(dir);
    }
  });

  it('still reports tool_retry_stopped when the breaker actually stops the turn', async () => {
    const dir = makeTempDir('nomi-trace-breaker-');
    try {
      const { session, customEntries } = makeSession(dir);
      const completed: LaneTurnCompletedEvent[] = [];
      const recorder = attachLaneTrace({
        session,
        model: { provider: 'apimart', model: 'model-a' },
        pricing: 'unpriced',
        onTurnCompleted: (event) => { completed.push(event); },
      });

      recorder.onRunStart({ runId: 'run-2', startedAt: 100 });
      recorder.onToolStart({ runId: 'run-2', toolCallId: 'call-stop', toolName: 'draft_shots' });
      recorder.noteToolFailure('draft_shots', 'tool_retry_stopped', 'call-stop');
      recorder.onToolEnd({ runId: 'run-2', toolCallId: 'call-stop', toolName: 'draft_shots', isError: true });
      recorder.onRunEnd({ runId: 'run-2', fromTipId: null, tipId: null, endedAt: 200, status: 'completed' });
      await recorder.close();

      const note = customEntries.find((e) => e.customType === LANE_TRACE_NOTE)?.data as unknown as LaneTraceRun;
      expect(note.stopped).toBe(true);
      expect(note.transportRetries).toBe(0);
      expect(note.toolErrorCount).toBe(1);
      expect(completed[0]?.breakerTripped).toBe(true);
      expect(completed[0]?.problem?.code).toBe('laneTool.tool_retry_stopped');
    } finally {
      cleanupTestTemp(dir);
    }
  });

  it('includes cacheWrite in derived turn requestInputs', () => {
    const turns = deriveLaneTrace(
      [
        {
          type: 'message',
          id: 'm1',
          parentId: null,
          timestamp: new Date(1000).toISOString(),
          message: { role: 'user', content: [{ type: 'text', text: 'hi' }], timestamp: 1000 },
        },
        {
          type: 'message',
          id: 'm2',
          parentId: 'm1',
          timestamp: new Date(1100).toISOString(),
          message: {
            role: 'assistant',
            api: 'anthropic-messages',
            provider: 'apimart',
            model: 'claude-test',
            content: [{ type: 'text', text: 'hello' }],
            usage: {
              input: 100,
              output: 20,
              cacheRead: 300,
              cacheWrite: 50,
              totalTokens: 470,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'stop',
            timestamp: 1100,
          },
        },
      ] as never,
      'sess-cache',
      [],
    );
    expect(turns).toHaveLength(1);
    expect(turns[0]?.requestInputs).toEqual([450]);
  });
});
