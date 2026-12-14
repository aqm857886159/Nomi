import { TIKHUB_ERROR_KINDS, type TikhubErrorKind } from "../observability/errorTaxonomy";

export type { TikhubErrorKind } from "../observability/errorTaxonomy";

/**
 * 机读 kind 标记前缀。为什么存在：Electron IPC **只序列化 Error.message**，自定义字段 `.kind`
 * 会被剥掉，而人话 message（中文 prose）里又不含 kind 词（如 "no-route"）——于是跨 IPC 后
 * 渲染层还原不出 kind，只能退化成通用「保存失败」。把 kind 做成 `[tikhub:<kind>] ` 前缀嵌进 message，
 * 就能稳定跨 IPC 还原。TikhubConnectorError 构造时加前缀，渲染层显示前用 stripTikhubErrorMarker 去掉。
 */
const MARKER_RE = /^\[tikhub:([a-z-]+)\]\s?/;

/** 给人话 message 加机读 kind 前缀（TikhubConnectorError 构造时用；单一 owner）。 */
export function formatTikhubErrorMessage(kind: TikhubErrorKind, message: string): string {
  return `[tikhub:${kind}] ${message}`;
}

/** 去掉机读前缀，只留人话（渲染层若要直接显示 message 时用）。 */
export function stripTikhubErrorMarker(message: string): string {
  return String(message || "").replace(MARKER_RE, "");
}

/**
 * 从桥抛出的错误里取 connector kind。三级兜底，跨 IPC 必中其一：
 *   ① 同进程（未过 IPC）：直读 `.kind` 字段；
 *   ② 跨 IPC：从 message 的机读前缀 `[tikhub:<kind>]` 解析（IPC 保留 message）；
 *   ③ 再兜底：从 message 里嗅 kind 词（老路径 / 边角情况）。
 * 取不到返回 null。这是**唯一**一份 kind 提取逻辑，渲染层各处失败态都调它，别各写各的。
 */
export function tikhubErrorKindOf(error: unknown): TikhubErrorKind | null {
  if (error && typeof error === "object") {
    const kind = (error as { kind?: unknown }).kind;
    if (typeof kind === "string" && (TIKHUB_ERROR_KINDS as readonly string[]).includes(kind)) {
      return kind as TikhubErrorKind;
    }
    const message = String((error as { message?: unknown }).message || "");
    const marked = message.match(MARKER_RE);
    if (marked && (TIKHUB_ERROR_KINDS as readonly string[]).includes(marked[1])) {
      return marked[1] as TikhubErrorKind;
    }
    for (const candidate of TIKHUB_ERROR_KINDS) {
      if (message.includes(candidate)) return candidate;
    }
  }
  return null;
}
