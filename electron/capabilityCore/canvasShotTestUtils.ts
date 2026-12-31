import { canvasLocalArtifactReceipt } from "./canvasShotRunApi";
import fs from "node:fs";
import type { DirectorPreviewSpendBlockReason } from "../shared/director/directorPreviewStatus";
import os from "node:os";
import path from "node:path";

// 画布付费口（appIntegrationCanvasShot）的测试装配：真仓库、真 Run 服务、真收据机构、真提交出口、真派发闸；
// 只有画布那台的传输（runtime.runTask(…, admitApprovedRequest(…)) / fetchTaskResult）换成进程内的假供应商。
// 单节点 ↑、批量卡、双扣地图的端到端测试共用这一份，免得每份测试各搭一套、各漏一处真实边界。

import { createApprovalReceiptAuthority } from "./approvalReceipt";
import type { ApprovedRequestFill } from "../shared/canvas/approvedRequest";
import { createCanvasShotRuns, type CanvasConsentShot, type CanvasShotDeps, type CanvasShotRequest } from "./appIntegrationCanvasShot";
import { createCanvasTransportProvider, type CanvasTaskResult, type CanvasTransport } from "./canvasTransportProvider";
import { createProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { createProductionRunService } from "../productionRun/productionRunService";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";
import type { CanvasShotSettledNotice } from "../shared/canvas/canvasShotSettled";
import type { CanvasShotsWithdrawnNotice } from "../shared/contracts/canvasHandOver";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { VendorRequestError } from "../vendor/vendorHttp";

export const CANVAS_TEST_PROJECT = "project-1";

type CanvasTestVendor = {
  executes: Array<{ vendor: string; request: CanvasShotRequest }>;
  fetches: string[];
  answer: (call: number) => Promise<CanvasTaskResult>;
  poll: (taskId: string, call: number) => CanvasTaskResult;
};

/** 供应商那头回的一次错：429 = 现在满了（明确没收），504 = 中间断了（收没收下说不清）。 */
export const vendorRefusal = (httpStatus: 429 | 504, upstreamMsg = `HTTP ${httpStatus}`, vendorKey = "acme") => new VendorRequestError(upstreamMsg,
  { vendorKey, method: "POST", url: "x", httpStatus, upstreamMsg, category: httpStatus === 429 ? "rate_limit" : "server", retryable: true } as ConstructorParameters<typeof VendorRequestError>[1],
  { httpStatus, taskIdReturned: false, envelopeFailure: false, ...(httpStatus === 429 ? { concurrencyBusy: true } : {}) });

/** 过一段时间再数：供应商又多收到了几笔。要证的是「没有再发」，等不到一个信号，只能等过下一次再试的时候。 */
export async function sentWithin(sent: () => number, ms: number): Promise<number> {
  const before = sent();
  await new Promise((resolve) => setTimeout(resolve, ms));
  return sent() - before;
}

export function canvasTestRequest(nodeId: string, prompt = "a red cube", extras: Record<string, unknown> = {}): CanvasShotRequest {
  return { kind: "text_to_image", prompt, extras: { nodeId, projectId: CANVAS_TEST_PROJECT, modelKey: "img-model", idempotencyKey: "k", ...extras } };
}

export function setupCanvasShots(options: {
  previewBlock?: DirectorPreviewSpendBlockReason | "unrecognized" | null;
  root?: string;
  vendorKey?: string;
  repository?: ReturnType<typeof createProductionRunRepository>;
  now?: () => string;
  observe?: (submission: unknown, projectId: string, runId: string) => void;
  /** 换掉画布那台的传输（缺省 = 进程内假供应商）。「没发出去」矩阵用它接真的 vendorHttp → appFetch。 */
  transport?: CanvasTransport;
  /**
   * 让画布那台声明「提交幂等」（生产恒为 false）。只给反例用：证明「答了、本机没落下」哪怕碰上声明了幂等、
   * 正文像连接层错误，也不自动重发；对照组证明真的连接层失败在声明幂等时确实会重发一次。
   */
  submitIdempotency?: boolean;
  /** 摇渲染层（交给观察者的那一笔收尾了）。缺省 = 接住；抛错 = 没有窗口 / 渲染层没接住。 */
  notifySettled?: (notice: CanvasShotSettledNotice) => Promise<unknown>;
  notifyWithdrawn?: (notice: CanvasShotsWithdrawnNotice) => Promise<unknown>;
  readProject?: () => WorkspaceProjectRecordV2 | null;
  /** 主进程给一份请求报的价（点头时记一次，轮到时再对一次）。缺省 = 估不出。 */
  quote?: CanvasShotDeps["quote"];
  /** 核对中（reconciling）的查单回调；供跨层测试模拟延迟查单与晚到结果接回。 */
  reconcileProviderTask?: NonNullable<Parameters<typeof createProductionRunService>[0]>["reconcileProviderTask"];
} = {}) {
  const root = options.root ?? fs.mkdtempSync(path.join(os.tmpdir(), "nomi-canvas-shot-"));
  const imagePath = path.join(root, "assets", "out.png");
  fs.mkdirSync(path.dirname(imagePath), { recursive: true });
  fs.writeFileSync(imagePath, "png-bytes");
  const asset = { type: "image", url: `nomi-local://asset/${CANVAS_TEST_PROJECT}/assets/out.png` };
  const vendor: CanvasTestVendor = {
    executes: [], fetches: [],
    answer: async () => ({ id: `task-sync-${vendor.executes.length}`, kind: "text_to_image", status: "succeeded", assets: [asset], raw: {} }),
    poll: (taskId) => ({ id: taskId, kind: "text_to_image", status: "succeeded", assets: [asset], raw: {} }),
  };
  const transport: CanvasTransport = {
    execute: async (payload, execOptions) => {
      await execOptions?.beforeSend?.();
      vendor.executes.push(structuredClone(payload) as CanvasTestVendor["executes"][number]);
      return vendor.answer(vendor.executes.length);
    },
    fetchResult: async (payload) => { vendor.fetches.push(String(payload.taskId)); return { result: vendor.poll(String(payload.taskId), vendor.fetches.length) }; },
  };
  const repository = options.repository ?? createProductionRunRepository({ projectDirResolver: (id) => (id === CANVAS_TEST_PROJECT ? root : null), ...(options.now ? { now: options.now } : {}) });
  const receipts = createApprovalReceiptAuthority({ filePath: path.join(root, "receipts.json"), macKey: "k", storeMacKey: "s", keyId: "v1", ...(options.now ? { now: options.now } : {}) });
  // 和生产一样：Run 的每一次耐久变化都经仓库 execute 的事件旁路，画布这台跟着它摇渲染层。
  let followRunChange: (run: ProductionRun) => void = () => undefined;
  const service = createProductionRunService({
    repository, projectRootResolver: () => root, requestRenderer: async () => { throw new Error("no renderer"); },
    onEvents: (_events, run) => followRunChange(run),
    approvalReceiptAuthority: receipts, projectRevisionResolver: () => 0,
    ...(options.reconcileProviderTask ? { reconcileProviderTask: options.reconcileProviderTask } : {}),
  });
  const vendorKey = options.vendorKey ?? "acme";
  const canvasProvider = createCanvasTransportProvider(vendorKey, options.transport ?? transport);
  const providers = [options.submitIdempotency ? { ...canvasProvider, capabilities: { ...canvasProvider.capabilities, submitIdempotency: true } } : canvasProvider];
  const observed: Array<[string, string]> = [];
  const previewCalls: string[] = [];
  const settled: CanvasShotSettledNotice[] = [];
  const withdrawnNotices: CanvasShotsWithdrawnNotice[] = [];
  const runs = createCanvasShotRuns({
    canvasApprovalKey: () => Buffer.from("test-canvas-key"),
    service,
    readProject: options.readProject ?? (() => ({ id: CANVAS_TEST_PROJECT, immutableProjectUuid: "uuid-1", projectGeneration: 1, revision: 3 }) as unknown as WorkspaceProjectRecordV2),
    resolveProjectRoot: () => root,
    receipts,
    providers: () => providers,
    buildSubmission: (input) => createProductionGenerationSubmission({
      repository: service.repository, projectRoot: input.projectRoot, immutableProjectUuid: input.immutableProjectUuid, projectGeneration: input.projectGeneration,
      intentMacKey: "intent-key", providers: input.providers,
      materializeOutput: async ({ projectId, providerTaskId, output, outputIndex }) => canvasLocalArtifactReceipt({ projectId, projectRoot: root, providerTaskId, output, outputIndex })!,
      ...(options.now ? { now: options.now } : {}),
    }),
    previewBlock: async (_projectId, nodeId) => { previewCalls.push(nodeId); return options.previewBlock ?? null; },
    quote: options.quote ?? (() => ({ known: false })),
    observe: (submission, projectId, runId) => { observed.push([projectId, runId]); options.observe?.(submission, projectId, runId); },
    notifySettled: async (notice) => { settled.push(notice); await options.notifySettled?.(notice); },
    notifyWithdrawn: async (notice) => { withdrawnNotices.push(notice); await options.notifyWithdrawn?.(notice); },
    ...(options.now ? { now: options.now } : {}),
  });
  followRunChange = runs.followRunChange;
  const gesture = { webContentsId: 7, frameId: 1, origin: "app://nomi" };
  /** 单节点 ↑：渲染层把这一下点击同意的请求「交」过来。 */
  const submit = (nodeId: string, runRecordId: string, prompt?: string, extras?: Record<string, unknown>) => runs.submit({
    projectId: CANVAS_TEST_PROJECT, nodeId, runRecordId, vendor: vendorKey, request: canvasTestRequest(nodeId, prompt, extras), gesture, senderId: 7,
  });
  /** 批量卡上点过头的那一镜轮到了：渲染层只交占位填什么。 */
  const take = (nodeId: string, runRecordId: string, fill: ApprovedRequestFill = { request: 0, values: {} }) => runs.submit({
    projectId: CANVAS_TEST_PROJECT, nodeId, runRecordId, fill, gesture, senderId: 7,
  });
  /** 批量卡上点了确认：卡上列出的这几个节点各开一份出价，封住各自的那一份请求（缺省 = 这个节点的 `canvasTestRequest`）。 */
  const consent = (shots: Array<Pick<CanvasConsentShot, "nodeId" | "runRecordId"> & Partial<Pick<CanvasConsentShot, "approved" | "production">>>, senderId = 7) => runs.consent({
    projectId: CANVAS_TEST_PROJECT, senderId,
    shots: shots.map((shot) => ({ approved: { requests: [canvasTestRequest(shot.nodeId)], awaits: [] }, ...shot, vendor: vendorKey })),
  });
  const withdraw = (runRecordIds: string[], by: "removed" | "user_closed" | "stopped") => runs.withdraw({ projectId: CANVAS_TEST_PROJECT, runRecordIds, by });
  /** 这一下点击来自哪个窗口（节点 ↑、批量卡、付费卡交给画布的那几镜都是同一个渲染层窗口）。 */
  const senderId = 7;
  /** 人在节点上说「再发一次」：主进程判定要问，回决定号（号绑死这一刻这个节点没收尾的那几笔）。 */
  const resendDecisionFor = (nodeId: string, fromSender = senderId): string => {
    const decision = runs.resend.decideResend({ projectId: CANVAS_TEST_PROJECT, nodeId, resend: true, initiator: "user", senderId: fromSender });
    if (decision.action !== "ask") throw new Error(`expected an ask decision, got ${decision.action}`);
    return decision.decisionId;
  };
  return { root, repository, service, runs, vendor, observed, settled, withdrawnNotices, previewCalls, submit, take, consent, withdraw, receipts, gesture, senderId, resendDecisionFor };
}
