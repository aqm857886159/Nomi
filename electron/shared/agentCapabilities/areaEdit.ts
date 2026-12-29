import { z } from "zod";
import type { GenerationRunOutcome } from "../agentLane/generateUserDecision";

/** 「改成什么」那句话最长多少字：图上的写字框和助手写的是同一个上限。 */
export const MAX_AREA_CHANGE_CHARACTERS = 2_000;

const fraction = z.number().min(0).max(1);

/** 创作者在图上画的那个框：左上右下，按图的宽高算 0–1。 */
export const areaBoxSchema = z.object({
  left: fraction.describe("Left 0-1."),
  top: fraction.describe("Top 0-1."),
  right: fraction.describe("Right 0-1."),
  bottom: fraction.describe("Bottom 0-1."),
}).strict().describe("0-1 box.");
export type AreaBox = z.infer<typeof areaBoxSchema>;

/** 助手替他「只改一块」：哪张卡、改成什么。框只认他自己画的那个——助手看不见画布上的图，给它一格框就是叫它猜着花钱。 */
export const areaChangeSchema = z.string().trim().min(1).max(MAX_AREA_CHANGE_CHARACTERS);
export const areaEditSchema = z.object({ nodeId: z.string().trim().min(1).max(160), change: areaChangeSchema }).strict();
export type AreaEdit = z.infer<typeof areaEditSchema>;

/** 他正开着「改一块」的那张图：框在哪、写到哪。读画布时原样给助手。 */
export const boxedAreaSchema = z.object({ box: areaBoxSchema, change: z.string().max(MAX_AREA_CHANGE_CHARACTERS) }).strict();
export type BoxedArea = z.infer<typeof boxedAreaSchema>;

/** 主进程请窗口去问创作者 / 收回这一问。 */
export const AREA_EDIT_OP = "canvas.edit-area";
export const AREA_EDIT_WITHDRAW_OP = "canvas.edit-area.withdraw";

/** 还没问创作者就做不了的几种情形：都没发出去、没花钱。 */
export const AREA_EDIT_REFUSALS = ["no-node", "no-picture", "no-box", "no-model", "too-large", "too-small", "busy"] as const;
export type AreaEditRefusal = (typeof AREA_EDIT_REFUSALS)[number];

/** 窗口的答复：做不了（为什么），或者创作者答完了。 */
export type AreaEditReply =
  | Readonly<{ status: "refused"; reason: AreaEditRefusal }>
  | Readonly<{ status: "decided"; decision: GenerationRunOutcome }>;
