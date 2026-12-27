import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decideProblem } from "../shared/observability/errorTaxonomy";
import { readGenerationFailureEvidence } from "../shared/generationFailureDetect";
import { canvasOpenRuns as readCoreRuns } from "../capabilityCore/canvasShotRunApi";
import { LocalTaskJobs, withTaskOwner } from "./localTaskJobs";

type Sender = EventEmitter & { id: number };
type Handler = (event: { sender: Sender }, payload?: unknown) => unknown;
type QuitEvent = { preventDefault: () => void };
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(), quitHandler: undefined as undefined | ((event: QuitEvent) => void),
  guard: vi.fn(), quit: vi.fn(), cancel: vi.fn(), cancelOwner: vi.fn(), cancelAll: vi.fn(),
  traceCompleted: vi.fn(), runCandidate: vi.fn(), cancelCandidate: vi.fn(), failCandidateEnvelope: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, fn: Handler) => mocks.handlers.set(name, fn) },
  app: { on: (name: string, fn: (event: QuitEvent) => void) => { if (name === "will-quit") mocks.quitHandler = fn; }, quit: mocks.quit },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: mocks.guard }));
vi.mock("../submissionLedger", () => ({ runTaskWithIdempotency: (_payload: unknown, run: () => unknown) => run() }));
vi.mock("../catalog/antigravityImageOperation", () => ({ antigravityImageJobs: {
  cancel: mocks.cancel, cancelOwner: mocks.cancelOwner, cancelAll: mocks.cancelAll,
} }));
vi.mock("../events/vendorCallTrace", () => ({ traceVendorCompleted: mocks.traceCompleted }));
vi.mock("./comfyCandidateTest", () => ({
  runComfyCandidateTest: mocks.runCandidate,
  cancelComfyCandidateTest: mocks.cancelCandidate,
  failComfyCandidateEnvelope: mocks.failCandidateEnvelope,
}));
import { VendorRequestError } from "../shared/vendorFailure";
import { registerTaskIpcHandlers } from "./taskIpcHandlers";
import { LOCAL_ONLY_ADMISSION } from "../productionRun/runApprovedAdmission";
import { installQuitTeardown, resetQuitTeardownForTests } from "../quitTeardown";

/** The real quit owner driven by a stand-in Electron app. */
function installOwner() {
  const listeners = new Map<string, (event: QuitEvent) => void>();
  const app = { on: (name: string, listener: (...args: never[]) => void) => { listeners.set(name, listener as (event: QuitEvent) => void); }, whenReady: () => Promise.resolve(), quit: vi.fn(), exit: vi.fn() };
  installQuitTeardown(app, { disposeBackgroundLifecycle: vi.fn(), stopDesktopCapabilityCore: vi.fn(), abortAllActiveExports: vi.fn(() => 0), disposeDesktopLaneIpc: vi.fn(async () => undefined) });
  return { app, willQuit: () => { const event = { preventDefault: vi.fn() }; listeners.get("will-quit")?.(event); return event; } };
}
type Runtime = Awaited<ReturnType<Parameters<typeof registerTaskIpcHandlers>[0]>>;
const sender = (id: number): Sender => Object.assign(new EventEmitter(), { id });
const call = (action: string, owner: Sender, payload?: unknown) => mocks.handlers.get(`nomi:tasks:${action}`)!({ sender: owner }, payload);


