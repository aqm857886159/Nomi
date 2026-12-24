/**
 * 运行时一族（制作 run / 任务 / 事件 / 能力核 / 技能 / Agent lane）的 preload 桥面。
 *
 * 从 electron/preload.ts 抽出来（R9：preload.ts 顶着 800 行硬上限，每加一条桥都在撞线）。
 * 这里**只搬家、不改行为**：每个键、每条频道名、每句注释都逐字保留，preload.ts 用 `...runtimeBridge` 组装，暴露给渲染层的对象形状逐字节不变。
 */
import { ipcRenderer } from "electron";
import { invokeSync, taskEventSubscription } from "./ipcCall";
import type { CapabilityApplyOutcome } from "../shared/capabilityApplyReply";
import type { ProductionRunListChange } from "../shared/contracts/productionRunTypes";
import type { ComfyuiCancelResult } from "../shared/contracts/comfyuiCancelResult";
import { LANE_IPC_CHANNELS, type LaneWorkspaceProjection } from '../shared/agentLane/laneContracts';
import type { LaneDesktopCommand } from '../shared/agentLane/laneDesktopContracts';
import { ACP_HOST_IPC_CHANNELS, type AcpHostEvent, type AcpHostId } from '../shared/agentHost/acpHostContracts';
import type { AskUserReply } from '../shared/agentCapabilities/askUser';

type CapabilityApplyHandler = (op: string, payload: unknown) => Promise<CapabilityApplyOutcome>;

/**
 * A 模式实时桥的渲染层一端：一份文档一个处理器槽（主进程那一端是 electron/capabilityCore/rendererBridge.ts）。
 * 挂上处理器即向主进程宣告「就绪」——主进程在那之前到的请求排队不发；摘掉即宣告未就绪。
 * 槽空着时仍到达的请求（摘掉与重挂之间）诚实回失败，不静默丢：丢了主进程只能干等超时，
 * 等真人决定的那类甚至没有超时。
 */
let capabilityApplyHandler: CapabilityApplyHandler | null = null;
let capabilityApplyListenerBound = false;

