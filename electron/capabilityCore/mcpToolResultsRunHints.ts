import type { ProductionRunStopReason } from "../productionRun/productionRunTypes";
function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** run 状态 → 人话 + 下一步动作（状态机 productionRunState.ts 的对外翻译，缺省透传原状态）。 */
export const RUN_STATUS_HINT: Record<string, { zh: string; en: string; nextZh: string; nextEn: string; action: string }> = {
  draft: {
    zh: "草稿",
    en: "draft",
    nextZh: "下一步：定创意方向（尚未花费）",
    nextEn: "Next: pick a creative direction (nothing spent yet)",
    action: "pick_direction",
  },
  awaiting_direction: {
    zh: "等你定方向",
    en: "awaiting direction",
    nextZh: "下一步：在对话里选一个创意方向",
    nextEn: "Next: choose a creative direction in the conversation",
    action: "pick_direction",
  },
  awaiting_script_review: {
    zh: "剧本等你审阅",
    en: "script awaiting review",
    nextZh: "下一步：审阅剧本；批准后才会拟分镜",
    nextEn: "Next: review the script; the storyboard is drafted only after approval",
    action: "review_script",
  },
  awaiting_storyboard_review: {
    zh: "分镜等你审阅",
    en: "storyboard awaiting review",
    nextZh: "下一步：审阅分镜；确认后才会生成制作合同",
    nextEn: "Next: review the storyboard; the contract is created after you confirm",
    action: "review_storyboard",
  },
  awaiting_contract: {
    zh: "等待批准预算",
    en: "awaiting budget approval",
    nextZh: "下一步：批准制作合同后才会开始付费生成",
    nextEn: "Next: approve the production contract before any paid generation",
    action: "approve_contract",
  },
  ready: {
    zh: "已就绪",
    en: "ready",
    nextZh: "合同已批准，生成即将开始",
    nextEn: "Contract approved; generation starts shortly",
    action: "watch_or_pause",
  },
  running: {
    zh: "制作进行中",
    en: "running",
    nextZh: "可随时说「先停一下」暂停",
    nextEn: 'Say "pause" anytime to pause the run',
    action: "watch_or_pause",
  },
  pausing: {
    zh: "正在暂停",
    en: "pausing",
    nextZh: "正在安全停下，已提交的镜头会先收尾",
    nextEn: "Stopping safely; in-flight shots will settle first",
    action: "wait",
  },
  paused: {
    zh: "已暂停",
    en: "paused",
    nextZh: "已提交的花费不退但产物保留；未提交的不再花钱。可继续或取消",
    nextEn: "Submitted spend is not refundable but its output is kept; nothing new will be charged. Resume or cancel",
    action: "resume_or_cancel",
  },
  awaiting_rough_cut_review: {
    zh: "粗剪等你审阅",
    en: "rough cut awaiting review",
    nextZh: "下一步：在 Nomi 里过一遍粗剪",
    nextEn: "Next: review the rough cut in Nomi",
    action: "review_rough_cut",
  },
  needs_attention: {
    zh: "需要处理",
    en: "needs attention",
    nextZh: "有任务卡住了，看错误详情选恢复动作",
    nextEn: "A job is stuck; check the error details for recovery actions",
    action: "recover",
  },
  completed: {
    zh: "已完成",
    en: "completed",
    nextZh: "产物已保存到项目，可在 Nomi 里查看",
    nextEn: "Artifacts are saved to the project; open them in Nomi",
    action: "open_in_nomi",
  },
  cancelled: {
    zh: "已取消",
    en: "cancelled",
    nextZh: "未提交的任务不计费",
    nextEn: "Unsubmitted jobs are not charged",
    action: "none",
  },
};

/**
 * 停着的 Run **为什么停**（Run 在停下那一刻记下的事实，投影里的 `stopReason`）→ 给 Agent 转述的人话与下一步。
 * 以前 needs_attention 一律说「有任务卡住了」，Agent 没法告诉用户是失败、要他再确认一次还是重启后要核对。
 * 穷尽：多一种停下原因而这里没表态，类型检查当场红。
 */
