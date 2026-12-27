/**
 * 「确定没离开本机」的尝试：释放镜头认领、可以直接重试；说不清的一律仍进对账（L-claim，2026-10-06）。
 *
 * 现象（V-1042 第 22 张截图）：参考卡第一次生成被出网闸拦下，请求根本没出本机；用户换了模型点「重试」，
 * 被认领拒成 needs_reconcile，卡面只写「生成失败」。根因：提交出口只从**最后那个错误的 cause 链**里找
 * 「没写出去」的证据，在本机就被拦下的失败（凭据绑定、请求头、密钥、网络设置……）错误里没有任何连接证据，
 * 一律落成「结果未知」。修法：由网络出口（appFetch）给每次付费派发记账，判据只在
 * `outboundDispatchEvidence.observeSubmissionHandoffs`。
 *
 * 矩阵：失败种类 × 入口，逐格断言 ①认领释放还是对账 ②能不能立即重试 ③供应商一共收到几笔（防双扣）④失败面说什么。
 * 真实边界：真 Run 仓库 / 真认领判定 / 真提交出口 / 真意向日志；出站走真 vendorHttp（引擎 A）或真目录执行器 send（引擎 B）
 * → appFetch 的记账（单测里 appFetch 换成全局 fetch，但记账是同一个函数）→ 真 undici → 本机回环供应商。零花费。
 *
 * 变异（必须红）：
 *   · 把「确定没发出 → 释放」改回旧行为（observeSubmissionHandoffs 只认 cause 链）→ 「本机被拦」各格红；
 *   · 把「发出后网络断」误判成「没发出」（例如账本不看已交出的请求）→ 「发出后断 / 5xx / 先发一笔再被拦」各格红；
 *   · 账本不看子进程（V-1047 B1 那一版：画布那台声明全走 appFetch，CLI 子进程账上 0 笔）→ CLI 「超时 / 被杀 / 非零退出」各格红。
 */
import fs from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Session } from "electron";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { setupCanvasShots, CANVAS_TEST_PROJECT } from "../capabilityCore/canvasShotTestUtils";
import type { CanvasTaskResult, CanvasTransport } from "../capabilityCore/canvasTransportProvider";
import { createCatalogGenerationProvider } from "../capabilityCore/apimartGenerationProvider";
import type { GenerationProvider, GenerationProviderRequestInputV1 } from "../capabilityCore/generationRuntimeAdapter";
import { PROJECT_ID, now, resetSpendFixture, shotsDraft, spendWorld } from "../capabilityCore/agentPanelSpendConfirmTestUtils";
import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { createProductionGenerationSubmission } from "./productionGenerationSubmission";
import { sealAndApproveProductionGeneration } from "./productionGenerationAuthorizationTestUtils";
import { createProductionRunRepository } from "./productionRunRepository";
import { createProductionShotDispatchGuard } from "./productionShotDispatchGuard";
import { landedAdmission } from "./landFirstTestUtils";
import type { CatalogState, Model, Vendor } from "../catalog/types";
import { WHOLE_SCRIPT_APPROVED } from "../catalog/customCallAdmission";
import { CustomCallScriptError, runCustomCallScript } from "../catalog/customCallRunner";
import { requestJson } from "../vendor/vendorHttp";
import { runDreaminaCli } from "../catalog/dreaminaCli";
import { deriveCredentialBinding } from "../catalog/credentialBinding";
import { applySystemProxy } from "../systemProxy";
import { runTaskIpcGuard } from "../tasks/taskIpcGuard";
import { canvasRunIdFor } from "./canvasShotRunIndex";
import { decideShotClaim } from "../shared/decideShotClaim";
import { jobMayHaveReachedProvider, latestJobForShot } from "../shared/productionShotJobs";
import type { ProductionRun } from "./productionRunTypes";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";

// ── 本机回环供应商 ─────────────────────────────────────────────────────────────────────────────

type Behaviour = "accept" | "reset-after-read" | "server-error" | "reject-400";

const sockets = new Set<net.Socket>();
const servers: http.Server[] = [];

