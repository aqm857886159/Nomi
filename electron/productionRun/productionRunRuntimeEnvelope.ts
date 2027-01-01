import type { CanvasTaskResult } from "../capabilityCore/canvasTransportProvider";
import type { PaidSubmissionReceipt } from "./paidSubmissionReceipt";
import fs from "node:fs";
import path from "node:path";
import { fsyncDirectoryIfDurable } from "../durability";
import { createHmac } from "node:crypto";

import { writeJsonFileAtomic, writeJsonFileAtomicOnce } from "../jsonFile";
import { registerQuitDrain } from "../quitTeardown";
import { isSharingViolation, retryOnSharingViolationAsync, untilReleasedDelayMs } from "../sharingRetry";
import { classifyUpstreamTaskStatus } from "../shared/taskStatus";
import { createProductionRunLock, ProductionRunLockBusyError, type ProductionRunLockLease } from "./productionRunLock";

const RUNTIME_ENVELOPE_SCHEMA_VERSION = 1 as const;
type RuntimeEnvelopeState = "sealed" | "provider_accepted" | "submitted_unknown" | "materialized";

export type ProductionRunRuntimeEnvelope = {
  schemaVersion: typeof RUNTIME_ENVELOPE_SCHEMA_VERSION;
  runId: string;
  jobId: string;
  runtimeTaskId: string;
  contractHash: string;
  providerIdempotencyKey: string;
  requestFingerprint: string;
  request: unknown;
  state: RuntimeEnvelopeState;
  providerTaskId?: string;
  rawReceipt?: unknown;
  acceptance?: PaidSubmissionReceipt;
  acceptanceMac?: string;
  /** Localized canvas output, committed before the job becomes ready. */
  settledResult?: CanvasTaskResult;
  lastPoll?: {
    status: string;
    /** Durable observation order; legacy observations are revision zero. */
    revision?: number;
    raw?: unknown;
    observedAt: string;
  };
  updatedAt: string;
};

export type RuntimeEnvelopePollOutcome =
  | { kind: "superseded"; envelope: ProductionRunRuntimeEnvelope; providerStatus: string; raw?: unknown }
  | { kind: "transient-pending"; envelope: ProductionRunRuntimeEnvelope; providerStatus: string; raw?: unknown }
  | { kind: "settled"; envelope: ProductionRunRuntimeEnvelope; providerStatus: string; raw?: unknown };

export type RuntimeEnvelopeSealInput = Omit<ProductionRunRuntimeEnvelope, "schemaVersion" | "state" | "updatedAt" | "providerTaskId" | "rawReceipt" | "settledResult">;

export class RuntimeEnvelopeConflictError extends Error {
  readonly code = "runtime_envelope_conflict" as const;

