import { z } from "zod";
import { metasoGet, type MetasoReadOptions } from "./metasoVendor";

const envelope = z.object({
  error: z.object({ type: z.string(), code: z.string().optional(), message: z.string(), http_code: z.union([z.string(), z.number().int()]) }),
  request_id: z.string().optional(),
});
export function parseMetasoErrorEnvelope(body: unknown) {
  const parsed = envelope.safeParse(body);
  return parsed.success ? parsed.data : null;
}

const amount = z.number().finite().nonnegative();
const count = amount.int();
const identifier = z.union([z.string().min(1), count.safe()]);
const taskUsage = z.object({
  task_id: identifier,
  usage: z.object({ total_seconds: amount.optional(), input_seconds: amount, output_seconds: amount, input_image_count: count }),
  credits: z.object({ input: amount, output: amount, total: amount }),
  context_ir: z.object({ count, credits: amount }).optional(),
  total_credits: amount,
});

export async function fetchMetasoTaskUsage(options: MetasoReadOptions & { taskId: string }) {
  const id = z.string().trim().regex(/^[\w-]+$/).parse(options.taskId);
  const result = taskUsage.safeParse(await metasoGet(options, `/api/minimax/v2/query/video_generation/${id}/usage`));
  if (!result.success || String(result.data.task_id) !== id) return null;
  const { credits, context_ir, total_credits } = result.data;
  if (Math.abs(credits.input + credits.output - credits.total) > 1e-8 ||
      Math.abs(credits.total + (context_ir?.credits ?? 0) - total_credits) > 1e-8) return null;
  return result.data;
}

const transactions = z.object({
  items: z.array(z.object({
    id: identifier, taskId: identifier.nullish(), type: z.string(), amount: z.number().finite(),
    inputAmount: amount.optional(), outputAmount: amount.optional(), reason: z.string().optional(),
    lectureVideo: z.boolean().optional(), lectureAmount: z.number().finite().optional(), lectureBalanceAfter: amount.optional(),
    balanceAfter: amount.optional(), creditType: z.string().optional(), createTime: z.string().optional(),
  }).passthrough()),
  total: count,
});

export async function fetchMetasoCreditTransactions(options: MetasoReadOptions & { pageNum?: number; pageSize?: number }) {
  const page_num = z.number().int().positive().default(1).parse(options.pageNum);
  const page_size = Math.max(1, Math.min(100, z.number().int().default(20).parse(options.pageSize)));
  return transactions.parse(await metasoGet(options, "/api/minimax/v2/credits/transactions", { page_num, page_size }));
}
