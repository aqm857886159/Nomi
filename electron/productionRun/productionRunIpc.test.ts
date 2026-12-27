import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { productionGenerationJobId } from "./productionGenerationAuthorization";
import { createProductionRunRepository } from "./productionRunRepository";
import { createProductionRunService } from "./productionRunService";
import { registerProductionRunService, resetRegisteredProductionRunService } from "./productionRunServiceRegistry";

const handlers = new Map<string, (...args: unknown[]) => unknown>();

// 已加固通道（assertTrustedSender）只认「当前登记的主窗口主帧」，
// 所以测试要先立一个假主窗口，再用 trustedEvent 当事件传进 handler。
const harness = vi.hoisted(() => {
  const MAIN_FRAME_ROUTING_ID = 7;
  const APP_ENTRY_URL = "file:///app/index.html";
  const byContents = new Map<object, object>();
  class FakeBrowserWindow {
    readonly webContents: { mainFrame: { routingId: number }; isDestroyed(): boolean; getURL(): string };
    constructor() {
      this.webContents = {
        mainFrame: { routingId: MAIN_FRAME_ROUTING_ID },
        isDestroyed: () => false,
        getURL: () => APP_ENTRY_URL,
      };
      byContents.set(this.webContents, this);
    }
    isDestroyed(): boolean {
      return false;
    }
    static fromWebContents(contents: object): object | null {
      return byContents.get(contents) ?? null;
    }
  }
  return { FakeBrowserWindow, MAIN_FRAME_ROUTING_ID, APP_ENTRY_URL };
});

vi.mock("electron", () => ({
  BrowserWindow: harness.FakeBrowserWindow,
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler),
  },
}));

import { registerProductionRunIpc } from "./productionRunIpc";
import { setMainWindow } from "../appWindowRegistry";

/** 立一个假主窗口并返回它发来的合法事件（未登记主窗口时守卫一律拒绝）。 */
function trustedEvent(): { sender: unknown; senderFrame: unknown } {
  const win = new harness.FakeBrowserWindow();
  setMainWindow(win as never);
  return {
    sender: win.webContents,
    senderFrame: { routingId: harness.MAIN_FRAME_ROUTING_ID, url: harness.APP_ENTRY_URL },
  };
}

function fakeRun(projectId = "project-1") {
  return {
    runId: "run-1",
    projectId,
    revision: 2,
    status: "running",
    snapshotCursor: 3,
    gates: [{
      gateId: "gate-contract", scope: "budget_envelope", status: "waiting",
      title: "Approve production contract", summary: "Review the shot and its budget",
      planHash: "plan-1", jobIds: ["job-1"],
      createdAt: "2026-08-08T07:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z",
    }],
  };
}

function repository() {
  return {
    list: vi.fn(() => [fakeRun()]),
    read: vi.fn((_projectId: string, _runId: string) => fakeRun()),
    create: vi.fn(() => fakeRun()),
    execute: vi.fn((_projectId: string, _runId: string, _command: unknown) => ({ run: fakeRun(), events: [] })),
    readEvents: vi.fn(() => []),
  };
}

