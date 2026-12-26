import { UPSTREAM_CONTEXT_WINDOWS, UPSTREAM_TEXT_MODEL_FACTS } from "./modelFacts.generated";

const CONTEXT_WINDOW_BY_EXACT_KEY = new Map<string, number | null>();
const CONTEXT_WINDOW_BY_LOWER_KEY = new Map<string, number | null>();

for (const [key, fact] of Object.entries(UPSTREAM_TEXT_MODEL_FACTS)) {
  CONTEXT_WINDOW_BY_EXACT_KEY.set(key, fact.contextWindow);
  CONTEXT_WINDOW_BY_LOWER_KEY.set(key.toLowerCase(), fact.contextWindow);
  if (fact.piModelId !== key) {
    CONTEXT_WINDOW_BY_EXACT_KEY.set(fact.piModelId, fact.contextWindow);
    CONTEXT_WINDOW_BY_LOWER_KEY.set(fact.piModelId.toLowerCase(), fact.contextWindow);
  }
}

for (const [key, fact] of Object.entries(UPSTREAM_CONTEXT_WINDOWS)) {
  CONTEXT_WINDOW_BY_EXACT_KEY.set(key, fact.contextWindow);
  CONTEXT_WINDOW_BY_LOWER_KEY.set(key.toLowerCase(), fact.contextWindow);
}

/** 按模型键取生成真源里的官方上下文窗口。表里没有、或为 `null`（诚实未知）→ `undefined`。 */
export function officialModelContextWindow(modelKey: string | undefined): number | undefined {
  const trimmed = modelKey?.trim();
  if (!trimmed) return undefined;
  const value = CONTEXT_WINDOW_BY_EXACT_KEY.has(trimmed)
    ? CONTEXT_WINDOW_BY_EXACT_KEY.get(trimmed)
    : CONTEXT_WINDOW_BY_LOWER_KEY.get(trimmed.toLowerCase());
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * 模型上下文窗口：**一个** owner。
 *
 * 供应商报的有效 `meta.contextWindow` 永远赢；无效或缺失时从单一生成真源
 * `modelFacts.generated.ts`（`UPSTREAM_TEXT_MODEL_FACTS` + `UPSTREAM_CONTEXT_WINDOWS`）
 * 按模型键查找。两处都没有或标记为 `null` 时返回 `undefined`——**不给默认值**，
 * 一个编出来的 200K 会让上下文环画出用户没法核对的百分比，而 `undefined` 至少诚实地说「不知道」。
 * （运行时自己的兜底 `contextWindow ?? 128_000` 留在 pi 侧，那是「请求要带个数」，
 * 不是「告诉用户这个模型有多大」，两件事不共用一个值。）
 */
export function modelContextWindow(meta: unknown, modelKey?: string): number | undefined {
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    const value = (meta as Record<string, unknown>).contextWindow;
    if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  }
  return officialModelContextWindow(modelKey);
}
