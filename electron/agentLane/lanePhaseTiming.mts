import type { LaneTracePublish } from '../shared/agentLane/laneContracts.js';
import { rendererRequestObservation } from '../capabilityCore/rendererRequestObservation.js';
import type { LaneExecutableTool } from './laneTools.mjs';

type Span = { startedAt: number; endedAt: number; durationMs: number };
type Visible = { publishedAt: number; ackedAt: number; durationMs: number };
type Interval = { start: number; end: number };
type Approval = Span & { waitedForUser: boolean; decidedAt: number | null };
type Port = { calls: number; durationMs: number; ipcRoundtrips: number };
type Identity = { runId: string; turnIndex: number };
export type LaneCallTiming = Identity & {
  toolName: string; toolCallId: string; batchIndex: number; resourceVersion: string | null;
  blocked: boolean; prepare: Span | null; approval: Approval | null; execute: Span | null;
  port: Port | null; finalize: Span | null; visible: Visible | null;
};
export type LaneTurnTiming = Identity & {
  turnId: string;
  queue: { submittedAt: number | null; runStartedAt: number; durationMs: number | null };
  model: (Span & { firstTokenAt: number | null; ttftMs: number | null })[];
  calls: LaneCallTiming[];
  batches: ReturnType<typeof summarizeBatchTiming>[];
  visible: Visible | null;
};
export type LaneRunTiming = { runId: string; turns: LaneTurnTiming[] };

export function wrapTimedExecutableTools(
  getTools: () => LaneExecutableTool[],
  trace: { readonly phase: ReturnType<typeof createLanePhaseTiming> | undefined },
) {
  const wrapped = new WeakMap<LaneExecutableTool, LaneExecutableTool>();
  return () => getTools().map(tool => {
    const existing = wrapped.get(tool);
    if (existing) return existing;
    const execute: LaneExecutableTool['execute'] = (id, ...args) => {
      const handler = () => tool.execute(id, ...args);
      return trace.phase ? trace.phase.execute(id, handler) : handler();
    };
    const timed = Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as LaneExecutableTool, tool, { execute });
    wrapped.set(tool, timed);
    return timed;
  });
}

