import { AsyncLocalStorage } from "node:async_hooks";
import type { SpendQuoteInput } from "../shared/contracts/spendQuote";
import { bindIdempotencyKey, type BoundIdempotencyKey } from "../shared/generationIdempotencyKey";
import { RETRIEVAL_UNAVAILABLE_MESSAGE } from "../shared/nomiErrorCodes";
import { isTerminalTaskStatus, type TaskStatus } from "../shared/taskStatus";
import { isLocalQueryBlockedRaw } from "../tasks/taskAdmission";
import type { GenerationProvider, GenerationProviderOutput, GenerationProviderRequestInputV1, GenerationProviderTaskContext } from "./generationRuntimeAdapter";

/**
 * 画布那台（引擎 A）的传输，包成一个 `GenerationProvider` 挂到制作流程的提交出口后面（发动机收敛第一刀，岔路 B：
 * 先合钱口和状态，传输暂留两种实现挂同一接口）。这里**不复制任何传输代码**：交 = 运行时的 runTask（带批的那一刻记下的报文指纹），
 * 查 = `runtime.fetchTaskResult`，都是画布今天走的那两个函数；批准已经住在 Run 的门上（手势收据），所以这里没有令牌。
 *
 * 合同里冻的就是渲染层拼好的那一份请求（`parameters = { vendor, request }`，见 `freezeCanvasExecutionContract`），
 * `buildRequest` 原样交回，于是「批的那一份」和「发出去的那一份」由提交出口的报文哈希逐字钉住。
 *
 * 设计卡：docs/plan/2026-10-05-engine-convergence-cut1-step12-design-card.md §6 格 3。
 */

const CANVAS_PROVIDER_PREFIX = "canvas:";

export function canvasProviderId(vendorKey: string): string {
  return `${CANVAS_PROVIDER_PREFIX}${vendorKey}`;
}

export function isCanvasProviderId(providerId: string | undefined): boolean {
  return typeof providerId === "string" && providerId.startsWith(CANVAS_PROVIDER_PREFIX);
}


type CanvasTaskRequest = {
  kind: string;
  prompt: string;
  extras?: Record<string, unknown>;
  [key: string]: unknown;
};

type CanvasTaskAsset = { type: string; url: string; lastFrame?: import("../shared/videoCapabilities/lastFrameSources").TaskLastFrame; [key: string]: unknown };

/** 画布那台的任务结果（`runtime.TaskResult` 的结构子集；这里只读这些字段，不 import 运行时）。 */
export type CanvasTaskResult = {
  id: string;
  kind: string;
  status: TaskStatus;
  assets: CanvasTaskAsset[];
  layers?: import("../shared/contracts/taskResultLayer").TaskResultLayer[];
  raw?: unknown;
  error?: string;
  [key: string]: unknown;
};

export type CanvasWireRequest = { vendor: string; request: CanvasTaskRequest };

/** 运行时付费闸同步核实执行行，参考上传结束后再核画布范围。 */
type CanvasBeforeSend = (charge?: SpendQuoteInput) => void;

type CanvasTransportExecuteOptions = {
  /** 批的那一刻冻进信封的报文指纹（`providerRequestHash`）：运行时拿它和手里这份对，对不上一个字节都不发。 */
  approvedRequestHash: string;
  /** Upload localization finished; verify the canvas/Run scope before dispatching the paid provider call. */
  beforeSend?: CanvasBeforeSend;
  /** Bound idempotency key forwarded out-of-band so request.extras cache fingerprints never drift. */
  idempotencyKey?: BoundIdempotencyKey;
};

const beforeSendStorage = new AsyncLocalStorage<CanvasBeforeSend>();

/** Bind a pre-dispatch scope guard for any canvas submission triggered inside `work`. */
export function withCanvasBeforeSend<T>(guard: CanvasBeforeSend, work: () => Promise<T>): Promise<T> {
  return beforeSendStorage.run(guard, work);
}

export type CanvasTransport = {
  /** 运行时的 runTask：同一段执行，不认领（那件归 Run）。 */
  execute: (payload: CanvasWireRequest, options: CanvasTransportExecuteOptions) => Promise<CanvasTaskResult>;
  /** `runtime.fetchTaskResult`。 */
  fetchResult: (payload: Record<string, unknown>) => Promise<{ result: CanvasTaskResult }>;
  /**
   * 交的那一段每一次出网都在派发账上（见 `GenerationProvider.networkTransport`）。生产的 `lazyCanvasTransport` 是：runTask 的 HTTP
   * 只走 vendorHttp.requestVendor（含自定义调用脚本、同步音频、multipart）→ appFetch；process 分支（即梦 / Antigravity CLI）是子进程，
   * 由 `child_process` 诊断通道记账——跑起来了就算可能写出去（V-1047 B1）。
   */
  recover?: (receipt: import("../productionRun/paidSubmissionReceipt").PaidSubmissionReceipt, request: CanvasTaskRequest) => Promise<CanvasTaskResult>;
  networkTransport?: "app-fetch";
};

export function canvasResult(raw: unknown): CanvasTaskResult | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as CanvasTaskResult;
  return typeof value.id === "string" && typeof value.status === "string" && Array.isArray(value.assets) ? value : undefined;
}

function wire(input: Pick<GenerationProviderRequestInputV1, "parameters"> | GenerationProviderTaskContext | undefined): CanvasWireRequest {
  const parameters = (input?.parameters ?? {}) as Partial<CanvasWireRequest>;
  const vendor = typeof parameters.vendor === "string" ? parameters.vendor.trim() : "";
  const request = parameters.request;
  if (!vendor || !request || typeof request !== "object" || typeof request.kind !== "string") {
    throw new Error("Canvas transport contract is missing its frozen request");
  }
  return { vendor, request };
}