  constructor(message: string) {
    super(message);
    this.name = "RuntimeEnvelopeConflictError";
  }
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RuntimeEnvelopeConflictError("Runtime request contains a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  }
  throw new RuntimeEnvelopeConflictError("Runtime request is not JSON serializable");
}

function sameSemanticInput(left: RuntimeEnvelopeSealInput, right: ProductionRunRuntimeEnvelope): boolean {
  return left.runId === right.runId
    && left.jobId === right.jobId
    && left.runtimeTaskId === right.runtimeTaskId
    && left.contractHash === right.contractHash
    && left.providerIdempotencyKey === right.providerIdempotencyKey
    && left.requestFingerprint === right.requestFingerprint
    && canonicalJson(left.request) === canonicalJson(right.request);
}

/**
 * 等生命周期锁的总期限。残留的有效租约要等到它过期（上限是租期 30 秒），坏记录要等它超过一个租期才能回收，再留一段给正常交接；
 * 到了就把「忙」抛给上层，由上层过一会儿再来。这里不能无限等：等不到就没人能收这一笔的结果。
 */
const LIFECYCLE_WAIT_MS = 45_000;

/** 手里有单号、还没写进信封的那几笔（写完即删）。 */
const unsavedAcceptances = new Set<Promise<unknown>>();
let releaseQuitDrains: (() => void) | undefined;

/** 关软件时还有单号没落盘：退出流程在它自己的期限内等这几笔（正常退出一项、系统关机一项，同 workspace 存盘的登记法）。 */
function holdQuitUntilSaved<T>(saving: Promise<T>): Promise<T> {
  unsavedAcceptances.add(saving);
  if (!releaseQuitDrains) {
    const drain = async () => { await Promise.allSettled([...unsavedAcceptances]); };
    const releases = [
      registerQuitDrain("paid-receipt-write", drain),
      registerQuitDrain("paid-receipt-write-session-end", drain, { critical: true, timeoutMs: 400 }),
    ];
    releaseQuitDrains = () => releases.forEach((release) => release());
  }
  const done = () => {
    unsavedAcceptances.delete(saving);
    if (unsavedAcceptances.size) return;
    releaseQuitDrains?.();
    releaseQuitDrains = undefined;
  };
  void saving.then(done, done);
  return saving;
}

export function createProductionRunRuntimeEnvelope(deps: { filePath: string; now?: () => string; lifecycleWaitMs?: number; receiptKey?: string | NodeJS.TypedArray }) {
  const now = deps.now ?? (() => new Date().toISOString());

  // Project files can be imported. Bind executable recovery instructions to the original authorized Run.
  function receiptMac(envelope: ProductionRunRuntimeEnvelope): string | undefined {
    if (!deps.receiptKey || !envelope.acceptance) return undefined;
    const key = typeof deps.receiptKey === "string" ? deps.receiptKey : Buffer.from(deps.receiptKey.buffer, deps.receiptKey.byteOffset, deps.receiptKey.byteLength);
    return createHmac("sha256", key).update(JSON.stringify([envelope.runId, envelope.jobId, envelope.contractHash, envelope.acceptance])).digest("base64url");
  }

  function read(): ProductionRunRuntimeEnvelope | null {
    if (!fs.existsSync(deps.filePath)) return null;
    try {
      const value = JSON.parse(fs.readFileSync(deps.filePath, "utf8")) as ProductionRunRuntimeEnvelope;
      if (value.schemaVersion !== RUNTIME_ENVELOPE_SCHEMA_VERSION || !value.runId || !value.jobId || !value.contractHash || !value.state) throw new Error("invalid runtime envelope");
      if (deps.receiptKey && value.acceptance && value.acceptanceMac !== receiptMac(value)) throw new Error("Invalid acceptance signature");
      return value;
    } catch (error) {
      // 被占着读不开不是「坏了」：照原样抛，写单号的那一路才知道该等。
      if (isSharingViolation(error)) throw error;
      throw new RuntimeEnvelopeConflictError(`Runtime envelope is corrupt: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function seal(input: RuntimeEnvelopeSealInput): ProductionRunRuntimeEnvelope {
    const current = read();
    if (current) {
      if (!sameSemanticInput(input, current)) throw new RuntimeEnvelopeConflictError("A different contract is already sealed for this Run/Job");
      return current;
    }
    const envelope: ProductionRunRuntimeEnvelope = {
      ...structuredClone(input),
      schemaVersion: RUNTIME_ENVELOPE_SCHEMA_VERSION,
      state: "sealed",
      updatedAt: now(),
    };
    writeJsonFileAtomic(deps.filePath, envelope);
    return envelope;
  }

  type Acceptance = { providerTaskId: string; rawReceipt?: unknown; acceptance?: PaidSubmissionReceipt };

  /**
   * 供应商回过话、单号在手里以后的唯一落盘口。文件被占着就一直等（定时器退避），单号留在内存里，绝不因此放手。
   * 第一次尝试在返回之前同步做完，没人占时和以前一样当场落盘。`onSaved` 紧跟着写成的那一下跑（记账那一步），
   * 它撞上占用也一起重来。每次尝试整段重读再写，不会拿旧快照盖掉别人写的东西。
   */
  function markProviderAccepted(input: Acceptance, onSaved?: () => void): Promise<ProductionRunRuntimeEnvelope> {
    return holdQuitUntilSaved(retryOnSharingViolationAsync(() => {
      const saved = writeAcceptance(input);
      onSaved?.();
      return saved;
    }, { delayMs: untilReleasedDelayMs }));
  }

  function writeAcceptance(input: Acceptance): ProductionRunRuntimeEnvelope {
    const current = read();
    if (!current) throw new RuntimeEnvelopeConflictError("Cannot accept a provider task before sealing the runtime envelope");
    const providerTaskId = input.providerTaskId.trim();
    if (!providerTaskId) throw new RuntimeEnvelopeConflictError("Provider task id is required before polling");
    if (current.providerTaskId && current.providerTaskId !== providerTaskId) throw new RuntimeEnvelopeConflictError("Conflicting provider acceptance");
    if (current.state === "materialized") return current;
    const next: ProductionRunRuntimeEnvelope = {
      ...current,
      state: "provider_accepted",
      providerTaskId,
      ...(input.acceptance && !current.acceptance ? { acceptance: input.acceptance } : {}),
      ...(input.rawReceipt === undefined ? {} : { rawReceipt: structuredClone(input.rawReceipt) }),
      updatedAt: now(),
    };
    if (input.acceptance && !current.acceptance) next.acceptanceMac = receiptMac(next);
    writeJsonFileAtomicOnce(deps.filePath, next);
    if (input.acceptance && !current.acceptance) fsyncDirectoryIfDurable(path.dirname(deps.filePath));
    return next;
  }

  function markSubmittedUnknown(): ProductionRunRuntimeEnvelope {
    const current = read();
    if (!current) throw new RuntimeEnvelopeConflictError("Cannot mark an unsealed runtime envelope unknown");
    if (current.providerTaskId) return current;
    const next = { ...current, state: "submitted_unknown" as const, updatedAt: now() };
    writeJsonFileAtomic(deps.filePath, next);
    return next;
  }

  const lifecycle = createProductionRunLock({ filePath: `${deps.filePath}.lifecycle-lock`, durability: "ephemeral" });
  const observationRevision = (value: ProductionRunRuntimeEnvelope) => value.lastPoll?.revision ?? 0;
  function superseded(current: ProductionRunRuntimeEnvelope, observed: ProductionRunRuntimeEnvelope): boolean {
    return current.state === "materialized" || observationRevision(current) !== observationRevision(observed);
  }
  function accepted(current: ProductionRunRuntimeEnvelope | null): ProductionRunRuntimeEnvelope {
    if (!current?.providerTaskId || !["provider_accepted", "materialized"].includes(current.state)) {
      throw new RuntimeEnvelopeConflictError("Provider acceptance is required before recording a poll");
    }
    return current;
  }
  // The existing filesystem lease is shared by independently-created Electron/stdio stores.
  // Same-pending observations return before entering here: no lock writes or heartbeat at idle.
  async function withLifecycle<T>(work: (assertOwned: () => void) => T | Promise<T>): Promise<T> {
    let lease: ProductionRunLockLease;
    const deadline = performance.now() + (deps.lifecycleWaitMs ?? LIFECYCLE_WAIT_MS);
    for (;;) {
      try { lease = lifecycle.acquire(); break; }
      catch (error) {
        if (!(error instanceof ProductionRunLockBusyError) || performance.now() >= deadline) throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
      }
    }
    return lifecycle.withLock(() => work(() => lifecycle.assertOwned(lease)), lease);
  }

  async function markPolled(input: { observed: ProductionRunRuntimeEnvelope; transient?: boolean } & ({ status: string; raw?: unknown } | { error: unknown }), onChanged?: (next: ProductionRunRuntimeEnvelope) => void): Promise<RuntimeEnvelopePollOutcome> {
    function fastPath(current: ProductionRunRuntimeEnvelope): RuntimeEnvelopePollOutcome | null {
      if (superseded(current, input.observed)) return {
        kind: "superseded",
        envelope: current,
        providerStatus: current.lastPoll?.status ?? "succeeded",
        ...(current.lastPoll?.raw === undefined ? {} : { raw: current.lastPoll.raw }),
      };
      if ("error" in input) throw input.error;
      const status = input.status.trim();
      if (!status) throw new RuntimeEnvelopeConflictError("Provider poll status is required");
      const cls = classifyUpstreamTaskStatus(status);
      if ((cls === "queued" || cls === "running") && (input.transient || current.lastPoll?.status === status)) return {
        kind: "transient-pending",
        envelope: current,
        providerStatus: status,
        ...(input.raw === undefined ? {} : { raw: input.raw }),
      };
      return null;
    }

    const immediate = fastPath(accepted(read()));
    if (immediate) return immediate;
    return withLifecycle((assertOwned) => {
      const latest = accepted(read());
      const rechecked = fastPath(latest);
      if (rechecked) return rechecked;
      if ("error" in input) throw input.error;
      const observedAt = now();
      const next = {
        ...latest,
        lastPoll: {
          status: input.status.trim(),
          revision: observationRevision(latest) + 1,
          ...(input.raw === undefined ? {} : { raw: structuredClone(input.raw) }),
          observedAt,
        },
        updatedAt: observedAt,
      };
      assertOwned();
      onChanged?.(next);
      writeJsonFileAtomic(deps.filePath, next);
      return {
        kind: "settled",
        envelope: next,
        providerStatus: next.lastPoll.status,
        ...(next.lastPoll.raw === undefined ? {} : { raw: next.lastPoll.raw }),
      };
    });
  }

  async function withMaterialization<T>(observed: ProductionRunRuntimeEnvelope, work: (current: ProductionRunRuntimeEnvelope, complete: (settledResult?: CanvasTaskResult) => void, assertOwned: () => void) => Promise<T>): Promise<{ kind: "refresh" } | { kind: "result"; value: T }> {
    const latest = accepted(read());
    // Finished work is immutable: even the ephemeral ownership file is unnecessary.
    if (latest.state === "materialized") return { kind: "result", value: await work(latest, () => undefined, () => { throw new RuntimeEnvelopeConflictError("Materialized execution is immutable"); }) };
    if (superseded(latest, observed)) return { kind: "refresh" };
    return withLifecycle(async (assertOwned) => {
      const current = accepted(read());
      // Shared revalidation after the external extraction, before asset I/O or error handling.
      if (current.state !== "materialized" && superseded(current, observed)) return { kind: "refresh" };
      const complete = (settledResult?: CanvasTaskResult) => {
        assertOwned();
        const latest = accepted(read());
        if (latest.state === "materialized") return;
        if (classifyUpstreamTaskStatus(latest.lastPoll?.status ?? "") !== "succeeded") throw new RuntimeEnvelopeConflictError("Successful provider observation is required before materialization");
        writeJsonFileAtomic(deps.filePath, { ...latest, state: "materialized", ...(settledResult && { settledResult }), updatedAt: now() });
        if (settledResult) fsyncDirectoryIfDurable(path.dirname(deps.filePath));
      };
      return { kind: "result", value: await work(current, complete, assertOwned) };
    });
  }

  return { read, seal, markProviderAccepted, markPolled, markSubmittedUnknown, withMaterialization };
}

export type ProductionRunRuntimeEnvelopeStore = ReturnType<typeof createProductionRunRuntimeEnvelope>;