export const STOP_REASON_HINT: Record<
  ProductionRunStopReason | "unknown",
  { zh: string; en: string; nextZh: string; nextEn: string; action: string }
> = {
  consent_expired: {
    zh: "需要用户再确认一次",
    en: "needs the user to confirm again",
    nextZh:
      "批过的镜头还没开拍，离用户上一次确认已经太久了；请用户在 Nomi 里点一下「继续」，那一下就是确认（你替不了他）",
    nextEn:
      "The approved shots have not started and the user's last confirmation is too old; ask the user to click Continue in Nomi — that click is the confirmation, you cannot give it for them",
    action: "ask_user_to_continue",
  },
  // 按镜头算（#1139 B1）：这里是没有逐镜事实时的兜底，只说「没放上的那几镜没发」；有逐镜事实时见 landingHint。
  landing_failed: {
    zh: "有镜头没放到画布上",
    en: "some shots were not placed on the canvas",
    nextZh:
      "没放到画布上的那几镜没有发出生成请求，已放上的照常生成。请用户在 Nomi 里打开这个项目，再点一下「继续」，只会重试没发出的那几镜",
    nextEn:
      "The shots that were not placed on the canvas were not sent; the placed ones run as usual. Ask the user to open this project in Nomi and click Continue — only the unsent shots are retried",
    action: "ask_user_to_open_project_and_continue",
  },
  failed: {
    zh: "有镜头没生成成功",
    en: "a shot failed",
    nextZh: "有镜头没生成成功，这一批停下了。可以在 Nomi 画布上重做那一镜，或取消这次制作",
    nextEn: "A shot failed, so the batch stopped. Redo that shot on the Nomi canvas, or cancel the run",
    action: "rework_or_cancel",
  },
  user_paused: {
    zh: "用户暂停了",
    en: "paused by the user",
    nextZh: "已提交的花费不退但产物保留；未提交的不再花钱。可继续或取消",
    nextEn: "Submitted spend is not refundable but its output is kept; nothing new will be charged. Resume or cancel",
    action: "resume_or_cancel",
  },
  user_cancelled: {
    zh: "用户取消了",
    en: "cancelled by the user",
    nextZh: "未提交的任务不计费",
    nextEn: "Unsubmitted jobs are not charged",
    action: "none",
  },
  restart_recovery: {
    zh: "重启后待核对",
    en: "waiting for a post-restart check",
    nextZh: "Nomi 重启后要先核对之前在跑的任务，看错误详情选恢复动作",
    nextEn: "After a restart Nomi must verify the jobs that were running; check the error details for recovery actions",
    action: "recover",
  },
  unknown: {
    zh: "已停（上一版没记原因）",
    en: "stopped (reason not recorded by an older version)",
    nextZh: "这次制作是上一版停下的，没有记下原因；看错误详情选恢复动作，或取消",
    nextEn:
      "An older version stopped this run without recording why; check the error details for recovery actions, or cancel",
    action: "recover",
  },
};

type LandingRef = { index?: unknown; title?: unknown };

