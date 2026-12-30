// 拆解表右边「新的这一镜」那一列自己的数据：他说「不拍了」的是哪几镜。
//
// 新的一镜就是画布上那张卡，原片那几行就是表里的行，两样都不因为一句「不拍了」改动；这里只记一份名单，
// 找回 = 从名单里拿掉。名单只在表节点的 meta 里，和 `shotTable` 并排：旧版软件不认识这一块，读表照旧。
// 表上怎么画、付费前拦不拦、助手读到什么，都问这个文件，不各记一份。
import { z } from "zod";
import { shotLearnedFromSchema } from "../storyboard/storyboardPlanSchema";
import type { ShotLearnedFrom } from "../storyboard/storyboardPlan";
import { shotsWithin } from "./filmRhythm";
import { readShotTable } from "./shotTable";
import { isShotStillNode } from "../visualAnchorKind";

const META_KEY = "remake";
const remakeColumnSchema = z.object({ dropped: z.array(z.string().min(1)) });

export type RemadeNodeFacts = Readonly<{ id: string; kind?: string; status?: unknown; result?: unknown; history?: unknown; meta?: Readonly<Record<string, unknown>> }>;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** 这张卡照着哪张拆解表拍；不是照片子拍的就没有。 */
export function shotLearnedFrom(meta: unknown): ShotLearnedFrom | undefined {
  const raw = record(meta).learnedFrom;
  if (!raw) return undefined;
  const parsed = shotLearnedFromSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** 还没拍过、也不在拍的一镜才能说「不拍了」：拍过的钱已经花了，说不拍也收不回来。 */
export function canDropShot(node: RemadeNodeFacts): boolean {
  return !node.result && !(Array.isArray(node.history) && node.history.length) && (node.status === undefined || node.status === "idle" || node.status === "error");
}

function droppedIds(tableMeta: unknown): readonly string[] {
  const parsed = remakeColumnSchema.safeParse(record(tableMeta)[META_KEY]);
  return parsed.success ? parsed.data.dropped : [];
}

/** 这一镜此刻算不算「不拍了」。名单里有、可他后来自己在画布上拍了它，就照拍过的算。 */
export function isDroppedShot(node: RemadeNodeFacts, nodeById: (id: string) => RemadeNodeFacts | undefined): boolean {
  if (!canDropShot(node)) return false;
  const learned = shotLearnedFrom(node.meta);
  return Boolean(learned && droppedIds(nodeById(learned.tableNodeId)?.meta).includes(node.id));
}

/** 这张画布上不拍的那几张卡：他划掉的镜，和只给它们用的静帧（那一镜不拍，它的第一眼也不用画）。 */
export function droppedNodeIds(nodes: readonly RemadeNodeFacts[], edges: readonly Readonly<{ source: string; target: string }>[]): ReadonlySet<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const dropped = new Set(nodes.filter((node) => isDroppedShot(node, (id) => byId.get(id))).map((node) => node.id));
  if (!dropped.size) return dropped;
  const stills = nodes.filter((node) => isShotStillNode(node) && canDropShot(node));
  const usedBy = (id: string) => edges.filter((edge) => edge.source === id).map((edge) => edge.target);
  const unused = stills.filter(({ id }) => { const shots = usedBy(id); return shots.length > 0 && shots.every((shot) => dropped.has(shot)); });
  return new Set([...dropped, ...unused.map((node) => node.id)]);
}

/** 划掉 / 找回一镜之后表节点的 meta；没变就原样还回去。 */
export function withShotDropped<T extends Record<string, unknown>>(tableMeta: T, nodeId: string, dropped: boolean): T {
  const now = droppedIds(tableMeta);
  if (now.includes(nodeId) === dropped) return tableMeta;
  return { ...tableMeta, [META_KEY]: { dropped: dropped ? [...now, nodeId] : now.filter((id) => id !== nodeId) } };
}

/** 新片这么长，切了几镜；原片同样长的开头切了几镜。 */
export type RemakePace = Readonly<{ seconds: number; shots: number; filmShots: number }>;
/** 新片至少要有原片七成密：再稀，一句话就只配得上一个站着说话的人。 */
export const LEAST_REMAKE_DENSITY = 0.7;

/** 刚写下的这几镜所在的那条新片切得太稀，就说出两边的数；够密、或有一镜没写占几秒，都不说。 */
export function sparseRemake(writtenIds: readonly string[], canvas: readonly RemadeNodeFacts[]): RemakePace | undefined {
  const nodeById = (id: string) => canvas.find((node) => node.id === id);
  const tableId = writtenIds.flatMap((id) => shotLearnedFrom(nodeById(id)?.meta)?.tableNodeId ?? [])[0];
  const film = tableId && readShotTable(nodeById(tableId)?.meta);
  if (!film) return undefined;
  const lengths = canvas.flatMap((node) => {
    const learned = shotLearnedFrom(node.meta);
    return learned?.tableNodeId === tableId && !isDroppedShot(node, nodeById) ? [learned.seconds] : [];
  });
  const seconds = lengths.reduce<number>((sum, length) => sum + (length ?? Number.NaN), 0);
  const filmShots = shotsWithin(film.rows, seconds);
  return lengths.length < filmShots * LEAST_REMAKE_DENSITY ? { seconds: Math.round(seconds * 10) / 10, shots: lengths.length, filmShots } : undefined;
}
