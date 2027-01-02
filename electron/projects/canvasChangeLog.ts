// 项目关着时直接改盘的画布，也要写进日志：上次断开留下的尾巴里可能有整张画布，重开时会把盘上这一改整个盖掉。
// 只记这一改前后差的那几处，接在尾巴后面；存盘位置不动，已经在盘上的再放一遍结果不变。
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { appendEvents } from "../events/eventLogRepository";
import { disambiguateSnapshotEdges } from "../shared/canvas/canvasEdgeIds";
import type { ProjectRecord } from "./repository";

type Item = Record<string, unknown> & { id: string };
type Event = { type: `canvas.${string}`; payload: Record<string, unknown> };

const canvasOf = (record: ProjectRecord): Record<string, unknown> =>
  ((record.payload as { generationCanvas?: Record<string, unknown> } | undefined)?.generationCanvas) ?? {};

function compare(before: unknown, after: unknown) {
  const byId = (list: unknown) => new Map((Array.isArray(list) ? list as Item[] : []).filter((item) => item?.id).map((item) => [item.id, item]));
  const [old, next] = [byId(before), byId(after)];
  const changed = [...next.values()].filter((item) => old.has(item.id) && !isDeepStrictEqual(old.get(item.id), item));
  return { old, removed: [...old.values()].filter((item) => !next.has(item.id)), added: [...next.values()].filter((item) => !old.has(item.id)), changed };
}

/** 节点改了哪几格；没了的那几格写 null（重放见 null 就删键）。 */
function changedFields(before: Item, after: Item): Record<string, unknown> {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !isDeepStrictEqual(before[key], after[key]));
  return Object.fromEntries(keys.map((key) => [key, after[key] ?? null]));
}

export function logCanvasChange(projectId: string, before: ProjectRecord, after: ProjectRecord): void {
  const [from, to] = [canvasOf(before), canvasOf(after)];
  const edgeRows = (list: unknown) => Array.isArray(list) ? disambiguateSnapshotEdges(list) : [];
  const nodes = compare(from.nodes, to.nodes);
  const edges = compare(edgeRows(from.edges), edgeRows(to.edges));
  const groups = compare(from.groups, to.groups);
  const events: Event[] = [
    ...groups.removed.map(({ id }) => ({ type: "canvas.group.removed" as const, payload: { groupId: id, releasedNodeIds: [] } })),
    ...nodes.removed.map(({ id }) => ({ type: "canvas.node.removed" as const, payload: { nodeId: id } })),
    // 线改了用途也是先删后加：重放见到同编号的线不会改它。
    ...[...edges.removed, ...edges.changed.map(({ id }) => edges.old.get(id)!)].map((edge) => ({ type: "canvas.edge.removed" as const, payload: { edge } })),
    ...nodes.added.map((node) => ({ type: "canvas.node.added" as const, payload: { node } })),
    ...nodes.changed.map((node) => ({ type: "canvas.node.updated" as const, payload: { nodeId: node.id, patch: changedFields(nodes.old.get(node.id)!, node) } })),
    ...[...edges.changed, ...edges.added].map((edge) => ({ type: "canvas.edge.added" as const, payload: { edge } })),
    ...groups.added.map((group) => ({ type: "canvas.group.created" as const, payload: { group } })),
    ...groups.changed.map((group) => ({ type: "canvas.group.updated" as const, payload: { group } })),
  ];
  if (events.length === 0) return;
  const txnId = `disk-${crypto.randomUUID()}`;
  appendEvents(projectId, events.map((event) => ({ id: crypto.randomUUID(), source: "system", txnId, ...event })));
}
