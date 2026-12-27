// 「失败后再发一次」这一问的两端形状：出口报意图和身份，主进程回它的判定（问 / 拒 / 照常发）。

/**
 * `production`：这个节点绑着的那一镜在哪个制作 Run（只是身份，作业和状态主进程自己读）；任务中心没有节点时带 `jobId`。
 * `resultUnknown`：出口看到的失败说结果不明——只能把卡上的话往更谨慎那边推，不能免掉问人。
 */
export type CanvasResendDecidePayload = {
  projectId: string;
  nodeId?: string;
  resend: boolean;
  initiator: string;
  resultUnknown?: boolean;
  production?: { runId: string; jobId?: string };
};

/**
 * 主进程这一刻读到的这个节点没收尾的那几笔（和 canvas-open-runs 同一形状）：渲染层只拿来写这一笔自己的运行记录，不当许可。
 * `runRecordId` = 渲染层那一次的运行记录号（`runId` 由它派生，canvasRunIdFor）；`startedAt` = 这一笔建起来的时刻（毫秒）。
 * 身份跟着走：渲染层按这个号写记录（没有就补一条），显示从记录算；不拿节点上最新那条去猜是哪一笔。
 */
export type CanvasOpenRunEntry = { runId: string; runRecordId: string; startedAt: number; jobId?: string; reason: "in_flight" | "needs_reconcile"; hasTaskId: boolean; nodeId: string };

/** Outstanding paid results block batch selection without implying an active task or a release right. */
export type CanvasAdmission = CanvasOpenRunEntry | (Omit<CanvasOpenRunEntry, "reason" | "jobId"> & {
  reason: "unretrieved";
  jobId: string;
});

/** 停止等待仍可取回。只有用户在待取回卡明确标记失败，才带上对应节点和任务号。 */
export type CanvasReleasePayload = {
  projectId: string;
  runRecordId: string;
  dismiss?: { nodeId: string; taskId: string };
};

export type CanvasResendDecision =
  | { action: "send" }
  | { action: "refuse"; code: "node_generation_in_flight"; reason?: "resend_confirmation_required" }
  /**
   * 问人；人确认后只放行 `release` 列出的那几笔、带着号去提交。
   * `open` 只供同步节点显示：渲染层不许拿它算放行或要不要再问（放行只认号和 `release`）。
   */
  | { action: "ask"; decisionId: string; resultUnknown: boolean; /** True only when an existing order still has a providerTaskId and can be retrieved for free. */ unretrieved?: boolean; release: Array<{ runId: string; jobId: string }>; readonly open: ReadonlyArray<Readonly<CanvasOpenRunEntry>> };
