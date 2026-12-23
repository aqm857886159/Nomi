// 浏览器「提取提示词」的主进程那一端（2026-10-27，设计卡 docs/plan/2026-10-27-browser-extract-grant.md）。
//
// 一次提取只认一个主进程 Run。报价、确认和读图共用已解析的模型身份。
// **每次都问**：页内图片上的「提取」是注入在远端网页里的按钮，网页自己就能伪造那一下点击，
// 所以「点了就算确认」在这个入口上不成立。卡写清来源页（主进程拿到的真实地址）、哪张图、哪个读图模型。
// 工具栏的「截图提取」也经这里：两个入口一条规则。
//
// 同一时刻只挂一张提取卡：卡开着时再来的请求直接回 busy（不排队、不弹第二张），网页刷不出一叠卡。
import { randomUUID } from "node:crypto";
import { ipcMain } from "electron";
import { assertTrustedSender } from "../../ipcSenderGuard";
import { claimAppTask } from "../../productionRun/appSpendDecision";
import { SubmissionDeclinedError } from "../../productionRun/submissionIntent";
import type { RunTaskFn } from "../../capabilityCore/core";
import { findExecutableModel } from "../../catalog/executableModel";
import { runTaskIpcGuard } from "../../tasks/taskIpcGuard";
import { logWarn } from "../../logging/logger";
import { registerBrowserPromptExtractionSettingsIpc } from "../settings/browserPromptExtractionSettings";
import {
  encodePromptExtractionSubject,
  promptExtractionSubjectOf,
  type BrowserPromptExtractionMode,
  type BrowserPromptExtractionRunOutcome,
  type BrowserPromptExtractionRunRequest,
} from "../../shared/contracts/browserPromptExtraction";

type RunTask = RunTaskFn;
type RuntimeLoader = () => Promise<{ runTask: RunTask }>;

/** 两种提取方式的读图参数（原写在渲染层，挪过来后只在这一处定；报价与真实调用用同一份）。 */
const EXTRACTION_PARAMETERS: Record<BrowserPromptExtractionMode, { temperature: number; maxTokens: number }> = {
  replicate: { temperature: 0.35, maxTokens: 1600 },
  style: { temperature: 0.2, maxTokens: 1800 },
};

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** 窄 payload：缺模型、缺指令、缺图一律整次拒（这几样渲染层在发起前就该备齐）。 */
function parseBrowserPromptExtractionRunRequest(payload: unknown): BrowserPromptExtractionRunRequest {
  const raw = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const request: BrowserPromptExtractionRunRequest = {
    vendor: str(raw.vendor),
    modelKey: str(raw.modelKey),
    prompt: typeof raw.prompt === "string" ? raw.prompt : "",
    imageUrl: str(raw.imageUrl),
    mode: raw.mode === "style" ? "style" : "replicate",
    projectId: str(raw.projectId) || null,
    pageUrl: str(raw.pageUrl),
    imageSourceUrl: str(raw.imageSourceUrl),
  };
  if (!request.vendor || !request.modelKey || !request.prompt.trim() || !request.imageUrl) {
    throw new Error("browser prompt extraction request is invalid");
  }
  return request;
}

let confirming = false;

async function runBrowserPromptExtraction(
  request: BrowserPromptExtractionRunRequest,
  runTask: RunTask,
): Promise<BrowserPromptExtractionRunOutcome> {
  const nodeId = `browser-prompt-extraction-${randomUUID()}`;
  const parameters: Record<string, unknown> = {
    modelKey: request.modelKey,
    referenceImages: [request.imageUrl],
    ...EXTRACTION_PARAMETERS[request.mode],
    ...(request.projectId ? { projectId: request.projectId } : {}),
  };
  return runTaskIpcGuard({ request: { extras: { ...parameters, nodeId } } }, async (): Promise<BrowserPromptExtractionRunOutcome> => {
    if (confirming) {
      logWarn("browser", "prompt-extraction.busy", { mode: request.mode });
      return { outcome: "busy" };
    }
    confirming = true;
    let asking = true;
    try {
      const executable = findExecutableModel(request.vendor, request.modelKey, "text");
      const task = claimAppTask(nodeId, {
        vendor: executable.vendor.key, model: executable.model.modelKey, kind: "image_to_prompt",
        prompt: request.prompt, params: parameters,
        source: { kind: "browser", subject: encodePromptExtractionSubject(promptExtractionSubjectOf(request)),
          ...(request.projectId ? { projectId: request.projectId } : {}) },
      });
      const result = await task.submit((payload, admission, options) => {
        // The card closed. A later request may ask while this upload is still in flight.
        asking = confirming = false;
        return runTask(payload, admission, options);
      });
      return { outcome: "done", result };
    } catch (error) {
      if (error instanceof SubmissionDeclinedError) return { outcome: "not-confirmed" };
      throw error;
    } finally {
      if (asking) confirming = false;
    }
  });
}

/**
 * 浏览器「提取提示词」在主进程的两扇门一起注册：模板设置读写（settings 模块，浮层窗也能调）+ 整次提取（本模块）。
 * 整次提取这扇只认 Nomi 主窗口的主帧：浏览视图里的网页、子帧、浮层窗都调不到。
 */
export function registerBrowserPromptExtractionIpc(loadRuntimeModule: RuntimeLoader): void {
  registerBrowserPromptExtractionSettingsIpc();
  ipcMain.handle("browser:prompt-extraction:run", async (event, payload) => {
    assertTrustedSender(event);
    const request = parseBrowserPromptExtractionRunRequest(payload);
    const { runTask } = await loadRuntimeModule();
    return runBrowserPromptExtraction(request, runTask);
  });
}
