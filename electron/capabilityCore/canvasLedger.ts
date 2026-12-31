// 「画布上这几笔生成现在怎样」的读口：没收尾的有哪几笔、一笔现在怎样、把没发的停下、删掉的卡原来是哪一镜。
// 应用内、独立进程和测试台都用这一份接法；分镜的查和停（`storyboardRuns`）只从这里读账本。
import { streamProjectEvents } from "../events/eventLogRepository";
import { logWarn } from "../logging/logger";
import { attachedCanvasRunId, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
import type { ProductionRun } from "../productionRun/productionRunTypes";

export type CanvasLedger = Readonly<{
  /** 没收尾的那几笔（已经发出去的、排着的、收没收下说不清的）。 */
  open: (projectId: string) => readonly ProductionRun[];
  /** 一笔现在怎样。这一次点击并进了别的一笔时，回那一笔。 */
  read: (projectId: string, runId: string) => Promise<ProductionRun | undefined>;
  /** 把其中还没发出去的停下。独立进程够不着正在跑的那台，没有这一格。 */
  stop?: (projectId: string, runIds: readonly string[]) => Promise<void>;
  /** 已经从画布上删掉的卡，删之前记着的身份。事件日志里没有的不在表里。 */
  removedCards: (projectId: string, nodeIds: readonly string[]) => Promise<ReadonlyMap<string, RemovedCard>>;
}>;

export type RemovedCard = Readonly<{ title?: string; meta?: Readonly<Record<string, unknown>> }>;

export function createCanvasLedger(input: Readonly<{
  rootOf: (projectId: string) => string | null;
  readRun: (projectId: string, runId: string) => ProductionRun | null | undefined;
  stop?: CanvasLedger["stop"];
}>): CanvasLedger {
  const readRun = (projectId: string, runId: string): ProductionRun | undefined => {
    try {
      return input.readRun(projectId, runId) ?? undefined;
    } catch (error) {
      // 一份坏文件不挡别的几笔；它自己由恢复那一侧报。
      logWarn("production-run", "canvas-run-unreadable", { projectId, runId }, error);
      return undefined;
    }
  };
  return {
    open: (projectId) => {
      const root = input.rootOf(projectId);
      return root ? openCanvasRuns(root).flatMap(({ runId }) => readRun(projectId, runId) ?? []) : [];
    },
    read: async (projectId, runId) => {
      const root = input.rootOf(projectId);
      return root ? readRun(projectId, await attachedCanvasRunId(root, runId)) : undefined;
    },
    ...(input.stop ? { stop: input.stop } : {}),
    removedCards: async (projectId, nodeIds) => {
      const cards = new Map<string, RemovedCard>();
      for await (const { type, payload } of streamProjectEvents(projectId, new Set(["canvas.node.added", "canvas.node.updated"]))) {
        const { node, nodeId, patch } = payload as { node?: RemovedCard & { id: string }; nodeId?: string; patch?: RemovedCard };
        const id = type === "canvas.node.added" ? node?.id : nodeId;
        if (id && nodeIds.includes(id)) cards.set(id, { ...cards.get(id), ...(type === "canvas.node.added" ? node : patch) });
      }
      return cards;
    },
  };
}
