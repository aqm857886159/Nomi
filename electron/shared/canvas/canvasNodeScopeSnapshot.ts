/**
 * 画布单镜语义范围快照的唯一跨进程纯函数（渲染层派发起点与主进程 `beforeSend` 守卫共核）。
 *
 * 只包含影响生成意图与参考范围的语义字段（kind / prompt / contentJson / references / 去除 UI 运行态戳后的 meta / 入边），
 * 并保证内存对象与 `JSON.parse(JSON.stringify(...))` 落盘回读产生逐字节一致的规范串。
 * 不 import Electron / React / fs / i18n，遵循 `electron/shared/canvas/` 约定。
 */

import { z } from "zod";

/** Autosave and dispatch share the renderer's capture order, independent of disk revision. */
export type CanvasScopeStamp = Readonly<{ epoch: string; seq: number }>;
export const canvasScopeStampSchema = z.object({
  epoch: z.string().min(1),
  seq: z.int().nonnegative(),
});

export function readCanvasScopeStampFromRecord(
  record: { payload?: unknown } | null | undefined,
): CanvasScopeStamp | null {
  const stamp = (record?.payload as { generationCanvasScopeStamp?: unknown } | null)?.generationCanvasScopeStamp;
  return canvasScopeStampSchema.safeParse(stamp).data ?? null;
}

export type CanvasNodeScopeRead =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "missing" }>
  | Readonly<{ status: "present"; snapshot: string }>;

export type CanvasScopeGraphInput = Readonly<{
  nodes?: readonly unknown[];
  edges?: readonly unknown[];
}>;

export const MODE_SWITCH_NOTICE_META_KEY = "modeSwitchNotice";
export const NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY = "narrowedModeGuidanceDismissed";

/** Nomi UI 自写运行态戳与界面提示记号：不属于用户生成意图，进入快照、约价与生成请求前统一剥离。 */
export const UI_RUNTIME_META_KEYS = [
  "resultStackOpen",
  "resultStackSide",
  "previewHeight",
  "userResized",
  "intrinsicWidth",
  "intrinsicHeight",
  "refSnapshot",
  MODE_SWITCH_NOTICE_META_KEY,
  NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY,
] as const;

function canonicalScopeJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalScopeJson(item))).join(",")}]`;
  }
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined && typeof child !== "function" && typeof child !== "symbol")
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalScopeJson(child)}`)
      .join(",")}}`;
  }
  return "null";
}

function incomingEdgesOf(edges: readonly unknown[] | undefined, nodeId: string) {
  if (!Array.isArray(edges)) return [];
  return edges
    .filter((edge) => edge && typeof edge === "object" && (edge as { target?: unknown }).target === nodeId)
    .map((edge) => {
      const recordEdge = edge as Record<string, unknown>;
      return {
        source: recordEdge.source ?? null,
        target: recordEdge.target ?? null,
        mode: recordEdge.mode ?? null,
        targetParamKey: recordEdge.targetParamKey ?? null,
        order: recordEdge.order ?? null,
        sourceHandle: recordEdge.sourceHandle ?? null,
        targetHandle: recordEdge.targetHandle ?? null,
      };
    })
    .sort((left, right) => {
      const a = canonicalScopeJson(left);
      const b = canonicalScopeJson(right);
      return a < b ? -1 : a > b ? 1 : 0;
    });
}

export function stripUiRuntimeMeta(meta: unknown): Record<string, unknown> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const copy = { ...(meta as Record<string, unknown>) };
  for (const key of UI_RUNTIME_META_KEYS) delete copy[key];
  return copy;
}

/** 从画布节点与边集合读取单镜语义范围快照（区分图不可用 / 节点缺失 / 节点存在）。 */
export function readCanvasNodeScopeFromGraph(
  graph: CanvasScopeGraphInput | null | undefined,
  nodeId: string,
): CanvasNodeScopeRead {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : null;
  if (!nodes) return { status: "unavailable" };
  const target = nodes.find(
    (node) => node && typeof node === "object" && (node as { id?: unknown }).id === nodeId,
  ) as Record<string, unknown> | undefined;
  if (!target) return { status: "missing" };
  return {
    status: "present",
    snapshot: canonicalScopeJson({
      kind: target.kind ?? null,
      prompt: target.prompt ?? null,
      contentJson: target.contentJson ?? null,
      references: target.references ?? [],
      meta: stripUiRuntimeMeta(target.meta),
      edges: incomingEdgesOf(graph?.edges, nodeId),
    }),
  };
}

/** 便捷读取：节点存在时返回规范语义快照串，否则返回 null。 */
export function semanticCanvasNodeSnapshotFromGraph(
  graph: CanvasScopeGraphInput | null | undefined,
  nodeId: string,
): string | null {
  const read = readCanvasNodeScopeFromGraph(graph, nodeId);
  return read.status === "present" ? read.snapshot : null;
}

/** 从磁盘项目记录读取单镜语义范围快照。 */
export function readCanvasNodeScopeFromRecord(
  record: { payload?: unknown } | null | undefined,
  nodeId: string,
): CanvasNodeScopeRead {
  const canvas = (record?.payload as { generationCanvas?: CanvasScopeGraphInput } | undefined)?.generationCanvas;
  return readCanvasNodeScopeFromGraph(canvas, nodeId);
}
