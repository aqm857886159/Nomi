// 渲染层画布事件 → 单写者日志仓库(harness S5-a)。
// 渲染层只缓冲与投递;seq/ts/redact/截断/分段全部在 appendEvents 单点完成(§1.2 写路径唯一)。
import { ipcMain } from "electron";
import { assertTrustedSender } from "../ipcSenderGuard";
import { appendEvents, readEvents, readLegacyUploadReceipts, readRecoveryTail } from "./eventLogRepository";
import type { NewNomiEvent } from "./types";
import { deriveGenerationEtaStats } from "./generationEtaStats";

export function registerEventsIpc(): void {
  ipcMain.handle("nomi:events:append", async (event, payload: { projectId?: string; events?: unknown }) => {
    assertTrustedSender(event);
    const projectId = String(payload?.projectId || "");
    const events = Array.isArray(payload?.events) ? (payload.events as NewNomiEvent[]) : [];
    const written = appendEvents(projectId, events);
    // lastSeq 回传:渲染层据此维护 lastAppliedSeq(写进项目快照,hydrate 时重放 seq 之后的尾巴)
    return { ok: true, count: written.length, lastSeq: written.length ? written[written.length - 1].seq : 0 };
  });

  // S5-b-1:重开项目时接回画布的尾巴。哪几条能用在主进程判完,渲染层拿到就重放,不再自己挑。
  ipcMain.handle("nomi:events:recovery-tail", async (event, payload: { projectId?: string; afterSeq?: number }) => {
    assertTrustedSender(event);
    return readRecoveryTail(String(payload?.projectId || ""), Number(payload?.afterSeq) || 0);
  });

  ipcMain.handle("nomi:events:legacy-upload-receipts", (event, payload: { projectId: string; afterSeq: number }) => {
    assertTrustedSender(event);
    return readLegacyUploadReceipts(payload?.projectId, payload?.afterSeq);
  });

  // ETA 读口只回按 vendor/model/kind 聚合后的数字，不把原始提示词或 URL 带进 renderer。
  // 异步通道（handle）：渲染层发卡前 await 它，不再用同步 IPC 把渲染层钉在主进程上。
  ipcMain.handle("nomi:events:generation-eta-stats", async (event, payload: { projectId?: string }) => {
    assertTrustedSender(event);
    const projectId = String(payload?.projectId || "");
    return { ok: true, stats: deriveGenerationEtaStats(readEvents(projectId)) };
  });
}