async function loopbackVendor(first: Behaviour) {
  const received: string[] = [];
  let behaviour = first;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.method !== "POST") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ code: 200, data: [{ task_id: "t", status: "succeeded" }] }));
        return;
      }
      received.push(Buffer.concat(chunks).toString("utf8"));
      const now = behaviour;
      behaviour = "accept";
      if (now === "reset-after-read") { request.socket.destroy(); return; }
      if (now === "server-error") { response.writeHead(500, { "content-type": "application/json" }); response.end(JSON.stringify({ error: { message: "upstream exploded" } })); return; }
      if (now === "reject-400") { response.writeHead(400, { "content-type": "application/json" }); response.end(JSON.stringify({ error: { message: "prompt rejected" } })); return; }
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify({ code: 200, data: [{ task_id: `task-${received.length}`, status: "succeeded" }] }));
    });
  });
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, received };
}

// ── 失败种类 ───────────────────────────────────────────────────────────────────────────────────

type Kind = {
  id: string;
  label: string;
  /** 第一次尝试的回环行为（网络类）；本机类第一次根本到不了回环。 */
  server: Behaviour;
  /** 第一次尝试在本机怎么失败（只用于本机类）；第二次尝试一律正常。 */
  local?: "credential-origin" | "illegal-header" | "credential-missing" | "fetch-layer-blocked" | "write-then-refused" | "script-before-send" | "script-before-send-stall" | "script-after-send" | "script-after-send-missing-ref" | "script-after-send-stall"
    | "cli-timeout" | "cli-killed" | "cli-nonzero" | "cli-not-installed";
  expect: "released" | "reconcile" | "rejected";
  /** 失败面的分类（classifyGenerationError 的 kind）。 */
  face: string;
};

const KINDS: Kind[] = [
  { id: "credential-origin", label: "密钥要去的地址不是保存时确认的那个（凭据绑定拦）", server: "accept", local: "credential-origin", expect: "released", face: "outbound-blocked-credential-origin" },
  { id: "illegal-header", label: "本机准入拒（请求头不合法）", server: "accept", local: "illegal-header", expect: "released", face: "request-header-invalid" },
  { id: "credential-missing", label: "凭据缺失", server: "accept", local: "credential-missing", expect: "released", face: "submission-not-sent" },
  { id: "fetch-layer-blocked", label: "出网闸在连上之前拒（走查闸 / 防火墙）", server: "accept", local: "fetch-layer-blocked", expect: "released", face: "network" },
  { id: "reset-after-read", label: "发出后网络断", server: "reset-after-read", expect: "reconcile", face: "submission-unknown" },
  { id: "server-error", label: "供应商 5xx", server: "server-error", expect: "reconcile", face: "submission-unknown" },
  { id: "reject-400", label: "供应商明确拒绝（400）", server: "reject-400", expect: "rejected", face: "" },
  { id: "write-then-refused", label: "先发出一笔、再在本机被拦（自定义脚本多步）", server: "accept", local: "write-then-refused", expect: "reconcile", face: "submission-unknown" },
  { id: "script-before-send", label: "自定义脚本还没发请求就抛错", server: "accept", local: "script-before-send", expect: "released", face: "custom-script-failed" },
  { id: "script-before-send-stall", label: "自定义脚本发出第一笔之前被中断", server: "accept", local: "script-before-send-stall", expect: "released", face: "custom-script-stalled-local" },
  { id: "script-after-send", label: "自定义脚本发出一笔之后抛错", server: "accept", local: "script-after-send", expect: "reconcile", face: "submission-unknown" },
  // 脚本抛的话和本机缺参考图那句一字不差：单子已经出门，仍按「结果未知」，不许按字面认成「添加参考图」。
  { id: "script-after-send-missing-ref", label: "自定义脚本发出一笔之后抛出缺参考图那句话", server: "accept", local: "script-after-send-missing-ref", expect: "reconcile", face: "submission-unknown" },
  { id: "script-after-send-stall", label: "自定义脚本发出一笔之后死循环被中断", server: "accept", local: "script-after-send-stall", expect: "reconcile", face: "submission-unknown" },
  // 即梦 / Antigravity 这类 CLI 执行器：子进程自己出网，不经 appFetch（V-1047 B1）。跑起来了就算可能已交出去。
  { id: "cli-timeout", label: "CLI 子进程跑起来后超时被杀", server: "accept", local: "cli-timeout", expect: "reconcile", face: "submission-unknown" },
  { id: "cli-killed", label: "CLI 子进程被杀", server: "accept", local: "cli-killed", expect: "reconcile", face: "submission-unknown" },
  { id: "cli-nonzero", label: "CLI 子进程非零退出", server: "accept", local: "cli-nonzero", expect: "reconcile", face: "submission-unknown" },
  { id: "cli-not-installed", label: "CLI 没装（进程根本没起来）", server: "accept", local: "cli-not-installed", expect: "released", face: "submission-not-sent" },
];

