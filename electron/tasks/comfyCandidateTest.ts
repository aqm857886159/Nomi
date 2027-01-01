import {
  activeComfyCandidateRevision,
  failComfyCandidateRevision,
  resolveComfyStagedCandidate,
} from "../catalog/comfyuiCandidateLifecycle";
import type { ProfileKind } from "../catalog/types";
import { CertificationMediaError } from "../providerAdapter/certificationMedia";
import type { TaskResult } from "../runtime";
import { logError } from "../logging/logger";
import { isLocalQueryBlockedRaw } from "./taskAdmission";

export type ComfyCandidateTestResult =
  | { ok: true; revisionId: string; active: { vendorKey: string; modelKey: string }; remoteTaskId?: string }
  | { ok: false; revisionId: string; reasonCode: string; params: Readonly<Record<string, string | number | boolean>> };

type CandidatePayload = {
  vendor: string;
  candidate: CandidateEnvelope;
  request: { kind: ProfileKind; prompt: string; extras?: Record<string, unknown> };
};

type CandidateEnvelope = { revisionId: string; modelKey: string; taskKind: ProfileKind };

type CandidateTestDependencies = {
  runTask: (payload: unknown, signal: AbortSignal) => Promise<TaskResult>;
  fetchTaskResult: (payload: unknown) => Promise<{ vendor: string; result: TaskResult }>;
  /** Called immediately after the production create response yields its
   * remote prompt/task id, before any poll. A canonical run owner persists
   * this id so a crash can reconcile without another create. */
  onSubmitted?: (remoteTaskId: string) => void | Promise<void>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
};

const inFlight = new Map<string, Promise<ComfyCandidateTestResult>>();

function text(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }

function candidateEnvelope(payload: unknown): CandidateEnvelope | null {
  const raw = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const nested = raw.candidate && typeof raw.candidate === "object" ? raw.candidate as Record<string, unknown> : raw;
  const revisionId = text(nested.revisionId);
  const modelKey = text(nested.modelKey);
  const taskKind = text(nested.taskKind) as ProfileKind;
  return revisionId && modelKey && taskKind ? { revisionId, modelKey, taskKind } : null;
}