/** 停在 landing_failed 的 Run：按投影里的逐镜事实说（一镜都没发出时才说「这次没有发出生成请求」）。 */
export function landingHint(value: Record<string, unknown>): (typeof STOP_REASON_HINT)["landing_failed"] | null {
  const landing = rec(value.landing);
  const sent = Array.isArray(landing.sent) ? (landing.sent as LandingRef[]) : null;
  const notPlaced = Array.isArray(landing.notPlaced) ? (landing.notPlaced as LandingRef[]) : null;
  if (!sent || !notPlaced) return null;
  const removed = Array.isArray(landing.removed) ? (landing.removed as LandingRef[]) : [];
  const label = (ref: LandingRef, en: boolean) =>
    typeof ref.title === "string" && ref.title
      ? en
        ? `"${ref.title}"`
        : `「${ref.title}」`
      : en
        ? `shot ${String(ref.index ?? "?")}`
        : `第 ${String(ref.index ?? "?")} 镜`;
  const list = (refs: LandingRef[], en: boolean) => refs.map((ref) => label(ref, en)).join(en ? ", " : "、");
  // 剩下没发的镜节点都被用户删掉了：制作流程不再派它们，「继续」也不会——如实说，别让 Agent 叫用户去点一个没用的继续。
  if (sent.length === 0 && notPlaced.length === 0 && removed.length > 0) {
    return {
      ...STOP_REASON_HINT.landing_failed,
      zh: "没发出的镜头节点已从画布上删掉",
      en: "the unsent shots were deleted from the canvas",
      nextZh: `没有发出、节点也已从画布上删掉：${list(removed, false)}。这一批不会再生成它们；要生成请用户在画布上直接生成那一镜`,
      nextEn: `Not sent and deleted from the canvas: ${list(removed, true)}. This batch will not generate them; ask the user to generate that shot directly on the canvas`,
      action: "ask_user_to_generate_on_canvas",
    };
  }
  if (sent.length === 0) {
    return {
      ...STOP_REASON_HINT.landing_failed,
      zh: "没放到画布上",
      en: "not placed on the canvas",
      nextZh: "没放到画布上，这次没有发出生成请求。请用户在 Nomi 里打开这个项目，再点一下「继续」重试",
      nextEn:
        "Not placed on the canvas, so no generation request was sent. Ask the user to open this project in Nomi and click Continue to retry",
    };
  }
  return {
    ...STOP_REASON_HINT.landing_failed,
    zh: `发出 ${sent.length} 镜，${notPlaced.length} 镜没放到画布上`,
    en: `${sent.length} sent, ${notPlaced.length} not placed on the canvas`,
    nextZh: `已放到画布并发出：${list(sent, false)}。没放到画布上、没有发出：${list(notPlaced, false)}。请用户在 Nomi 里打开这个项目，再点一下「继续」，只会重试没发出的这几镜`,
    nextEn: `Placed and sent: ${list(sent, true)}. Not placed on the canvas and not sent: ${list(notPlaced, true)}. Ask the user to open this project in Nomi and click Continue — only these unsent shots are retried`,
  };
}

/** 投影里的停下原因（productionRunProjections 只透出 runStopReason 读到的那一格）。不认识的词当作没给。 */
export function stopReasonOf(value: Record<string, unknown>): ProductionRunStopReason | "unknown" | null {
  const raw = value.stopReason;
  return typeof raw === "string" && Object.prototype.hasOwnProperty.call(STOP_REASON_HINT, raw)
    ? (raw as ProductionRunStopReason | "unknown")
    : null;
}
/**
 * 历史遗留的坏 Run：`draft` 且一个阶段一道门都没有——起草时用的 playbook 没实现，流水线一格都没
 * 建起来（2026-08-18 已在 repository 层堵死，见 productionPlaybooks.ts；盘上已有的仍读得到）。
 * 它永远不会自己往前走，所以转述必须说实话：不能再按 draft 的默认提示叫 agent 去「定创意方向」
 * ——根本没有方向门可定，那只会让它空转。
 */
export function stalledDraftHint(value: Record<string, unknown>): (typeof RUN_STATUS_HINT)[string] | null {
  if (str(value.status) !== "draft") return null;
  const gates = Array.isArray(value.gates) ? value.gates : [];
  const stages = Array.isArray(value.stages) ? value.stages : [];
  if (gates.length > 0 || stages.length > 0) return null;
  return {
    zh: "起不来的草稿",
    en: "stalled draft",
    nextZh:
      "这个制作没建起任何阶段（起草时用的 playbook 未实现），不会自己往前走。用 nomi_run_control（action=cancel）取消它，再用受支持的 playbook 重新发起。",
    nextEn:
      "This run has no stages (its playbook was never implemented), so it will never progress. Cancel it with nomi_run_control (action=cancel), then start again with a supported playbook.",
    action: "cancel_run",
  };
}