/** 画布单镜 Run 那一半（能力核）：这里只测本地任务的生命周期，窗口关掉时它被告知一声即可。 */
const noCanvasCore = async () => ({ releaseCanvasShotSender: vi.fn() }) as never;
describe("task IPC local operation lifecycle", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.handlers.clear(); resetQuitTeardownForTests(); mocks.cancelAll.mockResolvedValue(undefined); });
  it("registers tasks without exposing spend authority", () => {
    registerTaskIpcHandlers(async () => ({}) as Runtime, noCanvasCore);
    expect(mocks.handlers.has("nomi:tasks:run")).toBe(true);
    expect(mocks.handlers.has("nomi:tasks:grant-spend")).toBe(false);
  });
  it("binds submissions and result queries to the actual sender, not a payload owner", async () => {
    const jobs = new LocalTaskJobs<string>();
    const runtime = {
      runTask: () => jobs.start("project", async () => "pixels"),
      fetchTaskResult: (id: string) => jobs.query(id, "project", async () => ["nomi-local://result"]),
    };
    registerTaskIpcHandlers(async () => runtime as unknown as Runtime, noCanvasCore);
    const owner = sender(31);
    const id = await call("run", owner, { owner: 99 }) as string;
    await jobs.settled(id);
    await expect(withTaskOwner(99, () => jobs.query(id, "project", vi.fn()))).rejects.toThrow("OWNER_MISMATCH");
    await expect(call("result", sender(32), id)).rejects.toThrow("OWNER_MISMATCH");
    await expect(call("result", owner, id)).resolves.toMatchObject({ status: "succeeded" });
  });
  it("validates the canvas-submit scope stamp and forwards it only alongside the snapshot", async () => {
    const submitCanvasShot = vi.fn();
    registerTaskIpcHandlers(async () => ({}) as Runtime, async () => ({ submitCanvasShot }) as never);
    const owner = sender(31);
    const extras = { projectId: "project-a", nodeId: "node-1" };
    const payload = { ...extras, runRecordId: "run-1", vendor: "acme", request: { kind: "text_to_image", prompt: "boat", extras } };
    const scopeStamp = { epoch: "renderer", seq: 4 };
    await call("canvas-submit", owner, { ...payload, scopeSnapshot: "snapshot", scopeStamp });
    expect(submitCanvasShot).toHaveBeenLastCalledWith(expect.objectContaining({ scopeSnapshot: "snapshot", scopeStamp }));
    await call("canvas-submit", owner, payload);
    expect(submitCanvasShot.mock.lastCall?.[0]).not.toHaveProperty("scopeStamp");
    expect(() => call("canvas-submit", owner, { ...payload, scopeStamp })).toThrow("invalid");
    for (const invalid of [{ epoch: "", seq: 1 }, { epoch: "r", seq: -1 }, { epoch: "r", seq: "1" }]) {
      expect(() => call("canvas-submit", owner, { ...payload, scopeSnapshot: "snapshot", scopeStamp: invalid })).toThrow("invalid");
    }
    expect(submitCanvasShot).toHaveBeenCalledTimes(2);
  });
  it("takes only the declared outputs for an approved shot, and records a refused send against that shot", async () => {
    const submitCanvasShot = vi.fn();
    registerTaskIpcHandlers(async () => ({}) as Runtime, async () => ({ submitCanvasShot }) as never);
    const owner = sender(31);
    const shot = { projectId: "project-a", nodeId: "node-1", runRecordId: "run-1" };
    const fill = { request: 0, values: {} };
    await call("canvas-submit", owner, { ...shot, fill });
    expect(submitCanvasShot).toHaveBeenLastCalledWith(expect.objectContaining({ ...shot, fill }));
    const request = { kind: "text_to_image", prompt: "boat", extras: { projectId: shot.projectId, nodeId: shot.nodeId } };
    expect(() => call("canvas-submit", owner, { ...shot, fill, vendor: "acme", request })).toThrow("invalid");
    expect(submitCanvasShot).toHaveBeenCalledTimes(1);
    submitCanvasShot.mockRejectedValueOnce(new VendorRequestError("refused", { vendorKey: "acme", method: "POST", url: "https://provider.invalid", upstreamMsg: "", category: "auth", httpStatus: 401, retryable: false }));
    await expect(call("canvas-submit", owner, { ...shot, fill })).rejects.toThrow();
    expect(mocks.traceCompleted).toHaveBeenCalledExactlyOnceWith("project-a", expect.objectContaining({ nodeId: "node-1", status: "failed" }));
  });
  it("forwards a boolean transient flag from canvas-poll to the shot owner", async () => {
    const pollCanvasShot = vi.fn();
    registerTaskIpcHandlers(async () => ({}) as Runtime, async () => ({ pollCanvasShot }) as never);
    const owner = sender(31);
    const identity = { projectId: "project-a", runRecordId: "run-1" };
    await call("canvas-poll", owner, { ...identity, transient: true });
    expect(pollCanvasShot).toHaveBeenLastCalledWith({ ...identity, senderId: 31, transient: true });
    await call("canvas-poll", owner, { ...identity, transient: "true" });
    expect(pollCanvasShot).toHaveBeenLastCalledWith({ ...identity, senderId: 31 });
  });
  it("registers one window-destruction cleanup callback across repeated submissions", async () => {
    registerTaskIpcHandlers(async () => ({ runTask: vi.fn() }) as unknown as Runtime, noCanvasCore);
    const owner = sender(31);
    await call("run", owner); await call("run", owner);
    expect(owner.listenerCount("destroyed")).toBe(1);
    owner.emit("destroyed");
    expect(mocks.cancelOwner).toHaveBeenCalledExactlyOnceWith(31);
  });
  it("does not start late work if its window closes during runtime loading", async () => {
    const jobs = new LocalTaskJobs<string>(); const work = vi.fn(async () => "pixels");
    mocks.cancelOwner.mockImplementation((id: number) => jobs.cancelOwner(id));
    let loaded!: (runtime: Runtime) => void;
    registerTaskIpcHandlers(() => new Promise((resolve) => { loaded = resolve; }), noCanvasCore);
    const owner = sender(31);
    const pending = call("run", owner);
    owner.emit("destroyed");
    loaded({ runTask: () => jobs.start("project", work) } as unknown as Runtime);
    await expect(pending).rejects.toThrow("LOCAL_TASK_OWNER_CLOSED");
    expect(work).not.toHaveBeenCalled();
  });
  it("validates cancel IDs and passes only the actual sender identity", async () => {
    registerTaskIpcHandlers(async () => ({}) as Runtime, noCanvasCore);
    const owner = sender(31); const id = "local-11111111-1111-4111-8111-111111111111";
    expect(() => call("cancel", owner, { taskId: id, owner: 99 })).toThrow("LOCAL_TASK_INVALID_ID");
    expect(() => call("cancel", owner, `local-${"-".repeat(36)}`)).toThrow("LOCAL_TASK_INVALID_ID");
    expect(mocks.cancel).not.toHaveBeenCalled();
    await call("cancel", owner, id);
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(id, 31);
    expect(mocks.guard).toHaveBeenCalledTimes(3);
  });
  it("routes exact Comfy candidate test and cancel through trusted dedicated IPC", async () => {
    const runtime = { runTask: vi.fn(), fetchTaskResult: vi.fn() };
    mocks.runCandidate.mockResolvedValue({ ok: true, revisionId: "revision-1", active: { vendorKey: "candidate", modelKey: "model" } });
    mocks.cancelCandidate.mockReturnValue({ ok: true });
    registerTaskIpcHandlers(async () => runtime as unknown as Runtime, noCanvasCore);
    const owner = sender(31); const payload = {
      candidate: { revisionId: "revision-1", modelKey: "model", taskKind: "text_to_video" },
      request: { extras: { comfyCertificationRevisionId: "revision-1" } },
    };
    await expect(call("comfy-candidate-test", owner, payload)).resolves.toMatchObject({ ok: true });
    expect(call("comfy-candidate-cancel", owner, payload.candidate)).toEqual({ ok: true });
    expect(mocks.runCandidate).toHaveBeenCalledWith(payload, { runTask: expect.any(Function), fetchTaskResult: runtime.fetchTaskResult });
    await mocks.runCandidate.mock.calls[0][1].runTask(payload, new AbortController().signal);
    expect(runtime.runTask).toHaveBeenCalledWith(payload, LOCAL_ONLY_ADMISSION);
    expect(mocks.cancelCandidate).toHaveBeenCalledWith(payload.candidate);
  });
  it("returns structured failure and exact cleanup when runtime loading throws before the executor guard", async () => {
    const failure = { ok: false, revisionId: "revision-1", reasonCode: "provider_failed", params: {} };
    mocks.failCandidateEnvelope.mockReturnValue(failure);
    registerTaskIpcHandlers(async () => { throw new Error("runtime load failed"); }, noCanvasCore);
    const owner = sender(31); const payload = {
      candidate: { revisionId: "revision-1", modelKey: "model", taskKind: "text_to_video" },
      request: {},
    };
    await expect(call("comfy-candidate-test", owner, payload)).resolves.toEqual(failure);
    // 真因必须随失败信封一起交出去。这里曾是一个空 catch（`} catch {`），把上游 4xx、余额不足、
    // 乃至我们自己的出站策略拒绝**全部**压成裸码 `provider_failed`，界面照着渲染那个未翻译的码，
    // 用户看不到任何可据以行动的事实。断言绑住第三个参数，空 catch 回来就翻红。
    expect(mocks.failCandidateEnvelope).toHaveBeenCalledWith(
      payload,
      "provider_failed",
      expect.objectContaining({ message: "runtime load failed" }),
    );
  });
  it("cancels and cleans the exact in-flight candidate when its renderer is destroyed", async () => {
    let loaded!: (runtime: Runtime) => void;
    const failure = { ok: false, revisionId: "revision-1", reasonCode: "candidate_cancelled", params: {} };
    mocks.failCandidateEnvelope.mockReturnValue(failure);
    registerTaskIpcHandlers(() => new Promise((resolve) => { loaded = resolve; }), noCanvasCore);
    const owner = sender(31); const payload = {
      candidate: { revisionId: "revision-1", modelKey: "model", taskKind: "text_to_video" },
      request: {},
    };
    const pending = call("comfy-candidate-test", owner, payload);
    owner.emit("destroyed");
    loaded({ runTask: vi.fn(), fetchTaskResult: vi.fn() } as unknown as Runtime);
    await expect(pending).resolves.toMatchObject({ ok: false, revisionId: "revision-1" });
    expect(mocks.cancelCandidate).toHaveBeenCalledWith(payload.candidate);
    expect(mocks.failCandidateEnvelope).toHaveBeenCalledWith(payload, "candidate_cancelled");
    expect(mocks.runCandidate).not.toHaveBeenCalled();
  });
  it("registers task cancellation without subscribing to Electron quit events", () => {
    registerTaskIpcHandlers(async () => ({}) as Runtime, noCanvasCore);
    expect(mocks.quitHandler).toBeUndefined();
  });
  it("owner quit cancels image jobs once across repeated will-quit and quits only after cleanup settles", async () => {
    let finish!: () => void;
    const cleanup = new Promise<void>((resolve) => { finish = resolve; });
    mocks.cancelAll.mockReturnValue(cleanup);
    registerTaskIpcHandlers(async () => ({}) as Runtime, noCanvasCore);
    const { app, willQuit } = installOwner();
    const first = willQuit(); const second = willQuit();
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(second.preventDefault).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(mocks.cancelAll).toHaveBeenCalledOnce());
    for (let i = 0; i < 24; i += 1) await Promise.resolve();
    expect(app.exit).not.toHaveBeenCalled();
    finish();
    // The owner ends the process itself once cleanup settled (app.quit() inside will-quit is ignored by Electron).
    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
    expect(mocks.cancelAll).toHaveBeenCalledOnce();
    expect(app.exit).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
    const completed = willQuit();
    expect(completed.preventDefault).not.toHaveBeenCalled();
  });
});