function bindCapabilityApplyListener(): void {
  if (capabilityApplyListenerBound) return;
  capabilityApplyListenerBound = true;
  ipcRenderer.on("nomi:capability:apply", (_event: unknown, message: { id?: number; op?: string; payload?: unknown }) => {
    const id = message?.id;
    const handler = capabilityApplyHandler;
    if (!handler) {
      // 槽空：回「界面没有就绪」（文案归主进程那一端），不静默丢。
      ipcRenderer.send("nomi:capability:apply-reply", { id, ok: false, unavailable: true });
      return;
    }
    void (async () => {
      try {
        ipcRenderer.send("nomi:capability:apply-reply", { ...(await handler(String(message?.op || ""), message?.payload)), id });
      } catch (error) {
        // 办没办成由处理器自己写在结果里；走到这里是结果过不了桥（不能拷贝）。
        ipcRenderer.send("nomi:capability:apply-reply", { id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
  });
}

const watchRuns = taskEventSubscription<ProductionRunListChange>(
  "nomi:production-runs:changed",
  (enabled, projectId) => ipcRenderer.invoke("nomi:production-runs:subscribe", { projectId, enabled }),
  change => change.type === "deleted" ? change.projectId : change.summary.projectId,
);

export const runtimeBridge = {
  productionRuns: {
    onChange: (projectId: string, callback: (change: ProductionRunListChange) => void) => watchRuns(callback, projectId),
    list: (projectId: string) => ipcRenderer.invoke("nomi:production-runs:list", { projectId }),
    read: (projectId: string, runId: string) => ipcRenderer.invoke("nomi:production-runs:read", { projectId, runId }),
    createDraft: (payload: unknown) => ipcRenderer.invoke("nomi:production-runs:create-draft", payload),
    command: (projectId: string, runId: string, command: unknown) =>
      ipcRenderer.invoke("nomi:production-runs:command", { projectId, runId, command }),
    materializeStoryboard: (projectId: string, runId: string, artifactId: string, expectedVersion: number) =>
      ipcRenderer.invoke("nomi:production-runs:materialize-storyboard", { projectId, runId, artifactId, expectedVersion }),
    events: (projectId: string, runId: string, afterCursor: number) =>
      ipcRenderer.invoke("nomi:production-runs:events", { projectId, runId, afterCursor }),
    // P4 S6：返工一镜（同 Run 新 Job + 单镜确认 + 派发）；续拍已停批次（续额度还是直接接着拍，主进程照 Run 记下的停下原因定）。
    rework: (projectId: string, runId: string, shotId?: string) =>
      ipcRenderer.invoke("nomi:production-runs:rework", { projectId, runId, ...(shotId ? { shotId } : {}) }),
    resumeBatch: (projectId: string, runId: string) =>
      ipcRenderer.invoke("nomi:production-runs:resume-batch", { projectId, runId }),
    // Agent 面板付费卡（D2 第③步）：交给画布 / 取消 / 不生成 × / 恢复。待决出价本身随对话投影推过来（2026-10-05），这里没有读口。
    handOverSpend: (payload: unknown) => ipcRenderer.invoke("nomi:production-runs:hand-over-spend", payload),
    discardSpend: (projectId: string, operationId: string, quoteId: string, identity?: object) =>
      ipcRenderer.invoke("nomi:production-runs:discard-spend", { projectId, operationId, quoteId, ...(identity ?? {}) }),
    removeSpendShot: (projectId: string, operationId: string, quoteId: string, shotId: string, identity?: object) =>
      ipcRenderer.invoke("nomi:production-runs:remove-spend-shot", { projectId, operationId, quoteId, shotId, ...(identity ?? {}) }),
    restoreSpendShot: (projectId: string, operationId: string, quoteId: string, shotId: string, identity?: object) =>
      ipcRenderer.invoke("nomi:production-runs:restore-spend-shot", { projectId, operationId, quoteId, shotId, ...(identity ?? {}) }),
  },
  tasks: {
    cancel: (taskId: string) => ipcRenderer.invoke("nomi:tasks:cancel", taskId) as Promise<{ ok: boolean }>,
    run: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:run", payload),
    result: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:result", payload),
    canvasSubmit: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-submit", payload),
    canvasPoll: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-poll", payload),
    canvasOpenRuns: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-open-runs", payload),
    canvasResendDecide: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-resend-decide", payload),
    canvasRelease: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-release", payload),
    canvasConsent: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-consent", payload) as Promise<{ runIds: string[] }>,
    canvasWithdraw: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:canvas-withdraw", payload),
    runComfyCandidateTest: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:comfy-candidate-test", payload),
    cancelComfyCandidateTest: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:comfy-candidate-cancel", payload),
    // 文本任务流式（逐 token）：start 返回 streamId，onTextEvent 收 delta/done/error。
    runTextStream: (payload: unknown) =>
      ipcRenderer.invoke("nomi:tasks:text:stream", payload) as Promise<{ streamId: string }>,
    cancelTextStream: (streamId: string) => ipcRenderer.invoke("nomi:tasks:text:cancel", { streamId }),
    // 有意图时预热文本模型调用核心（指针移进 / 焦点进文本动作时，渲染层空闲回调里叫，src/workbench/api/textActionIntent.ts）。
    prewarmTextModel: () => ipcRenderer.invoke("nomi:tasks:text:prewarm") as Promise<{ ok: boolean }>,
    onTextEvent: (streamId: string, callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: { streamId: string; event: unknown }) => {
        if (payload && payload.streamId === streamId) callback(payload.event);
      };
      ipcRenderer.on("nomi:tasks:text:event", listener as never);
      return () => {
        ipcRenderer.removeListener("nomi:tasks:text:event", listener as never);
      };
    },
    // ComfyUI ws 进度桥（P 轨）：watch 登记 → 主进程推 progress/preview/queue/done；interrupt=安全定向取消。
    comfyuiWatch: (payload: unknown) => ipcRenderer.invoke("nomi:tasks:comfyui:watch", payload),
    comfyuiUnwatch: (promptId: string) => ipcRenderer.invoke("nomi:tasks:comfyui:unwatch", promptId),
    comfyuiInterrupt: (promptId: string) => ipcRenderer.invoke("nomi:tasks:comfyui:interrupt", promptId) as Promise<ComfyuiCancelResult>,
    onComfyuiProgress: (callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on("nomi:tasks:comfyui:progress", listener as never);
      return () => {
        ipcRenderer.removeListener("nomi:tasks:comfyui:progress", listener as never);
      };
    },
  },
  events: {
    append: (projectId: string, events: unknown[]) =>
      ipcRenderer.invoke("nomi:events:append", { projectId, events }) as Promise<{
        ok: boolean;
        count: number;
        lastSeq: number;
      }>,
    read: (projectId: string, fromSeq: number) =>
      ipcRenderer.invoke("nomi:events:read", { projectId, fromSeq }) as Promise<{ ok: boolean; events: unknown[] }>,
    // 付费确认卡的预计耗时：异步取（以前 sendSync，主进程忙着落地结果时点「生成」会冻住渲染层）。
    generationEtaStats: (projectId: string) =>
      ipcRenderer.invoke("nomi:events:generation-eta-stats", { projectId }) as Promise<{ ok: boolean; stats: unknown[] }>,
  },
  capability: {
    // 「接入 AI 编程助手」卡：读状态/配置 + 一键写入/撤销 ~/.claude.json。
    mcpInfo: () => invokeSync("nomi:capability:mcp-info"),
    installMcp: (client?: string) => invokeSync("nomi:capability:mcp-install", client),
    uninstallMcp: (client?: string) => invokeSync("nomi:capability:mcp-uninstall", client),
    mcpMigrationState: () => ipcRenderer.invoke("nomi:capability:mcp-migration-state"),
    migrateMcpHosts: (clients: string[]) => ipcRenderer.invoke("nomi:capability:mcp-migrate", clients),
    // 自定义 MCP 客户端 profile（方案 A：任意支持 MCP stdio 的工具接入）。
    listCustomMcpProfiles: () => ipcRenderer.invoke("nomi:capability:mcp-custom-profiles"),
    registerCustomMcpProfile: (profile: unknown) => ipcRenderer.invoke("nomi:capability:mcp-custom-profile-register", profile),
    removeCustomMcpProfile: (key: string) => ipcRenderer.invoke("nomi:capability:mcp-custom-profile-remove", key),
    // 自定义客户端列表变化的实时回流：外部进程（mcpNodeLauncher）检测写入文件后，主进程 watch 到变化广播到这里。
    onMcpProfilesChanged: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on("nomi:mcp:profiles-changed", listener)
      return () => ipcRenderer.removeListener("nomi:mcp:profiles-changed", listener)
    },
    // 助手使用情况（第 4 段）：初次读 + 变化时主进程推整份快照（每秒最多一次）。
    mcpUsage: () => ipcRenderer.invoke("nomi:capability:mcp-usage"),
    onMcpUsage: (cb: (usage: unknown) => void) => {
      const listener = (_event: unknown, usage: unknown) => cb(usage)
      ipcRenderer.on("nomi:mcp:usage-changed", listener)
      return () => ipcRenderer.removeListener("nomi:mcp:usage-changed", listener)
    },
    // 实连验证（异步）：真起一次配置里那条命令握手，用来分辨「配置里有这行字」和「还真连得上」。
    verifyMcp: (client?: string) => ipcRenderer.invoke("nomi:capability:mcp-verify", client),
    // A 模式实时桥：主进程把外部 MCP 的画布读/写/付费确认转发到这里，渲染层处理后回结果（按 id 配对）。
    // 后挂的处理器顶替先挂的（唯一调用方 registerCapabilityApplyHandler 本就先摘旧再挂新）。
    onApply: (handler: CapabilityApplyHandler) => {
      bindCapabilityApplyListener();
      capabilityApplyHandler = handler;
      ipcRenderer.send("nomi:capability:apply-ready", { ready: true });
      return () => {
        if (capabilityApplyHandler !== handler) return;
        capabilityApplyHandler = null;
        ipcRenderer.send("nomi:capability:apply-ready", { ready: false });
      };
    },
  },
  skill: {
    // 读目录的两条走 invoke：目录由 pi 的加载器给（async）。改盘的两条仍是 invokeSync，渲染层拿到 {ok,…} 不是 Promise。
    // 每条通道两侧协议必须一致（`check:skill-ipc-coverage`）。
    list: () => ipcRenderer.invoke("nomi:skill:list"),
    exportPackage: (dirName: string) => ipcRenderer.invoke("nomi:skill:export", dirName),
    importPackage: (payload: unknown) => invokeSync("nomi:skill:import", payload),
    deleteByDir: (dirName: string) => invokeSync("nomi:skill:delete", dirName),
    /** 技能盘变了（导入/删除/Agent 写完落盘）。范式与 modelCatalog.onChanged 一致。 */
    onChanged: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on("nomi:skill-library:changed", listener);
      return () => { ipcRenderer.removeListener("nomi:skill-library:changed", listener); };
    },
  },
  agentLane: {
    send: (command: LaneDesktopCommand) => ipcRenderer.invoke(LANE_IPC_CHANNELS.command, command),
    onProjection: (handler: (projection: LaneWorkspaceProjection) => void) => {
      const listener = (_event: unknown, projection: LaneWorkspaceProjection) => handler(projection);
      ipcRenderer.on(LANE_IPC_CHANNELS.projection, listener);
      return () => ipcRenderer.removeListener(LANE_IPC_CHANNELS.projection, listener);
    },
  },
  acpHost: {
    discover: () => ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.discover),
    startOrSwitch: (hostId: AcpHostId, cwd?: string, projectId?: string, resumeSessionId?: string) =>
      ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.startOrSwitch, {
        hostId,
        ...(cwd ? { cwd } : {}),
        ...(projectId ? { projectId } : {}),
        ...(resumeSessionId ? { resumeSessionId } : {}),
      }),
    authenticate: (projectId?: string) =>
      ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.authenticate, projectId ? { projectId } : undefined),
    close: () => ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.close),
    prompt: (text: string) => ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.prompt, { text }),
    cancel: () => ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.cancel),
    respondPermission: (requestId: string, optionId: string | null) =>
      ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.respondPermission, { requestId, optionId }),
    respondQuestion: (requestId: string, reply: AskUserReply | null) =>
      ipcRenderer.invoke(ACP_HOST_IPC_CHANNELS.respondQuestion, { requestId, reply }),
    onEvent: (handler: (event: AcpHostEvent) => void) => {
      const listener = (_event: unknown, event: AcpHostEvent) => handler(event);
      ipcRenderer.on(ACP_HOST_IPC_CHANNELS.event, listener);
      return () => ipcRenderer.removeListener(ACP_HOST_IPC_CHANNELS.event, listener);
    },
  },
};