/** 一共交出去了几笔：HTTP 回环收到的 + CLI 子进程真跑起来的次数。防双扣只看这一个数。 */
const cliRuns = { count: 0 };
const CLI_SCRIPTS: Record<string, string> = {
  "cli-timeout": "setTimeout(() => {}, 20000)",
  "cli-killed": "process.kill(process.pid, 'SIGKILL')",
  "cli-nonzero": "process.stderr.write('submit failed'); process.exit(3)",
};

/** 「那一刻 fetch 层被闸拦下」：形状同真实 undici 拒连（也同走查闸 scripts/walkthrough-network-guard.cjs）。 */
function fetchLayerBlocked(): never {
  const cause = Object.assign(new Error("connect ECONNREFUSED api.vendor.test (blocked)"), { code: "ECONNREFUSED", syscall: "connect" });
  throw Object.assign(new TypeError("fetch failed (blocked by walkthrough network guard)"), { cause });
}

const realFetch = globalThis.fetch;
/** 第一次尝试（用户第一次点）期间这一格的本机失败一直在；用户重试之前处理好了（网络修好 / 密钥补上 / 地址改对）。 */
const phase = { failing: false, local: undefined as Kind["local"] };
const fetchLayerArmed = () => phase.failing && phase.local === "fetch-layer-blocked";

beforeAll(async () => {
  await applySystemProxy({ setProxy: async () => undefined } as unknown as Session, { mode: "off", customUrl: "" });
  // 单测里 appFetch = 全局 fetch（经同一本派发账，见 tests/setup/networkTransport.ts）。这一层就是走查闸装的那一层。
  vi.stubGlobal("fetch", (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (fetchLayerArmed()) fetchLayerBlocked();
    return realFetch(input, init);
  }) as typeof fetch);
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  cliRuns.count = 0;
  phase.failing = false;
  phase.local = undefined;
});
afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetSpendFixture();
});

// ── 引擎 A：画布那台的传输（vendorHttp.requestJson → appFetch）─────────────────────────────────