// 批量卡（发动机收敛第一刀第 3 步）：卡上点了确认，卡上列出的每一镜在主进程各开一份出价；排队里去掉 / 整批 × 收回。
// 同一节点「一次只许一笔在途」从这条 IPC 搬到了画布付费口自己的准入里（appIntegrationCanvasShot.test.ts）。
describe("canvas batch consent and withdrawal", () => {
  beforeEach(() => { vi.resetAllMocks(); mocks.handlers.clear(); mocks.cancelAll.mockResolvedValue(undefined); });

  function core() {
    const consentCanvasShots = vi.fn(() => ({ runIds: ["canvas-r1"] }));
    const withdrawCanvasShots = vi.fn();
    registerTaskIpcHandlers(async () => ({}) as unknown as Runtime, async () => ({ consentCanvasShots, withdrawCanvasShots, releaseCanvasShotSender: vi.fn() }) as never);
    return { consentCanvasShots, withdrawCanvasShots };
  }

  it("consent passes the validated shots and the real sender, never a payload-claimed owner", async () => {
    const { consentCanvasShots } = core();
    const approved = { requests: [{ kind: "text_to_image", prompt: "雨夜", extras: { modelKey: "m", projectId: "project-a", nodeId: "node-1" } }], awaits: [] };
    const shot = { nodeId: "node-1", runRecordId: "r1", vendor: "acme", approved, senderId: 999 };
    await expect(call("canvas-consent", sender(51), { projectId: "project-a", shots: [shot], senderId: 999 })).resolves.toEqual({ runIds: ["canvas-r1"] });
    expect(consentCanvasShots).toHaveBeenCalledWith({ projectId: "project-a", senderId: 51, shots: [{ nodeId: "node-1", runRecordId: "r1", vendor: "acme", approved }] });
    expect(mocks.guard).toHaveBeenCalled();
  });

  it("consent refuses an empty card or a shot without its identity: nothing is opened", async () => {
    const { consentCanvasShots } = core();
    await expect(call("canvas-consent", sender(52), { projectId: "project-a", shots: [] })).rejects.toThrow(/consent is invalid/);
    await expect(call("canvas-consent", sender(52), { projectId: "project-a", shots: [{ nodeId: "node-1", vendor: "acme", approved: { requests: [{ kind: "text_to_image", prompt: "雨夜" }], awaits: [] } }] })).rejects.toThrow(/consent is invalid/);
    expect(consentCanvasShots).not.toHaveBeenCalled();
  });

  it("withdraw keeps the user's reason (去掉 / ×) and treats anything else as a stop", async () => {
    const { withdrawCanvasShots } = core();
    await call("canvas-withdraw", sender(53), { projectId: "project-a", runRecordIds: ["r1"], by: "removed" });
    await call("canvas-withdraw", sender(53), { projectId: "project-a", runRecordIds: ["r2"], by: "user_closed" });
    await call("canvas-withdraw", sender(53), { projectId: "project-a", runRecordIds: ["r3"], by: "whatever" });
    expect(withdrawCanvasShots.mock.calls.map(([input]) => input)).toEqual([
      { projectId: "project-a", runRecordIds: ["r1"], by: "removed" },
      { projectId: "project-a", runRecordIds: ["r2"], by: "user_closed" },
      { projectId: "project-a", runRecordIds: ["r3"], by: "stopped" },
    ]);
  });
});