export function createCanvasTransportProvider(vendorKey: string, transport: CanvasTransport): GenerationProvider {
  const providerId = canvasProviderId(vendorKey);
  const submit = async (request: unknown, idempotencyKey: string, approvedRequestHash: string): Promise<{ providerTaskId: string; raw?: unknown }> => {
    const payload = structuredClone(request as CanvasWireRequest);
    if (payload.vendor !== vendorKey) throw new Error(`Canvas transport ${providerId} cannot submit for ${payload.vendor}`);
    const beforeSend = beforeSendStorage.getStore();
    const boundKey = idempotencyKey.trim() ? bindIdempotencyKey(idempotencyKey) : undefined;
    const result = await transport.execute(payload, {
      approvedRequestHash, ...(beforeSend ? { beforeSend } : {}), ...(boundKey ? { idempotencyKey: boundKey } : {}),
    });
    const providerTaskId = typeof result.id === "string" ? result.id.trim() : "";
    if (!providerTaskId) throw new Error("Canvas transport returned an empty task id");
    return { providerTaskId, raw: result };
  };
  return {
    providerId,
    capabilities: { submitIdempotency: false, query: true, reconcile: false, cancel: false, materialize: true },
    ...(transport.networkTransport ? { networkTransport: transport.networkTransport } : {}),
    // 「没发过」只挂在组请求这一处：同一个 wire() 查询也走，那一侧单子可能早就发出去了。
    buildRequest: (input) => {
      try {
        return structuredClone(wire(input));
      } catch (error) {
        throw Object.assign(error as Error, { code: "canvas_contract_missing", reason: "contract_missing" });
      }
    },
    submit,
    query: async (providerTaskId, context) => {
      const settled = canvasResult(context?.rawReceipt);
      if (settled && isTerminalTaskStatus(settled.status)) return { status: settled.status, raw: structuredClone(settled) };
      const { vendor, request } = wire(context);
      const extras = request.extras ?? {};
      if (context?.acceptance && transport.recover) {
        if (context.acceptance.vendorKey !== vendor || vendor !== vendorKey || context.acceptance.taskId !== providerTaskId) throw new Error("Frozen acceptance identity differs from its Run");
        const result = await transport.recover(context.acceptance, request);
        if (isLocalQueryBlockedRaw(result.raw)) throw new Error(RETRIEVAL_UNAVAILABLE_MESSAGE);
        return { status: result.status, raw: result };
      }
      const response = await transport.fetchResult({
        taskId: providerTaskId,
        vendor,
        taskKind: request.kind,
        prompt: request.prompt,
        ...(typeof extras.modelKey === "string" ? { modelKey: extras.modelKey } : {}),
        ...(typeof extras.projectId === "string" ? { projectId: extras.projectId } : {}),
        ...(extras.archetype && typeof extras.archetype === "object" ? { archetype: extras.archetype } : {}),
      });
      // Nomi 这一次没法去问（模型 / Key 用不了）：供应商什么都没说，不能当成这一单的结论，也不进备忘（否则开回来还是查不到新的）。
      // 抛错走「这次没查成」那条路：窗口开着渲染层接着等，窗口不在观察者停成待取回。都不判死，也不会再下单。
      if (isLocalQueryBlockedRaw(response.result.raw)) throw new Error(RETRIEVAL_UNAVAILABLE_MESSAGE);
      return { status: response.result.status, raw: response.result };
    },
    materialize: async ({ raw }) => {
      const result = raw as CanvasTaskResult | undefined;
      // 每份带地址的媒体产物各一份（一次出几张就几张，按上游顺序）——与渲染层 normalizeCatalogTaskResults 同口径，不取第一个。
      const outputs: GenerationProviderOutput[] = [];
      for (const asset of result?.assets ?? []) {
        const kind = asset?.type;
        if (!asset || typeof asset.url !== "string" || !asset.url.trim()) continue;
        if (kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "model3d") continue;
        outputs.push({ kind, url: asset.url, ...(asset.lastFrame ? { lastFrame: asset.lastFrame } : {}), ...(typeof asset.contentHash === "string" && asset.contentHash ? { contentHash: asset.contentHash } : {}) });
      }
      return { outputs, raw };
    },
  };
}

/** 画布传输按家各一个执行器（`canvas:<vendorKey>`），与目录执行器并列挂在提交出口后面。 */
export function canvasTransportProviders(vendorKeys: readonly string[], transport: CanvasTransport): GenerationProvider[] {
  return vendorKeys.map((vendorKey) => createCanvasTransportProvider(vendorKey, transport));
}

/** 运行时那两个函数（懒加载：能力核不在启动时拉起整个运行时）。交 = 带批准那份指纹的 runTask。 */
export function lazyCanvasTransport(): CanvasTransport {
  return {
    networkTransport: "app-fetch",
    execute: async (payload, options) => {
      const [{ runTask }, { admitApprovedRequest }] = await Promise.all([import("../runtime"), import("../productionRun/runApprovedAdmission")]);
      const { approvedRequestHash, ...rest } = options;
      const admission = admitApprovedRequest(approvedRequestHash, (charge) => { rest.beforeSend?.(charge); return true; });
      return runTask(payload, admission, rest) as Promise<CanvasTaskResult>;
    },
    recover: async (receipt, request) => (await import("../tasks/acceptedTaskResult")).recoverAcceptedTask(receipt, request as import("../runtime").TaskRequest),
    fetchResult: async (payload) => (await import("../runtime")).fetchTaskResult(payload) as Promise<{ result: CanvasTaskResult }>,
  };
}