function engineATransport(origin: string): CanvasTransport {
  // 连接的密钥在保存那一刻绑在回环供应商的 origin 上（凭据绑定，catalog/credentialBinding.ts）：带密钥去别处一律在本机拦下，不出网。
  const binding = deriveCredentialBinding({ baseUrlHint: origin, authType: "bearer" }, "2026-10-06T00:00:00.000Z");
  const vendor = (baseUrlHint: string) => ({ key: "acme", authType: "bearer", baseUrlHint, credentialBinding: binding } as unknown as Vendor);
  const transport = {
    networkTransport: "app-fetch" as const,
    execute: async (payload: { request: { kind: string; prompt: string } }): Promise<CanvasTaskResult> => {
      const local = phase.failing ? phase.local : undefined;
      let base = origin;
      let apiKey = "test-key";
      if (local === "credential-origin") base = "https://api.elsewhere-vendor.test";
      if (local === "illegal-header") apiKey = "密钥里混进了中文";
      // 引擎 A 的密钥在 runTask 的模型解析里取（findExecutableModel）；这里是那一步的最小替身——判据不看错误长什么样，
      // 只看这次派发有没有请求交给网络，所以替身的错误文案无关紧要。
      if (local === "credential-missing") throw new Error("acme connection is disabled, missing, or locked");
      if (local?.startsWith("cli-")) {
        // 引擎 A 的 process 分支（processOperation → runDreaminaCli → spawn）：真的起一个子进程扮 CLI，提交类子命令不自动重跑。
        const installed = local !== "cli-not-installed";
        if (installed) cliRuns.count += 1;
        const bin = installed ? process.execPath : path.join(os.tmpdir(), "nomi-no-such-dreamina-cli.exe");
        const ran = await runDreaminaCli(["-e", CLI_SCRIPTS[local] ?? "0"], { bin, timeoutMs: 1500, retries: 0 });
        throw new Error(`dreamina CLI exited ${ran.code}: ${ran.stderr.slice(0, 200)}`);
      }
      if (local === "write-then-refused") {
        // 自定义调用脚本：第一步真发出去了（供应商收下），第二步带着密钥去了另一个 origin，被凭据绑定在本机拦下（不出网）。
        await requestJson(vendor(origin), apiKey, "POST", `${origin}/v1/images/generations`, { Authorization: `Bearer ${apiKey}` }, {}, { prompt: payload.request.prompt, step: 1 });
        base = "https://api.elsewhere-vendor.test";
      }
      if (local?.startsWith("script-")) {
        // 真脚本执行器：抛错的是脚本自己。runtime 拆掉外壳、抛 causeError（customCallDispatch），这里照做。
        if (local?.startsWith("script-after-send")) await requestJson(vendor(origin), apiKey, "POST", `${origin}/v1/images/generations`, { Authorization: `Bearer ${apiKey}` }, {}, { prompt: payload.request.prompt, step: 1 });
        // 死循环那一格拨快时钟，不真等满连续计算上限。
        let now = Date.now();
        const clock = local.endsWith("-stall") ? vi.spyOn(Date, "now").mockImplementation(() => (now += 100)) : undefined;
        await runCustomCallScript({ vendor: vendor(origin), model: { vendorKey: "acme", modelKey: "m" } as unknown as Model, apiKey, admission: WHOLE_SCRIPT_APPROVED, script: clock ? "while (true) {}" : local === "script-after-send-missing-ref" ? "throw new Error('图生图缺少参考图：这次请求里没有任何图片可以发给模型。请连接一张图片节点（或在参考槽添加图片）后再生成，或切回「文生图」。')" : "throw new TypeError('x is undefined')", prompt: payload.request.prompt, params: {}, taskKind: "text_to_image" })
          .catch((error: unknown) => { throw error instanceof CustomCallScriptError ? error.causeError ?? error : error; })
          .finally(() => clock?.mockRestore());
      }
      const body = await requestJson(vendor(base), apiKey, "POST", `${base}/v1/images/generations`, { Authorization: `Bearer ${apiKey}` }, {}, { prompt: payload.request.prompt }) as { data: Array<{ task_id: string }> };
      const id = body.data[0].task_id;
      return { id, kind: payload.request.kind, status: "queued", assets: [], raw: body };
    },
    fetchResult: async (input: Record<string, unknown>) => ({ result: { id: String(input.taskId), kind: "text_to_image", status: "running" as const, assets: [], raw: {} } }),
  };
  return transport;
}

/** 渲染层会拿到的那句话：真 IPC 守卫把错误编成结构化标记，再交给真分类器。 */
async function surfaceOf(work: Promise<unknown>): Promise<{ kind: string; reason: string; primary: string; secondary: string | null; message: string }> {
  try {
    await runTaskIpcGuard({}, async () => work);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const report = classifyGenerationError(message);
    return { kind: report.kind, reason: report.reason, primary: report.primary, secondary: report.secondary, message };
  }
  throw new Error("expected the attempt to fail");
}

function canvasRunOf(repository: ReturnType<typeof setupCanvasShots>["repository"], runRecordId: string) {
  return repository.read(CANVAS_TEST_PROJECT, canvasRunIdFor(runRecordId));
}

function reservationOf(repository: ReturnType<typeof setupCanvasShots>["repository"], run: ProductionRun | null | undefined) {
  if (!run) return undefined;
  const ledger = repository.readBudgetLedger(run.projectId, run.runId);
  return Object.values(ledger.reservations)[0]?.status;
}

// ── 入口 1 / 2：画布节点 与 分镜参考卡（同一个付费口 nomi:tasks:canvas-submit）─────────────────────