it('open canvas Run lookup validates payload and trusted sender before reading occupancy', async () => {
  vi.resetAllMocks(); mocks.handlers.clear()
  const canvasOpenRuns = vi.fn(() => [{ runId: 'original', jobId: 'job' }])
  registerTaskIpcHandlers(async () => ({}) as unknown as Runtime, async () => ({ canvasOpenRuns }) as never)
  await expect(call('canvas-open-runs', sender(54), { projectId: 'p', nodeId: 'n' })).resolves.toEqual([{ runId: 'original', jobId: 'job' }])
  expect(canvasOpenRuns).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n' })
  await expect(call('canvas-open-runs', sender(54), { projectId: 'p' })).resolves.toEqual([{ runId: 'original', jobId: 'job' }])
  expect(canvasOpenRuns).toHaveBeenLastCalledWith({ projectId: 'p' })
  await expect(call('canvas-open-runs', sender(54), {})).rejects.toThrow('invalid')
  mocks.guard.mockImplementation(() => { throw new Error('untrusted') })
  await expect(call('canvas-open-runs', sender(54), { projectId: 'p', nodeId: 'n' })).rejects.toThrow('untrusted')
  expect(canvasOpenRuns).toHaveBeenCalledTimes(2)
})

it('keeps the unavailable core fact across a message-only canvas-open-runs rejection', async () => {
  vi.resetAllMocks()
  mocks.handlers.clear()
  registerTaskIpcHandlers(async () => ({}) as Runtime, async () => ({ canvasOpenRuns: readCoreRuns }) as never)
  await expect(call('canvas-open-runs', sender(54), { projectId: 'p' })).rejects.toSatisfy((error: Error) => {
    const message = `Error invoking remote method 'nomi:tasks:canvas-open-runs': Error: ${error.message}`
    return decideProblem(readGenerationFailureEvidence({ message, locale: 'en' })).capabilityCoreUnavailable === true
  })
})
