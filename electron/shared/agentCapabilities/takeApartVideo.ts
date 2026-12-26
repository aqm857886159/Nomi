import { z } from "zod";

import type { CapabilityContract } from "./capabilityContract";

/**
 * `video.take-apart`——助手替人按「拆成镜头表」那一下（nomi-collab 单子：照着一条片子拍自己的）。
 *
 * 走的就是界面上那条路（渲染端 `deconstructToShotTable`）：同一张表、同一道钱闸。短片直接拆，
 * 超过 `DECONSTRUCT_ASK_ABOVE_CALLS` 次调用先弹报价卡、等他点头；这里不另判一次。
 */
export const takeApartVideoInputSchema = z.object({
  nodeId: z.string().trim().min(1).max(200).describe("The film's node id on the canvas, as look_at_canvas gives it."),
}).strict();

/** 拆到哪一步。`preparing` = 找切点 / 等他看报价；`reading` = 一镜一镜读画面和对白。 */
export const TAKE_APART_STAGES = ["preparing", "reading", "ready", "failed", "interrupted", "cancelled"] as const;

export const takeApartVideoStateSchema = z.object({
  /** 拆解表是画布上的哪个节点；点名的不是一条片子时没有。 */
  tableNodeId: z.string().optional(),
  stage: z.enum(TAKE_APART_STAGES),
  shots: z.number().int().nonnegative(),
  /** 没读出画面的有几镜。 */
  unreadShots: z.number().int().nonnegative(),
  /** 进行中的那句细话，或没成的原因；和表上显示的是同一句。 */
  detail: z.string().optional(),
}).strict();

type TakeApartVideoInput = z.infer<typeof takeApartVideoInputSchema>;
export type TakeApartVideoState = z.infer<typeof takeApartVideoStateSchema>;

/** 主进程问渲染端：起一次 / 只看看 / 停下。一次调用只起一次，别的都是「看看」，所以拆失败不会被轮询悄悄重来。 */
export const TAKE_APART_VIDEO_OP = "shot-table.take-apart";
export const TAKE_APART_ACTIONS = ["start", "look", "stop"] as const;
export type TakeApartAction = (typeof TAKE_APART_ACTIONS)[number];

export const TAKE_APART_VIDEO_CAPABILITY = {
  id: "video.take-apart",
  version: 1,
  aliases: { pi: "take_apart_video", method: "nomi_take_apart_video" },
  inputSchema: takeApartVideoInputSchema,
  outputSchema: takeApartVideoStateSchema,
  effect: "reversible_write",
  effectClass: "reversible_local",
  execution: { port: "canvas", availability: "renderer_required" },
  exposure: "internal_only",
  requiredScope: "canvas:write",
  targetKind: "project",
} as const satisfies CapabilityContract<TakeApartVideoInput, TakeApartVideoState>;