const ENTRIES = [
  {
    id: "canvas-node",
    label: "单镜画布节点",
    extras: (_model: string) => ({}),
  },
  {
    id: "storyboard-reference-card",
    label: "分镜参考卡（跨镜头一致，换模型后重试）",
    // V-1042 那张卡的节点身份：anchorId / referenceSheet / storyboardDesignId；重试前换了模型。
    extras: (model: string) => ({ anchorId: "hero", referenceSheet: true, storyboardDesignId: "audit-sb", creationDocumentId: "doc-1", modelKey: model }),
  },
] as const;

describe.each(ENTRIES)("入口：$label", (entry) => {
  it.each(KINDS)("$label", async (kind) => {
    const vendor = await loopbackVendor(kind.server);
    const transport = engineATransport(vendor.origin);
    const fx = setupCanvasShots({ transport });
    const node = `node-${entry.id}`;
    const firstModel = entry.id === "storyboard-reference-card" ? "gpt-image-2" : "img-model";
    phase.failing = true;
    phase.local = kind.local;
    const surface = await surfaceOf(fx.submit(node, "rr-1", "林薇，短发风衣", entry.extras(firstModel)));
    phase.failing = false;
    const run = canvasRunOf(fx.repository, "rr-1");
    const job = run ? [...run.jobs].sort((a, b) => b.attempt - a.attempt)[0] : undefined;
    const submissions = () => vendor.received.length + cliRuns.count;
    const firstReceived = submissions();

    if (kind.expect === "reconcile") {
      expect(job?.status, "说不清：结果未知，进对账").toBe("submission_unknown");
      expect(jobMayHaveReachedProvider(job!), "可能已到过供应商").toBe(true);
      expect(surface.kind, "失败面：可能已被收下、先核对").toBe(kind.face);
      expect(surface.primary, "结果不明只经确认条再发").toBe("release-regenerate");
      expect(surface.secondary).toBe("reconcile");
      // 重试（换不换模型都一样）：被认领拒成 needs_reconcile，供应商一笔都没多收。
      const retry = fx.submit(node, "rr-2", "林薇，短发风衣", entry.extras("img-model"));
      await expect(retry).rejects.toMatchObject({ code: "production_shot_claimed", reason: "needs_reconcile" });
      expect(submissions(), "防双扣：重试没有再发一笔").toBe(firstReceived);
      expect(firstReceived, "第一次确实交出去了一笔").toBe(1);
      return;
    }

    expect(job?.status, "确定的失败态，不是结果未知").toBe("needs_attention");
    expect(job?.errorCode).toBe(kind.expect === "rejected" ? "provider_rejected" : "provider_not_reached");
    expect(jobMayHaveReachedProvider(job!), "没花钱，也不会再自己发").toBe(false);
    if (run) expect(reservationOf(fx.repository, run), "预留 provider-safe 释放，不是挂成 unsettled").toBe("released");
    if (kind.expect === "released") {
      expect(firstReceived, "确定没离开本机：供应商一笔都没收到").toBe(kind.local === "write-then-refused" ? 1 : 0);
      expect(surface.kind, "失败面说清原因").toBe(kind.face);
      if (kind.local === "script-before-send-stall") {
        expect(surface).toMatchObject({ primary: "open-script", secondary: null });
        expect(job?.scriptWritesAnswered).toBeUndefined();
      }
      if (kind.local === "script-before-send") expect(surface.secondary).toBe("retry");
      expect(surface.primary, "下一步：处理好直接重试（凭据绑定这一类先去模型接入重新保存）").not.toBe("reconcile");
    }
    // 用户直接重试（参考卡这一格还换了模型）：认领放行，这一次真的发出去，供应商只多收一笔。
    const retried = await fx.submit(node, "rr-2", "林薇，短发风衣", entry.extras("img-model"));
    expect(retried.id).toMatch(/^task-/);
    expect(submissions(), "重试只发一笔").toBe(firstReceived + 1);
  });
});