describe("production run IPC", () => {
  beforeEach(() => handlers.clear());

  it("presents only the addressed storyboard scope without granting spend authority", async () => {
    const repo = repository();
    repo.read.mockReturnValue({ ...fakeRun(), origin: { host: "nomi", sourceDocument: { documentId: "doc-1", revision: 3 } } } as ReturnType<typeof fakeRun>);
    registerProductionRunIpc(repo as never);
    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "present-storyboard", expectedRevision: 2, type: "generation.present",
        payload: { sourceDocumentId: "doc-1", sourceDocumentRevision: 3, shotIds: ["shot-2"], approved: true }, humanGesture: true },
    });
    expect(repo.execute).toHaveBeenCalledWith("project-1", "run-1", expect.objectContaining({
      type: "generation.present", expectedRevision: 2,
      payload: { sourceDocumentId: "doc-1", sourceDocumentRevision: 3, shotIds: ["shot-2"] },
    }));
    expect(repo.execute.mock.calls[0][2]).not.toHaveProperty("humanGesture");
  });

  it.each([
    { shotIds: [] }, { shotIds: ["shot-2", "shot-2"] }, { shotIds: undefined },
    { sourceDocumentId: "another-document" }, { sourceDocumentRevision: 2 },
  ])("rejects invalid or stale storyboard presentation before a write: %j", async (patch) => {
    const repo = repository();
    repo.read.mockReturnValue({ ...fakeRun(), origin: { host: "nomi", sourceDocument: { documentId: "doc-1", revision: 3 } } } as ReturnType<typeof fakeRun>);
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "present-storyboard", expectedRevision: 2, type: "generation.present",
        payload: { sourceDocumentId: "doc-1", sourceDocumentRevision: 3, shotIds: ["shot-2"], ...patch } },
    })).rejects.toThrow();
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("does not redirect an external client's confirmation into the resident panel", async () => {
    const repo = repository();
    repo.read.mockReturnValue({ ...fakeRun(), origin: { host: "semantic-mcp", sourceDocument: { documentId: "doc-1", revision: 3 } } } as ReturnType<typeof fakeRun>);
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "present-storyboard", expectedRevision: 2, type: "generation.present",
        payload: { sourceDocumentId: "doc-1", sourceDocumentRevision: 3, shotIds: ["shot-2"] } },
    })).rejects.toThrow();
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("rejects the retired alternate placement command without writing", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "place-canvas", expectedRevision: 2, type: "generation.place_canvas", payload: {}, humanGesture: true },
    })).rejects.toThrow();
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("registers the narrow list/read/create/command/events bridge and list subscription", () => {
    registerProductionRunIpc(repository() as never);
    expect([...handlers.keys()]).toEqual([
      "nomi:production-runs:list",
      "nomi:production-runs:read",
      "nomi:production-runs:create-draft",
      "nomi:production-runs:command",
      "nomi:production-runs:materialize-storyboard",
      "nomi:production-runs:events",
      "nomi:production-runs:subscribe",
    ]);
  });

  it.each(["repository", "service", "runtime"])("forwards committed summaries once per trusted project and detaches (%s)", async mode => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-run-ipc-"));
    const repo = createProductionRunRepository({ projectDirResolver: id => path.join(root, id) });
    const service = createProductionRunService({
      repository: repo, projectRootResolver: id => path.join(root, id),
      previewSecret: "test", policyResolver: () => ({}), onEvents: vi.fn(),
    });
    registerProductionRunService(service);
    const dispose = registerProductionRunIpc(mode === "repository" ? repo : mode === "service" ? service : undefined);
    try {
      const subscribe = handlers.get("nomi:production-runs:subscribe")!;
      const event = trustedEvent();
      const emitter = new EventEmitter();
      const send = vi.fn();
      Object.assign(event.sender as object, {
        send, mainFrame: event.senderFrame, once: emitter.once.bind(emitter), removeListener: emitter.removeListener.bind(emitter),
      });
      const payload = { projectId: "project-1", enabled: true };
      await expect(subscribe({ ...event, senderFrame: null }, payload)).rejects.toThrow();
      await expect(subscribe(event, { ...payload, projectId: "../bad" })).rejects.toThrow("Invalid project id");
      await subscribe(event, payload);
      await subscribe(event, payload);
      expect(emitter.listenerCount("destroyed")).toBe(1);
      const draft = (projectId: string, runId: string) => service.createDraft({
        projectId, runId, playbook: { name: "brand.promo", version: "1" }, origin: { host: "nomi" }, brief: { goal: "demo" },
      });
      draft("project-2", "other");
      draft("project-1", "one");
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith("nomi:production-runs:changed", { type: "upsert", summary: repo.list("project-1")[0] });
      await subscribe(event, { ...payload, enabled: false });
      expect(emitter.listenerCount("destroyed")).toBe(0);
      draft("project-1", "two");
      await subscribe(event, payload);
      emitter.emit("destroyed");
      draft("project-1", "three");
      expect(send).toHaveBeenCalledTimes(1);
      await subscribe(event, payload);
      dispose();
      expect(emitter.listenerCount("destroyed")).toBe(0);
    } finally {
      dispose();
      resetRegisteredProductionRunService();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("normalizes create-draft input without accepting live authority", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);

    await handlers.get("nomi:production-runs:create-draft")?.(trustedEvent(), {
      projectId: "project-1",
      playbook: { name: "brand.promo", version: "1.0.0" },
      origin: { host: "codex" },
      approval: { approved: true },
      maxSpend: 999,
    });

    expect(repo.create).toHaveBeenCalledWith({
      projectId: "project-1",
      playbook: { name: "brand.promo", version: "1.0.0" },
      origin: { host: "codex" },
    });
  });

  it("rejects malformed IDs and unknown renderer commands", async () => {
    registerProductionRunIpc(repository() as never);
    await expect(handlers.get("nomi:production-runs:read")?.(trustedEvent(), { projectId: "../escape", runId: "run-1" }))
      .rejects.toThrow("Invalid project id");
    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: {
        commandId: "cmd-1",
        expectedRevision: 2,
        type: "budget.entry",
        payload: {},
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    })).rejects.toThrow("Production command is not available to the renderer");
  });

  // 2026-08-18 走查逮到：run.control 在白名单里，payload 构造器却没有它的分支，于是掉进
  // 末尾那句 artifact.adopt 的兜底 return —— 用户在 Nomi 里点「取消制作」只会看到
  // 「Invalid artifact id」。暂停/继续/取消从渲染端就没通过。根因是「默认分支替别人猜形状」，
  // 所以既补 run.control，也把兜底改成响亮报错。
  it("carries a renderer pause/resume/cancel through instead of mistaking it for an artifact command", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    const command = {
      commandId: "cmd-cancel",
      expectedRevision: 2,
      type: "run.control",
      payload: { action: "cancel" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    };

    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), { projectId: "project-1", runId: "run-1", command });

    expect(repo.execute).toHaveBeenCalledWith("project-1", "run-1", expect.objectContaining({
      type: "run.control",
      payload: { action: "cancel" },
    }));
    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: { ...command, commandId: "cmd-bogus", payload: { action: "explode" } },
    })).rejects.toThrow("Invalid production control action");
  });

  it("rejects a project/run mismatch before executing a command", async () => {
    const repo = repository();
    repo.read.mockReturnValue(fakeRun("project-other"));
    registerProductionRunIpc(repo as never);

    await expect(handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: {
        commandId: "cmd-1",
        expectedRevision: 2,
        type: "run.status",
        payload: { status: "pausing" },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    })).rejects.toThrow("Production run project mismatch");
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("passes a validated revision and monotonic cursor to the repository", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    const command = {
      commandId: "cmd-1",
      expectedRevision: 2,
      type: "run.status",
      payload: { status: "pausing" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    };

    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), { projectId: "project-1", runId: "run-1", command });
    await handlers.get("nomi:production-runs:events")?.(trustedEvent(), { projectId: "project-1", runId: "run-1", afterCursor: 3 });

    expect(repo.execute).toHaveBeenCalledWith("project-1", "run-1", command);
    expect(repo.readEvents).toHaveBeenCalledWith("project-1", "run-1", 3);
  });

  it.each([
    "", "   ", null, 123, "gate\u0000id", "gate\u001fid", "gate\u007fid", "\tgate-contract", "gate-contract\n", "g".repeat(513),
  ])("rejects malformed gate IDs before looking up the Run (%#)", async gateId => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "cmd-gate", expectedRevision: 2, type: "gate.decide", payload: { gateId, status: "approved" } },
    })).rejects.toThrow("Invalid gate id");
    expect(repo.read).not.toHaveBeenCalled();
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it.each(["invalid", "2026-12-19T00:00:00.000Z"])("enforces the expiry of a gate without a digest (%s)", async expiresAt => {
    const repo = repository();
    const run = fakeRun();
    run.gates[0].expiresAt = expiresAt;
    repo.read.mockReturnValue(run);
    registerProductionRunIpc(repo as never, { now: () => "2026-12-19T00:00:00.000Z" });
    await expect(handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: run.projectId, runId: run.runId,
      command: {
        commandId: "cmd-gate", expectedRevision: run.revision, type: "gate.decide",
        payload: { gateId: "gate-contract", status: "approved" }, issuedAt: "2026-12-18T12:00:00.000Z",
      },
    })).rejects.toThrow("Production gate has expired");
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("看形象的门过了一天照样能点头，花钱的门不行（上一条）", async () => {
    const repo = repository();
    const run = fakeRun();
    Object.assign(run.gates[0], { scope: "anchor_checkpoint", expiresAt: "2026-12-18T00:00:00.000Z" });
    repo.read.mockReturnValue(run);
    registerProductionRunIpc(repo as never, { now: () => "2026-12-19T00:00:00.000Z" });
    await handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: run.projectId, runId: run.runId,
      command: { commandId: "cmd-look", expectedRevision: run.revision, type: "gate.decide", payload: { gateId: "gate-contract", status: "approved" } },
    });
    expect(repo.execute.mock.calls[0][2]).toMatchObject({ payload: { gateId: "gate-contract", status: "approved" } });
  });

  // 作业号是 Run 自己记下的，里面拼着外部助手起的镜头号：超过 160、带中文都是真会出现的号。
  it.each([
    ["job.retry_retrieval", {}],
    ["job.reconcile", { outcome: "found" }],
    ["job.reconcile", { outcome: "not_found" }],
  ] as const)("%s 收得下 Run 记下的长作业号和中文镜头号 %o", async (type, extra) => {
    const jobId = productionGenerationJobId(`canvas-${"r".repeat(120)}`, "a".repeat(64), 2, "第三镜 便利店门口 雨夜推门 特写");
    expect(jobId.length).toBeGreaterThan(160);
    const repo = repository();
    registerProductionRunIpc(repo as never);
    await handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: "project-1", runId: "run-1", command: { commandId: "cmd-job", expectedRevision: 2, type, payload: { jobId, ...extra } },
    });
    expect(repo.execute.mock.calls[0][2]).toMatchObject({ type, payload: { jobId, ...extra } });
  });

  it.each(["", "  ", null, 7, "job\u0000id", "job-1\n", "j".repeat(513)])("空的、带控制字符的、长得不像话的作业号照旧拒 (%#)", async jobId => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: "project-1", runId: "run-1", command: { commandId: "cmd-job", expectedRevision: 2, type: "job.retry_retrieval", payload: { jobId } },
    })).rejects.toThrow("Invalid job id");
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("matches a trimmed 512-character gate ID against the waiting gate", async () => {
    const repo = repository();
    const run = fakeRun();
    const gateId = "gate:".padEnd(512, "x");
    run.gates[0].gateId = gateId;
    repo.read.mockReturnValue(run);
    registerProductionRunIpc(repo as never);
    await handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: "project-1", runId: "run-1",
      command: { commandId: "cmd-gate", expectedRevision: 2, type: "gate.decide", payload: { gateId: " " + gateId + " ", status: "rejected" } },
    });
    expect(repo.execute.mock.calls[0][2]).toMatchObject({ payload: { gateId, status: "rejected" } });
  });

  it.each(["project", "run", "command"])("keeps colons out of %s IDs", async field => {
    const repo = repository();
    registerProductionRunIpc(repo as never);
    await expect(handlers.get("nomi:production-runs:command")!(trustedEvent(), {
      projectId: field === "project" ? "project:1" : "project-1",
      runId: field === "run" ? "run:1" : "run-1",
      command: { commandId: field === "command" ? "cmd:1" : "cmd-1", expectedRevision: 2, type: "run.status", payload: { status: "pausing" } },
    })).rejects.toThrow("Invalid " + field + " id");
    expect(repo.execute).not.toHaveBeenCalled();
  });

  it("reduces a gate decision to its decision fields before crossing into the repository", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);

    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: {
        commandId: "cmd-gate",
        expectedRevision: 2,
        type: "gate.decide",
        payload: {
          gateId: "gate-contract",
          status: "approved",
          receiptId: "forged", authorizationDigest: "forged", projectRevision: 999,
          approval: { maxSpend: 999999, allowedProviders: ["attacker"] },
        },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    });

    expect(repo.execute).toHaveBeenCalledWith("project-1", "run-1", {
      commandId: "cmd-gate",
      expectedRevision: 2,
      type: "gate.decide",
      payload: { gateId: "gate-contract", status: "approved" },
      issuedAt: "2026-08-08T08:00:00.000Z",
      // 真人手势章：这条命令已过 assertTrustedSender（Nomi 自己的窗口），付费门凭它放行。
      humanGesture: true,
    });
  });

  // 手势章必须是**这一层自己盖的**，不是从渲染层 payload 抄的——抄的话渲染进程被攻破就等于
  // 拿到了付费门的万能钥匙。给一个显式 humanGesture: false 也照样盖成 true，证明它不看输入。
  it("stamps the trusted human gesture itself instead of copying it from the renderer payload", async () => {
    const repo = repository();
    registerProductionRunIpc(repo as never);

    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: {
        commandId: "cmd-gate-forged",
        expectedRevision: 2,
        type: "gate.decide",
        humanGesture: false,
        payload: { gateId: "gate-contract", status: "approved", humanGesture: true },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    });

    expect(repo.execute).toHaveBeenCalledWith("project-1", "run-1", expect.objectContaining({
      humanGesture: true,
      payload: { gateId: "gate-contract", status: "approved" },
    }));
  });

  it("lists the summary projection in service mode, never full Runs", async () => {
    const summary = { runId: "run-1", projectId: "project-1", status: "draft", generationPlan: { state: "draft", cardHidden: true } };
    const service = {
      repository: { list: vi.fn(() => [summary]) },
      readFull: vi.fn(() => fakeRun()),
      command: vi.fn(),
    };
    registerProductionRunIpc(service as never);

    await expect(handlers.get("nomi:production-runs:list")?.(trustedEvent(), { projectId: "project-1" })).resolves.toEqual([summary]);
    expect(service.repository.list).toHaveBeenCalledWith("project-1");
    expect(service.readFull).not.toHaveBeenCalled();
    expect(service.command).not.toHaveBeenCalled();
  });

  it("preserves only validated storyboard bindings when crossing into the service", async () => {
    const service = {
      repository: { list: vi.fn(() => []) },
      readFull: vi.fn(() => fakeRun()),
      createDraft: vi.fn(() => fakeRun()),
      command: vi.fn(async () => ({ run: fakeRun(), events: [] })),
      readEvents: vi.fn(async () => ({ events: [], nextCursor: 3 })),
    };
    registerProductionRunIpc(service as never);

    await handlers.get("nomi:production-runs:command")?.(trustedEvent(), {
      projectId: "project-1",
      runId: "run-1",
      command: {
        commandId: "cmd-attach",
        expectedRevision: 2,
        type: "plan.attach",
        payload: {
          artifactId: "artifact-storyboard-v1",
          bindings: [{ nodeId: "shot-1", provider: "kie", model: "bytedance/seedance-2", stageId: "generate", secret: "drop-me" }],
          jobs: [{ provider: "attacker" }],
          gate: { status: "approved" },
        },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    });

    expect(service.command).toHaveBeenCalledWith("project-1", "run-1", {
      commandId: "cmd-attach",
      expectedRevision: 2,
      type: "plan.attach",
      payload: {
        artifactId: "artifact-storyboard-v1",
        bindings: [{ nodeId: "shot-1", provider: "kie", model: "bytedance/seedance-2", stageId: "generate" }],
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
  });
});