export function computeIntervalUnionMs(intervals: readonly Interval[]): number {
  let total = 0;
  let right = -Infinity;
  for (const { start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
    if (end > start && end > right) {
      total += end - Math.max(start, right);
      right = end;
    }
  }
  return total;
}

export function computePeakConcurrency(intervals: readonly Interval[]): number {
  const events = intervals.flatMap(({ start, end }) => end > start
    ? [{ time: start, delta: 1 }, { time: end, delta: -1 }] : []);
  let count = 0;
  let peak = 0;
  for (const event of events.sort((a, b) => a.time - b.time || a.delta - b.delta)) {
    count += event.delta;
    peak = Math.max(peak, count);
  }
  return peak;
}

// The batch barrier opens when the last result is persisted. Gaps between
// sequential calls contribute to its critical path but not to the span union.
export function summarizeBatchTiming(batchIndex: number, calls: readonly LaneCallTiming[]) {
  const executions = calls.flatMap(c => c.execute ? [{ start: c.execute.startedAt, end: c.execute.endedAt }] : []);
  const spans = calls.flatMap(c => c.prepare && c.finalize
    ? [{ start: c.prepare.startedAt, end: c.finalize.endedAt, id: c.toolCallId }] : []);
  const last = spans.sort((a, b) => b.end - a.end)[0];
  return {
    batchIndex, toolCallIds: calls.map(c => c.toolCallId),
    executeUnionMs: computeIntervalUnionMs(executions), totalSpanUnionMs: computeIntervalUnionMs(spans),
    criticalPathMs: last ? last.end - Math.min(...spans.map(s => s.start)) : null,
    criticalToolCallId: last?.id ?? null, peakExecuteConcurrency: computePeakConcurrency(executions),
  };
}

// Use main's monotonic clock aligned to epoch milliseconds throughout. Only
// submission crosses clocks. Visibility ends on main after the renderer frame.
const now = () => performance.timeOrigin + performance.now();
const span = (startedAt: number, endedAt = now()): Span => ({ startedAt, endedAt, durationMs: endedAt - startedAt });

function version(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  for (const tag of [record.revision, record.version, record.resourceVersion, record.baseRevision, record.documentRevision, record.sourceDocumentRevision]) {
    if (typeof tag === 'number' && Number.isSafeInteger(tag)) return String(tag);
    if (typeof tag === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(tag)) return tag;
  }
  return null;
}

type ActiveCall = {
  call: LaneCallTiming; start: number; approvalStart?: number; decidedAt?: number; waiting?: boolean; finalStart?: number;
};

export function createLanePhaseTiming(runId: string, desktop: boolean) {
  const timing: LaneRunTiming = { runId, turns: [] };
  const active = new Map<string, ActiveCall>();
  let turn: LaneTurnTiming;
  let batchIndex = -1;
  let modelStart: number | undefined;
  let firstTokenAt: number | null = null;
  let seq = 0;
  const pending = new Map<number, { publishedAt: number; target: { visible: Visible | null } }>();
  let complete: (() => void) | undefined;

  function startTurn(turnId: string, runStartedAt: number, submission?: number) {
    const submittedAt = submission !== undefined && submission >= 0 && submission <= runStartedAt ? submission : null;
    turn = { turnId, runId, turnIndex: timing.turns.length,
      queue: { submittedAt, runStartedAt, durationMs: submittedAt === null ? null : runStartedAt - submittedAt },
      calls: [], model: [], batches: [], visible: null };
    timing.turns.push(turn);
    batchIndex = -1;
  }
  function publish(toolCallId?: string): LaneTracePublish | undefined {
    const target = toolCallId ? active.get(toolCallId)?.call : turn;
    if (!desktop || !target) return;
    const publishedAt = now();
    pending.set(++seq, { target, publishedAt });
    return { runId, seq, publishedAtEpochMs: publishedAt, settledToolCallIds: toolCallId ? [toolCallId] : [] };
  }
  function finalize(id: string, executed: boolean) {
    const item = active.get(id);
    if (!item || item.finalStart !== undefined) return;
    item.finalStart = now();
    item.call.prepare ??= span(item.start, item.finalStart);
    item.call.blocked = !executed;
  }
  function observe<T>(id: string, operation: () => T): T {
    const call = active.get(id)?.call;
    if (!call) return operation();
    return rendererRequestObservation.run((durationMs, result) => {
      const port = call.port ??= { calls: 0, ipcRoundtrips: 0, durationMs: 0 };
      port.calls += 1;
      port.ipcRoundtrips += 1;
      port.durationMs += durationMs;
      call.resourceVersion = version(result) ?? call.resourceVersion;
    }, operation);
  }
  return {
    timing, startTurn, publish, observe, finalize,
    request() { modelStart = now(); firstTokenAt = null; },
    delta() { if (modelStart !== undefined) firstTokenAt ??= now(); },
    assistant(hasTools: boolean) {
      if (modelStart !== undefined && turn) {
        turn.model.push({ ...span(modelStart), firstTokenAt, ttftMs: firstTokenAt === null ? null : firstTokenAt - modelStart });
        modelStart = undefined;
      }
      if (hasTools) batchIndex++;
    },
    prepare(toolCallId: string, toolName: string) {
      if (!turn) return;
      const call: LaneCallTiming = { runId, turnIndex: turn.turnIndex, batchIndex, toolCallId, toolName,
        resourceVersion: null, blocked: false, prepare: null, approval: null, execute: null, port: null, finalize: null, visible: null };
      active.set(toolCallId, { call, start: now() });
      turn.calls.push(call);
    },
    approval(id: string, args: unknown, precondition?: unknown) {
      const item = active.get(id);
      if (!item) return;
      item.approvalStart = now();
      item.call.prepare = span(item.start, item.approvalStart);
      item.call.resourceVersion ??= version(args) ?? version(precondition);
    },
    waiting(id: string) {
      const item = active.get(id);
      if (item) item.waiting = true;
    },
    decided(id: string) {
      const item = active.get(id);
      if (item) item.decidedAt = now();
    },
    approved(id: string) {
      const item = active.get(id);
      if (item?.approvalStart === undefined) return;
      item.call.approval = { ...span(item.approvalStart), decidedAt: item.decidedAt ?? null, waitedForUser: !!item.waiting };
    },
    async execute<T extends { details?: unknown }>(id: string, handler: () => Promise<T>): Promise<T> {
      const call = active.get(id)?.call;
      if (!call) return handler();
      const result = await observe(id, async () => {
        const start = now();
        try {
          return await handler();
        } finally {
          call.execute = span(start);
        }
      });
      call.resourceVersion = version(result.details) ?? call.resourceVersion;
      return result;
    },
    persisted(id: string) {
      const item = active.get(id);
      if (item?.finalStart !== undefined) item.call.finalize = span(item.finalStart);
      return publish(id);
    },
    ack(sequence: number) {
      const entry = pending.get(sequence);
      if (!entry) return;
      const { target, publishedAt } = entry;
      const ackedAt = now();
      target.visible = { publishedAt, ackedAt, durationMs: ackedAt - publishedAt };
      pending.delete(sequence);
      if (!pending.size) complete?.();
    },
    async finish() {
      for (const t of timing.turns) {
        t.batches = [...new Set(t.calls.map(c => c.batchIndex))].map(i => summarizeBatchTiming(i, t.calls.filter(c => c.batchIndex === i)));
      }
      // Do not hold the agent loop or leave a trace writer waiting on a closed window.
      if (pending.size) await new Promise<void>(resolve => {
        const deadline = setTimeout(resolve, 1500);
        complete = () => { clearTimeout(deadline); resolve(); };
      });
      pending.clear();
      return timing;
    },
  };
}

type Trace = {
  runId?: string; turnId?: string; unattributedFailureCount?: number; timing?: LaneTurnTiming | LaneRunTiming;
  tools?: readonly { toolCallId: string; failed?: boolean | null }[];
};
const valid = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const timestamp = (value: unknown): value is number => valid(value) && value > 0;
const index = (value: unknown) => valid(value) && Number.isSafeInteger(value);
const present = (value: unknown) => typeof value === 'string' && !!value.trim();

/** @internal 只给测试用 */
export function validateLaneTimingCompleteness(trace: Trace, opts: {
  requireDesktopPhases?: boolean; expectedRendererTools?: ReadonlySet<string>;
} = {}) {
  const errors: string[] = [];
  const check = (ok: unknown, field: string) => { if (!ok) errors.push(field); };
  function duration(start: unknown, end: unknown, ms: unknown, field: string) {
    check(timestamp(start) && timestamp(end) && valid(ms) && end >= start && Math.abs(end - start - ms) < 0.001
      && (ms !== 0 || start === end), field);
  }
  function interval(s: Span | null, field: string) {
    duration(s?.startedAt, s?.endedAt, s?.durationMs, field);
  }
  function visible(v: Visible | null, field: string) {
    if (opts.requireDesktopPhases || v !== null) duration(v?.publishedAt, v?.ackedAt, v?.durationMs, field);
  }
  check(trace?.unattributedFailureCount === 0, 'unattributedFailureCount');
  const timing = trace?.timing;
  if (!timing || typeof timing !== 'object') return { ok: false, errors: [...errors, 'timing'] };
  const turns = 'turns' in timing ? timing.turns : [timing];
  if (!Array.isArray(turns) || !turns.length) return { ok: false, errors: [...errors, 'turns'] };
  if ('turns' in timing) check(present(trace.runId) && timing.runId === trace.runId, 'runId');
  const seen = new Set<string>();
  for (const t of turns) {
    if (!t || typeof t !== 'object') { errors.push('turn'); continue; }
    check(present(t.runId) && t.runId === timing.runId, 'runId');
    check(index(t.turnIndex), 'turnIndex');
    check(present(t.turnId) && (!trace.turnId || trace.turnId === t.turnId), 'turnId');
    const q = t.queue;
    if (!opts.requireDesktopPhases && q?.submittedAt === null) check(timestamp(q.runStartedAt) && q.durationMs === null, 'queue');
    else duration(q?.submittedAt, q?.runStartedAt, q?.durationMs, 'queue');
    visible(t.visible, 'visible');
    if (!Array.isArray(t.model) || !t.model.length) errors.push('model');
    else for (const m of t.model) {
      interval(m, 'model');
      if (m?.firstTokenAt === null) check(m.ttftMs === null, 'model.ttftMs');
      else {
        duration(m?.startedAt, m?.firstTokenAt, m?.ttftMs, 'model.ttftMs');
        check(m?.firstTokenAt <= m?.endedAt, 'model.firstTokenAt');
      }
    }
    if (!Array.isArray(t.calls)) { errors.push('calls'); continue; }
    for (const c of t.calls) {
      if (!c || typeof c !== 'object') { errors.push('call'); continue; }
      const id = c.toolCallId;
      check(present(id) && !seen.has(id) && present(c.toolName), 'toolCallId/toolName');
      seen.add(id);
      check(c.runId === t.runId && c.turnIndex === t.turnIndex && index(c.batchIndex), id + '.correlation');
      check(c.resourceVersion === null || present(c.resourceVersion), id + '.resourceVersion');
      interval(c.prepare, id + '.prepare');
      const a = c.approval;
      if (!c.blocked || a !== null) {
        interval(a, id + '.approval');
        check(typeof a?.waitedForUser === 'boolean' && (a.decidedAt === null ||
          (timestamp(a.decidedAt) && a.decidedAt >= a.startedAt && a.decidedAt <= a.endedAt)), id + '.decision');
      }
      check(typeof c.blocked === 'boolean', id + '.blocked');
      if (!c.blocked) interval(c.execute, id + '.execute');
      else check(c.execute === null && trace.tools?.find(tool => tool.toolCallId === id)?.failed !== false, id + '.blocked');
      interval(c.finalize, id + '.finalize');
      if (c.prepare && c.finalize) {
        check((!a || c.prepare.endedAt <= a.startedAt)
          && (a ?? c.prepare).endedAt <= (c.execute ?? c.finalize).startedAt
          && (!c.execute || c.execute.endedAt <= c.finalize.startedAt)
          && (!c.visible || c.finalize.endedAt <= c.visible.publishedAt), id + '.order');
      }
      const p = c.port;
      if (p !== null || opts.expectedRendererTools?.has(c.toolName)) {
        check(p && index(p.calls) && p.calls > 0 && index(p.ipcRoundtrips) && p.ipcRoundtrips > 0 &&
          valid(p.durationMs) && p.durationMs > 0, id + '.port');
      }
      visible(c.visible, id + '.visible');
    }
    if (!Array.isArray(t.batches)) errors.push('batches');
    else {
      const indices = new Set(t.calls.map(c => c?.batchIndex));
      check(t.batches.length === indices.size, 'batch count');
      for (const batch of t.batches) {
        if (!batch || !indices.delete(batch.batchIndex)) { errors.push('batchIndex'); continue; }
        const calls = t.calls.filter(c => c?.batchIndex === batch.batchIndex);
        const summary = summarizeBatchTiming(batch.batchIndex, calls);
        for (const key of Object.keys(summary) as (keyof typeof summary)[]) {
          check(JSON.stringify(summary[key]) === JSON.stringify(batch[key]), 'batch.' + key);
        }
      }
    }
  }
  for (const tool of trace.tools ?? []) check(seen.has(tool.toolCallId), 'missing tool timing');
  return { ok: errors.length === 0, errors };
}