// 没修就按重试：认领放行、真的又走一遍，又在本机被拦——还是那个原因，一个请求都没出去，没花钱。
describe("没修好就直接重试", () => {
  it.each(KINDS.filter((kind) => kind.expect === "released" && kind.local !== "write-then-refused"))("$label", async (kind) => {
    const vendor = await loopbackVendor(kind.server);
    const fx = setupCanvasShots({ transport: engineATransport(vendor.origin) });
    phase.failing = true;
    phase.local = kind.local;
    const first = await surfaceOf(fx.submit("node-unfixed", "rr-1", "林薇，短发风衣", {}));
    const again = await surfaceOf(fx.submit("node-unfixed", "rr-2", "林薇，短发风衣", {}));
    phase.failing = false;
    expect({ kind: again.kind, reason: again.reason }).toEqual({ kind: first.kind, reason: first.reason });
    expect(vendor.received.length + cliRuns.count, "两次都没出本机").toBe(0);
    const run = canvasRunOf(fx.repository, "rr-2") ?? canvasRunOf(fx.repository, "rr-1");
    expect(reservationOf(fx.repository, run), "预留照样释放").toBe("released");
  });
});

// ── 入口 3：Agent 付费卡（D2 第③步：交给画布 = 引擎 A，和节点 ↑ 同一个付费口）───────────────────────
//
// 卡上点「生成」不再自己开制作流程的付费门：这一镜交给画布，逐镜走上面那两格同一个口子。这里钉的是交接那一半：
// 每一种失败落回出价账的哪一格（确定没发出去 → 卡上「再试一次」、可以直接再交；说不清 → 结果未知、卡上不许再交；
// 明确拒绝 → 参数被拒），以及供应商一共收到几笔。

describe("入口：Agent 付费卡（交给画布）", () => {
  it.each(KINDS)("$label", async (kind) => {
    const vendor = await loopbackVendor(kind.server);
    const world = spendWorld({ canvasTransport: engineATransport(vendor.origin) });
    await shotsDraft(world, [{ prompt: "林薇，短发风衣" }]);
    expect(world.pending(), "付费卡在").toBeDefined();
    phase.failing = true;
    phase.local = kind.local;
    await world.generate();
    await world.renderer.drain();
    phase.failing = false;
    const submissions = () => vendor.received.length + cliRuns.count;
    const firstReceived = submissions();
    const handOver = world.run().generationPlan!.presentations!.at(-1)!.handOvers!.at(-1)!;
    const offer = () => world.pending()?.shots[0];

    if (kind.expect === "reconcile") {
      expect(handOver.settled?.outcome, "说不清：结果未知（钱可能已经花了）").toBe("unknown");
      expect(offer()?.offer, "卡上照实说要核对").toBe("unknown");
      expect(firstReceived, "第一次确实交出去了一笔").toBe(1);
      expect(await world.generate(["shot-1"]), "卡上不许再交一次").toMatchObject({ ok: false, message: "generation_quote_changed" });
      await world.renderer.drain();
      expect(submissions(), "防双扣：卡上再点也不会再发一笔").toBe(firstReceived);
      return;
    }

    expect(handOver.settled?.outcome, "确定没发出去 / 明确拒绝：交接落定成没发出去").toBe("not_sent");
    expect(offer()).toMatchObject(kind.expect === "rejected"
      ? { offer: "not_sent", failure: { kind: "parameter_rejected", code: "provider_rejected" } }
      : { offer: "not_sent", failure: { kind: "not_sent" } });
    expect(firstReceived, "确定没离开本机：一笔都没收到；明确拒绝：只有被拒的那一笔").toBe(kind.expect === "rejected" || kind.local === "write-then-refused" || kind.local?.startsWith("script-after-send") ? 1 : 0);
    const canvasRun = world.repository.read(PROJECT_ID, handOver.canvasRunId!)!;
    expect(reservationOf(world.repository, canvasRun), "预留 provider-safe 释放，不是挂成 unsettled").toBe("released");
    // 卡上「再试一次」（参数被拒的那一格是改好之后）：再交一次，这一次真的发出去，供应商只多收一笔。
    await world.generate();
    await world.renderer.drain();
    expect(submissions(), "重试只发一笔").toBe(firstReceived + 1);
    expect(world.pending(), "交到了，卡关").toBeUndefined();
  });
});

