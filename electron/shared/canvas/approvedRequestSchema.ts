import { z } from "zod";

// 点头与「交」过线时的形状检查（主进程收渲染层的载荷）。规则在 `approvedRequest.ts`，这里只管字段在不在、是不是那个类型。

/** 一份要发给模型的请求：种类、提示词、`extras`；别的字段原样留着，由运行时认。 */
export const sendableRequestSchema = z.object({
  kind: z.string().min(1),
  prompt: z.string(),
  extras: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

export const canvasQuoteSchema = z.object({
  projectId: z.string().trim().min(1),
  rows: z.array(z.object({
    checkQuoteId: z.string().min(1).optional(),
    nodeId: z.string().trim().min(1).optional(),
    request: z.object({
      vendorKey: z.string().trim().min(1),
      request: sendableRequestSchema,
      spokenSeconds: z.number().positive().finite().optional(),
    }).strict().nullable(),
  }).strict()).min(1).max(500),
}).strict();

export const approvedRequestSchema = z.object({
  requests: z.tuple([sendableRequestSchema]).rest(sendableRequestSchema),
  awaits: z.array(z.object({ token: z.string().min(1), from: z.string().min(1), gives: z.enum(["media", "frame", "words"]) }).strict()),
}).strict();

export const approvedFillSchema = z.object({
  request: z.number().int().nonnegative(),
  values: z.record(z.string(), z.string()),
}).strict();