function candidateIntent(payload: unknown): { payload: CandidatePayload; revisionId: string; modelKey: string; taskKind: ProfileKind } {
  const candidate = payload as CandidatePayload;
  const envelope = candidateEnvelope(payload);
  const revisionId = text(candidate?.request?.extras?.comfyCertificationRevisionId);
  const modelKey = text(candidate?.request?.extras?.modelKey) || text(candidate?.request?.extras?.modelAlias);
  if (!envelope || !text(candidate?.vendor) || !revisionId || !modelKey || candidate?.request?.extras?.certifyOutput !== true
    || revisionId !== envelope.revisionId || modelKey !== envelope.modelKey || candidate.request.kind !== envelope.taskKind) {
    throw new Error("Invalid ComfyUI candidate certification request");
  }
  return { payload: candidate, revisionId, modelKey, taskKind: candidate.request.kind };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  // Use a normal timer here so the existing clock-driven tests can advance it.
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

function safeFailure(revisionId: string, error: unknown, timedOut: boolean): ComfyCandidateTestResult {
  // reasonCode 是给用户看的粗码，原始错误以前在这里被彻底丢掉：真机上「/prompt 明明成功了
  // 却报 provider_failed」时，盘上、界面上、日志里全都没有线索。日志已脱敏（redactError）。
  logError("onboarding", "comfy-candidate-test-failed", error, { revisionId, timedOut });
  if (error instanceof CertificationMediaError) {
    return { ok: false, revisionId, reasonCode: error.reasonCode, params: error.params };
  }
  if (timedOut) return { ok: false, revisionId, reasonCode: "candidate_timeout", params: {} };
  if (error instanceof Error && error.name === "AbortError") return { ok: false, revisionId, reasonCode: "candidate_cancelled", params: {} };
  return { ok: false, revisionId, reasonCode: "provider_failed", params: {} };
}

async function executeCandidate(
  intent: ReturnType<typeof candidateIntent>,
  dependencies: CandidateTestDependencies,
  controller: AbortController,
): Promise<ComfyCandidateTestResult> {
  const alreadyActive = activeComfyCandidateRevision(intent.revisionId);
  if (alreadyActive) return { ok: true, revisionId: intent.revisionId, active: alreadyActive };
  try {
    resolveComfyStagedCandidate({ revisionId: intent.revisionId, modelKey: intent.modelKey, taskKind: intent.taskKind });
  } catch {
    return { ok: false, revisionId: intent.revisionId, reasonCode: "candidate_stale", params: {} };
  }
  let timedOut = false;
  let remoteTaskId: string | undefined;
  let explicitlyFailed = false;
  const submitting = new AbortController();
  const timeout = setTimeout(() => {
    timedOut = true;
    submitting.abort(Object.assign(new Error("candidate timeout"), { name: "AbortError" }));
  }, dependencies.timeoutMs ?? 300_000);
  const watching = dependencies.signal
    ? AbortSignal.any([controller.signal, dependencies.signal])
    : controller.signal;
  const submission = AbortSignal.any([watching, submitting.signal]);
  try {
    submission.throwIfAborted();
    let result = await awaitWithAbort(dependencies.runTask(intent.payload, submission).then(async (accepted) => {
      clearTimeout(timeout);
      remoteTaskId = accepted.status !== "failed" && typeof accepted.id === "string" && accepted.id.trim()
        ? accepted.id.trim() : undefined;
      // A stop may win the local wait while the server is accepting the request.
      // The receipt still belongs to this attempt and must be written.
      if (remoteTaskId) await dependencies.onSubmitted?.(remoteTaskId);
      return accepted;
    }), submission);
    while (result.status === "queued" || result.status === "running") {
      await (dependencies.sleep || wait)(dependencies.pollIntervalMs ?? 1_000, watching);
      result = (await awaitWithAbort(dependencies.fetchTaskResult({
        taskId: remoteTaskId || result.id,
        vendor: intent.payload.vendor,
        taskKind: intent.taskKind,
        modelKey: intent.modelKey,
        comfyCertificationRevisionId: intent.revisionId,
        certifyOutput: true,
        projectId: intent.payload.request.extras?.projectId,
      }), watching)).result;
    }
    explicitlyFailed = result.status === "failed" && !isLocalQueryBlockedRaw(result.raw);
    if (result.status !== "succeeded" || !result.assets.length) {
      // 「哪一半不成立」必须写下来：status 不对和「succeeded 但零产物」是两条完全不同的排查路，
      // 只抛一句 Provider candidate failed 等于让下一个人重新装一遍仪器。
      logError("onboarding", "comfy-candidate-no-output", undefined, {
        revisionId: intent.revisionId,
        status: result.status,
        assets: result.assets.length,
        ...(result.error ? { providerError: String(result.error) } : {}),
      });
      throw new Error("Provider candidate failed");
    }
    const active = activeComfyCandidateRevision(intent.revisionId);
    if (!active) throw new Error("Candidate completed without atomic promotion");
    return { ok: true, revisionId: intent.revisionId, active, ...(remoteTaskId ? { remoteTaskId } : {}) };
  } catch (error) {
    if (explicitlyFailed || (!remoteTaskId && !watching.aborted)) {
      failComfyCandidateRevision({
        revisionId: intent.revisionId,
        modelKey: intent.modelKey,
        taskKind: intent.taskKind,
        ...(error instanceof CertificationMediaError ? { reasonCode: error.reasonCode } : {}),
      });
    }
    return safeFailure(intent.revisionId, error, timedOut);
  } finally { clearTimeout(timeout); }
}

export function runComfyCandidateTest(payload: unknown, dependencies: CandidateTestDependencies): Promise<ComfyCandidateTestResult> {
  let intent: ReturnType<typeof candidateIntent>;
  try { intent = candidateIntent(payload); }
  catch {
    const reasonCode = "candidate_invalid_request";
    const envelope = candidateEnvelope(payload);
    if (envelope) failComfyCandidateRevision({ ...envelope, reasonCode });
    return Promise.resolve({ ok: false, revisionId: envelope?.revisionId || "", reasonCode, params: {} });
  }
  const existing = inFlight.get(intent.revisionId);
  if (existing) return existing;
  const controller = new AbortController();
  const execution = executeCandidate(intent, dependencies, controller).finally(() => {
    if (inFlight.get(intent.revisionId) === execution) inFlight.delete(intent.revisionId);
  });
  inFlight.set(intent.revisionId, execution);
  return execution;
}