// ── 入口 4：外部宿主开跑（制作提交出口 → 真目录执行器 = 引擎 B 的 send → appFetch）────────────────────
//
// 卡不再走引擎 B 之后，引擎 B 还服务外部 MCP 宿主的开跑（`multiShotBatchScheduler` / `start`）。同一张矩阵在它自己的提交出口上
// 照样成立：确定没离开本机的释放认领、预留，画布可以直接重做；说不清的进对账、画布认领被拒。

function catalogFor(origin: string): CatalogState {
  const stamp = "now";
  return {
    version: 11,
    vendors: [{ key: "acme", name: "Acme", enabled: true, baseUrlHint: origin, authType: "bearer", authHeader: "Authorization", createdAt: stamp, updatedAt: stamp }],
    models: [{ vendorKey: "acme", modelKey: "acme-image", kind: "image", enabled: true, labelZh: "Acme 图", createdAt: stamp, updatedAt: stamp }],
    mappings: [{
      id: "acme-text_to_image", vendorKey: "acme", modelKey: "acme-image", taskKind: "text_to_image", name: "Acme 文生图", enabled: true,
      create: { method: "POST", path: "/v1/images/generations", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }, response_mapping: { task_id: "data.0.task_id" } },
      query: { method: "GET", path: "/v1/tasks/{{providerMeta.task_id}}", response_mapping: { status: "data.0.status" } },
      createdAt: stamp, updatedAt: stamp,
    }],
    apiKeysByVendor: {},
  } as CatalogState;
}

/** 制作那一侧的目录叫 apimart / image-model；真目录执行器服务的是用户自己接的 acme。这一层只改名字，构建与发送原样交给真执行器。 */
function engineBProvider(origin: string): GenerationProvider {
  const local = () => (phase.failing ? phase.local : undefined);
  const inner = createCatalogGenerationProvider({
    vendorKey: "acme",
    resolveConnection: () => (local() === "credential-missing" ? null : { apiKey: local() === "illegal-header" ? "密钥里混进了中文" : "test-key" }),
    catalogReader: () => catalogFor(origin),
  }) as GenerationProvider & { submitWithContext: (request: unknown, key: string, input: GenerationProviderRequestInputV1) => Promise<{ providerTaskId: string; raw?: unknown }> };
  const rename = (input: GenerationProviderRequestInputV1): GenerationProviderRequestInputV1 => ({ ...input, providerId: "acme", modelId: "acme-image", parameters: {} });
  return {
    providerId: "apimart",
    capabilities: inner.capabilities,
    ...(inner.networkTransport ? { networkTransport: inner.networkTransport } : {}),
    buildRequest: (input) => inner.buildRequest(rename(input)),
    submit: async () => { throw new Error("submitWithContext is the production path"); },
    submitWithContext: async (request: unknown, key: string, input: GenerationProviderRequestInputV1) => inner.submitWithContext(request, key, rename(input)),
    query: async (providerTaskId) => ({ status: "succeeded", raw: { id: providerTaskId } }),
    materialize: async ({ providerTaskId }) => ({ outputs: [{ kind: "image", url: `nomi-local://asset/${PROJECT_ID}/${providerTaskId}.png` }] }),
  } as GenerationProvider;
}

const ENGINE_B_REGISTRY = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text"], outputKinds: ["image"], modes: ["text_to_image"],
  parameterSchema: {}, assetInputSchema: {},
  providers: [{ providerId: "apimart", models: [{ modelId: "image-model", modes: ["text_to_image"], parameterSchema: {}, capabilities: { submitIdempotency: false, query: true, reconcile: true, cancel: true, materialize: true } }] }],
}]);
const ENGINE_B_RUN = "op-external";
const engineBRoots: string[] = [];
afterEach(() => { for (const root of engineBRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

/** 一份外部宿主起的、已经批过的单镜计划（批准在那条路自己的 elicitation / 收据门里，这里直接给盖好章的那一份）。 */
function approvedExternalRun(provider: GenerationProvider) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-unsent-engine-b-"));
  engineBRoots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: (id) => (id === PROJECT_ID ? root : null), now });
  const draftCandidate: PlanCandidate = { candidateId: "cand-1", revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId: "image-model", mode: "text_to_image", prompt: "林薇，短发风衣", parameters: {}, references: [] };
  const contract = compileExecutionContract(draftCandidate, ENGINE_B_REGISTRY);
  repository.createGenerationDraft({ operationId: ENGINE_B_RUN, projectId: PROJECT_ID, origin: { host: "claude-code" }, candidate: draftCandidate,
    policy: { trustedHosts: ["claude-code"], allowedProviders: ["apimart"], allowedModels: ["image-model"], maxSpend: null, maxAttemptsPerJob: 3 } });
  sealAndApproveProductionGeneration({ repository, projectId: PROJECT_ID, operationId: ENGINE_B_RUN, immutableProjectUuid: "project-uuid-1", projectGeneration: 1, projectRevision: 0,
    candidate: { ...draftCandidate, sealedContractHash: contract.contractHash }, contract, providers: [provider], now: now() });
  const sealed = repository.read(PROJECT_ID, ENGINE_B_RUN)!;
  repository.execute(PROJECT_ID, ENGINE_B_RUN, { commandId: "submit", expectedRevision: sealed.revision, type: "generation.submit", payload: {}, issuedAt: now() });
  const submission = createProductionGenerationSubmission({
    repository, beforeDispatch: createProductionShotDispatchGuard({ readRun: (projectId, runId) => repository.read(projectId, runId) ?? undefined }),
    projectRoot: root, immutableProjectUuid: "project-uuid-1", projectGeneration: 1, intentMacKey: "test-intent-key", provider,
    materializeOutput: async ({ providerTaskId }) => ({ artifactId: `artifact-${providerTaskId}`, kind: "image", contentHash: `hash-${providerTaskId}`, projectRelativePath: `.nomi/out/${providerTaskId}.png` }),
    now,
  });
  return { repository, submission, shotId: draftCandidate.candidateId };
}

/** 引擎 B 的替身不带凭据绑定、没有多步脚本、也没有 CLI 子进程：这几格不适用，矩阵里如实标出来。 */
const ENGINE_B_KINDS = KINDS.filter((kind) => kind.local !== "credential-origin" && kind.local !== "write-then-refused" && !kind.local?.startsWith("script-") && !kind.local?.startsWith("cli-"));

describe("入口：外部宿主开跑（制作提交出口）", () => {
  it.each(ENGINE_B_KINDS)("$label", async (kind) => {
    const vendor = await loopbackVendor(kind.server);
    const { repository, submission, shotId } = approvedExternalRun(engineBProvider(vendor.origin));
    phase.failing = true;
    phase.local = kind.local;
    await submission.start({ projectId: PROJECT_ID, operationId: ENGINE_B_RUN, admission: await landedAdmission(repository, PROJECT_ID, ENGINE_B_RUN) }).catch(() => undefined);
    phase.failing = false;
    const run = repository.read(PROJECT_ID, ENGINE_B_RUN)!;
    const job = latestJobForShot(run, shotId)!;
    const firstReceived = vendor.received.length;

    if (kind.expect === "reconcile") {
      expect(job.status, "说不清：结果未知，进对账").toBe("submission_unknown");
      expect(decideShotClaim(run, shotId, "canvas"), "认领不放：这一镜在对账").toMatchObject({ granted: false, reason: "needs_reconcile" });
      expect(firstReceived).toBe(1);
      return;
    }
    expect(job.status).toBe("needs_attention");
    expect(job.errorCode).toBe(kind.expect === "rejected" ? "provider_rejected" : "provider_not_reached");
    expect(jobMayHaveReachedProvider(job)).toBe(false);
    expect(firstReceived, "确定没离开本机 / 明确拒绝：最多收到被拒的那一笔").toBe(kind.expect === "rejected" ? 1 : 0);
    const ledger = repository.readBudgetLedger(PROJECT_ID, ENGINE_B_RUN);
    expect(Object.values(ledger.reservations).map((reservation) => reservation.status), "预留释放").toEqual(["released"]);
    expect({ ...decideShotClaim(run, shotId, "canvas") }, "认领释放：画布可以直接重做这一镜").toEqual({ granted: true, holder: "canvas", reason: "terminal" });
  });
});
