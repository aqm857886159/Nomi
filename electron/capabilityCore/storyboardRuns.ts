// 「助手手里的这个号，指的是哪份分镜、有哪几笔在跑」：文稿分镜和画布单镜只有这一个主人，出卡、查、停、补都问它。
//
// 每次现算，不记第二本账：哪几行、画布上哪几张卡问窗口；每一笔发没发出去、出没出完读主进程的账本。
// 窗口答不上来就照实说「现在说不准」，不许落到「没有在跑的」「没花钱」。
import { GenerationOperationNotFoundError } from "../productionRun/productionRunErrors";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { canvasRunIdFor, isCanvasRunId } from "../productionRun/canvasShotRunIndex";
import { generationTaskReference } from "../shared/agentCapabilities/taskReference";
import type { GenerationHandOver } from "../shared/contracts/productionRunTypes";
import { productionJobOpenAs } from "../shared/productionJobOpenAs";
import { hasUnresolvedShotSubmission, isUnsubmittedJobStatus, jobEndedBeforeAcceptance, latestJobForShot, queuedForProvider } from "../shared/productionShotJobs";
import { isProductionJobDone } from "../shared/productionShotPhase";
import { generationStopOf, storyboardCardIdentity, STORYBOARD_CARDS_OP, type StoppedShot, type StoryboardCard, type StoryboardCardsReply } from "../shared/storyboardRunFacts";
import { consentedDraft } from "./canvasShotRunApi";
import { handleReadOperation } from "./generationGateProjections";
import type { GenerationOperation } from "./generationOperationTypes";
import type { GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import type { GenerationPlanningCallDependencies } from "./mcpGenerationTools";
import type { ProjectLeaseV2 } from "./projectLease";

/** 这份分镜有没有在跑的，此刻说不准：窗口没答、没开着这个项目，或这个进程够不着它。 */
export class StoryboardRunsUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("Nomi could not read what is generating for this storyboard right now.", { cause });
    this.name = "StoryboardRunsUnavailableError";
  }
}

/**
 * 一笔画布生成此刻的处境。`waiting` 排着（没发，停得住）；`running` 发出去了，或正要发；`unknown` 收没收下说不清；
 * `done` 出完；`refused` 没被收下，没花钱；`ended` 收下以后没出来；`unsent` 他自己停掉的，没发过。
 */
// true = 还没了结。
const STILL_OPEN = { waiting: true, running: true, unknown: true, done: false, refused: false, ended: false, unsent: false } as const;
type Standing = keyof typeof STILL_OPEN;

function canvasRunStanding(run: ProductionRun): Standing {
  const job = latestJobForShot(run);
  if (!job) return hasUnresolvedShotSubmission(run) ? "unknown" : consentedDraft(run) ? "waiting" : "unsent";
  if (queuedForProvider(job)) return run.status === "cancelled" ? "unsent" : "waiting";
  if (jobEndedBeforeAcceptance(job)) return "refused";
  const openAs = productionJobOpenAs(job.status);
  if (openAs === "needs_reconcile") return "unknown";
  if (openAs === "in_flight") return "running";
  // 批准了、正要交出去的那一下：停不住，按撤不回说。
  if (isUnsubmittedJobStatus(job.status)) return run.status === "cancelled" ? "unsent" : "running";
  return run.status === "completed" || isProductionJobDone(job.status) ? "done" : "ended";
}

type Generation = Readonly<{ runId?: string; run?: ProductionRun; nodeId: string; shot: StoppedShot; standing: Standing }>;
type Storyboard = Readonly<{ documentId?: string; rows: NonNullable<StoryboardCardsReply["design"]>["rows"]; generations: readonly Generation[] }>;
type Deps = Pick<GenerationPlanningCoreDependencies, "requestRenderer" | "canvasLedger">;

type Ask = Readonly<{ designId?: string; nodeIds: readonly string[] }>;
const cardsOf = async ({ requestRenderer }: Pick<Deps, "requestRenderer">, projectId: string, ask: Ask) =>
  await requestRenderer?.(STORYBOARD_CARDS_OP, { projectId, ...ask }, 15_000) as StoryboardCardsReply | undefined;

async function askWindow(deps: Deps, projectId: string, ask: Ask): Promise<StoryboardCardsReply> {
  if (!deps.requestRenderer) throw new StoryboardRunsUnavailableError();
  try {
    return (await cardsOf(deps, projectId, ask))!;
  } catch (error) {
    throw new StoryboardRunsUnavailableError(error);
  }
}

/** 这张卡出的是分镜表里的哪一行。有号的只说号；参考卡说名字；行或卡删了的说清是删掉的。 */
function shotOfCard(card: Pick<StoryboardCard, "nodeId" | "shotId" | "name" | "frame">, rows: Storyboard["rows"], onCanvas = true): StoppedShot {
  const row = rows.find((candidate) => candidate.shotId === card.shotId);
  const name = row?.name ?? card.name;
  return {
    shotId: card.shotId ?? card.nodeId,
    ...(row?.number !== undefined ? { number: row.number } : name ? { name } : {}),
    ...(card.frame ? { frame: true } : {}),
    ...(rows.length > 0 && !(row && onCanvas) ? { removed: true } : {}),
  };
}

/** 运行记录号 → 账本里的号。旧项目里不合规矩的号从没进过账本。 */
function ledgerIdOf(record: string): string[] {
  try { return [canvasRunIdFor(record)]; } catch { return []; }
}

/** 一张卡上的几笔：没收尾的，加上最近那一次；只在旧版本里出过、账本上没有的，按卡上的图算出完。 */
async function generationsOfCard(ledger: NonNullable<Deps["canvasLedger"]>, projectId: string, card: StoryboardCard,
  open: readonly ProductionRun[], shot: StoppedShot): Promise<Generation[]> {
  const found = new Map<string, Generation>();
  const add = (run: ProductionRun) => found.set(run.runId, { runId: run.runId, run, nodeId: card.nodeId, shot, standing: canvasRunStanding(run) });
  open.filter((run) => run.origin.nodeId === card.nodeId).forEach(add);
  const queued = card.queued.flatMap(ledgerIdOf);
  for (const runId of new Set([...queued, ...(card.lastRun ? ledgerIdOf(card.lastRun) : [])])) {
    const run = await ledger.read(projectId, runId);
    // 复制出来的卡连运行记录一起抄了过来：那一笔是原来那张卡的。
    if (run) { if (run.origin.nodeId === card.nodeId) add(run); }
    // 窗口还在准备、账本上还没有的那一次。停得住：主进程记下要停，它到了就不发。
    else if (queued.includes(runId)) found.set(runId, { runId, nodeId: card.nodeId, shot, standing: "waiting" });
  }
  const sent = [...found.values()].filter(({ standing }) => standing !== "unsent");
  return sent.length || !card.hasResult ? sent : [{ nodeId: card.nodeId, shot, standing: "done" }];
}

async function storyboardOf(deps: Deps, projectId: string, designId: string): Promise<Storyboard | undefined> {
  const ledger = deps.canvasLedger!;
  const open = ledger.open(projectId);
  const { design, cards, missing } = await askWindow(deps, projectId, { designId, nodeIds: [...new Set(open.flatMap(({ origin }) => origin.nodeId ?? []))] });
  const rows = design?.rows ?? [];
  const removed = missing.length ? await ledger.removedCards(projectId, missing) : new Map();
  const generations = (await Promise.all(cards.map((card) => generationsOfCard(ledger, projectId, card, open, shotOfCard(card, rows))))).flat();
  for (const nodeId of missing) {
    const card = removed.get(nodeId);
    const { designId: owner, ...identity } = storyboardCardIdentity(card?.meta);
    // 卡删了、日志里也查不到它是谁的：钱还在跑，宁可多说一笔。
    if (card ? owner !== designId : !design) continue;
    const shot = shotOfCard({ nodeId, ...identity, ...(card?.title ? { name: card.title } : {}) }, rows, false);
    generations.push(...await generationsOfCard(ledger, projectId, { nodeId, queued: [], hasResult: false }, open, shot));
  }
  if (!design && !cards.length && !generations.length) return undefined;
  const order = ({ shot }: Generation) => { const at = rows.findIndex(({ shotId }) => shotId === shot.shotId); return at < 0 ? rows.length : at; };
  const startedAt = ({ run }: Generation) => run?.createdAt ?? "";
  generations.sort((a, b) => order(a) - order(b) || Number(!a.shot.frame) - Number(!b.shot.frame) || startedAt(a).localeCompare(startedAt(b)));
  return { ...(design ? { documentId: design.documentId } : {}), rows, generations };
}

/** 助手手里只有其中一镜的号（出卡的回话里逐镜给过）：只说这一笔。镜号问得到就带上，问不到照样能查能停。 */
async function singleRunOf(deps: Deps, projectId: string, runId: string): Promise<Storyboard | undefined> {
  const run = await deps.canvasLedger!.read(projectId, runId);
  if (!run) return undefined;
  const nodeId = run.origin.nodeId ?? runId;
  const window = await askWindow(deps, projectId, { nodeIds: [nodeId] }).catch(() => undefined);
  const card = window?.cards.find((candidate) => candidate.nodeId === nodeId) ?? { nodeId };
  const row = window?.design?.rows.find(({ shotId }) => "shotId" in card && shotId === card.shotId);
  return { rows: row ? [row] : [], generations: [{ runId: run.runId, run, nodeId, shot: shotOfCard(card, row ? [row] : []), standing: canvasRunStanding(run) }] };
}

/** 每一笔写成一条交接记录：「做到哪了」和画布草稿用同一个投影，不另数一遍。 */
function handOverOf({ run, shot, standing }: Generation): GenerationHandOver {
  const at = run?.updatedAt ?? "";
  const outcome = standing === "waiting" ? undefined : standing === "unknown" ? "unknown" : standing === "refused" ? "not_sent" : "accepted";
  return { shotId: shot.shotId, by: "gesture", at, ...(run ? { canvasRunId: run.runId } : {}), ...(outcome ? { settled: { at, outcome } } : {}) };
}
const RUN_STATUS: Partial<Record<Standing, ProductionRun["status"]>> = { running: "running", done: "completed", ended: "needs_attention" };

function titled({ number, name }: { number?: number; name?: string }): string | undefined {
  return number === undefined ? name : `Shot ${number}${name ? `: ${name}` : ""}`;
}

function operationOf(projectId: string, operationId: string, stored: GenerationOperation | null, { documentId, rows, generations }: Storyboard): GenerationOperation {
  const sourceDocumentId = documentId ?? stored?.sourceDocumentId;
  const extra = generations.filter(({ shot }, index) => !rows.some(({ shotId }) => shotId === shot.shotId)
    && generations.findIndex((other) => other.shot.shotId === shot.shotId) === index).map(({ shot }) => shot);
  // 参考卡只在出过、或正在出的时候算进来；没出过的不当成「还没提交的一镜」。
  const shots = [...rows.filter(({ shotId, number }) => number !== undefined || generations.some(({ shot }) => shot.shotId === shotId)), ...extra].map((row) => {
    const { shotId } = row;
    const nodeId = generations.filter(({ shot }) => shot.shotId === shotId).at(-1)?.nodeId;
    const title = titled(row);
    return { ...stored?.shots?.find((shot) => shot.shotId === shotId), shotId, ...(title ? { title } : {}), ...(nodeId ? { nodeId } : {}) };
  });
  return { ...stored, projectId, operationId, ...(sourceDocumentId ? { sourceDocumentId } : {}), state: "draft", shots } as unknown as GenerationOperation;
}

function checked(deps: GenerationPlanningCallDependencies, lease: ProjectLeaseV2, operationId: string, operation: GenerationOperation, { generations }: Storyboard): unknown {
  // 出完的画面图不算这一镜出完了；同一镜几笔里，没收尾的说了算，其次是后来的那一笔。
  const counted = generations.filter(({ shot, standing }) => !(shot.frame && standing === "done"));
  const handOvers = [...counted.filter(({ standing }) => !STILL_OPEN[standing]), ...counted.filter(({ standing }) => STILL_OPEN[standing])].map(handOverOf);
  const unknown = [...new Set(counted.filter(({ standing }) => standing === "unknown").map(({ shot }) => titled(shot) ?? shot.shotId))];
  const standingOf = new Map(counted.flatMap(({ run, standing }) => run ? [[run.runId, { ...run, status: RUN_STATUS[standing] ?? run.status }] as const] : []));
  const view = { ...operation, candidate: operation.candidate ?? { candidateId: operationId },
    presentations: operation.shots?.length ? [{ shotIds: [], openedAt: "", fromGate: 0, closed: { at: "", by: "handed_to_canvas" as const }, handOvers }] : [] };
  const read = handleReadOperation({ ...deps, unknownShotsOf: () => unknown, canvasRunStatusOf: undefined,
    readCanvasRun: (_operation, _lease, runId) => standingOf.get(runId) }, view, lease, operationId);
  return { ...(read as Record<string, unknown>), operation };
}

async function stopped(deps: Deps, projectId: string, operationId: string, operation: GenerationOperation, { generations }: Storyboard): Promise<unknown> {
  const ledger = deps.canvasLedger!;
  const before = generations.filter(({ standing }) => STILL_OPEN[standing]);
  if (before.length) {
    if (!ledger.stop) throw new StoryboardRunsUnavailableError();
    await ledger.stop(projectId, before.flatMap(({ runId }) => runId ?? []));
  }
  // 停完再读一遍账本才知道停住了哪几笔：停的那一下，有的可能正好发了出去。
  const after = await Promise.all(before.map(async ({ runId, shot }) => {
    const run = await ledger.read(projectId, runId!);
    return { shot, standing: run ? canvasRunStanding(run) : "unsent" as const };
  }));
  const those = (...standings: Standing[]) => after.filter(({ standing }) => standings.includes(standing)).map(({ shot }) => shot);
  const stop = generationStopOf({ sent: those("running", "done", "ended"), notSent: those("unsent", "refused"), unclear: those("unknown", "waiting") });
  return { operation: { ...operation, stop }, taskRef: generationTaskReference(operationId), nextAction: stop.alreadySent.length || stop.unclear ? "observe" : "present" };
}

/** 查、停，和停之前那一问：还有没有停得住的（没有就不必让他再点一次确认）。 */
async function checkOrStop(deps: GenerationPlanningCallDependencies, lease: ProjectLeaseV2, capability: string, operationId: string,
  draft: GenerationOperation | null): Promise<unknown> {
  const single = isCanvasRunId(operationId);
  const found = (single ? await singleRunOf(deps, lease.projectId, operationId) : await storyboardOf(deps, lease.projectId, operationId))
    // 助手起草过、整份删了、一笔都没出过：号是真的，只是没有在跑的。
    ?? (draft && !single ? { rows: [], generations: [] } : undefined);
  if (!found) throw new GenerationOperationNotFoundError();
  if (capability === "recallable") return { recallable: found.generations.some(({ standing }) => standing === "waiting") };
  const operation = operationOf(lease.projectId, operationId, single ? null : draft, found);
  return capability === "cancel" ? stopped(deps, lease.projectId, operationId, operation, found) : checked(deps, lease, operationId, operation, found);
}

/** 这份分镜在哪篇文稿里（出卡、补镜先问它）；没有这份分镜、这个宿主没有窗口，回 undefined。 */
export async function storyboardDocumentOf(deps: Pick<Deps, "requestRenderer">, projectId: string, designId: string): Promise<string | undefined> {
  return (await cardsOf(deps, projectId, { designId, nodeIds: [] }))?.design?.documentId;
}

const CHECK_OR_STOP: ReadonlySet<string> = new Set(["read", "events", "steer", "cancel", "recallable"]);

/**
 * 查、停、补，和没人等了收回那一问。管两种号：画布单镜的，和文稿分镜的（他自己新建、复制的在账本里没有草稿，补镜照样补进那份表）。
 * 不归这里管回 undefined：画布草稿走它自己的账本。
 */
export async function dispatchStoryboardRuns(deps: GenerationPlanningCallDependencies, lease: ProjectLeaseV2, capability: string, operationId: string,
  stored: GenerationOperation | null, extend: (storyboard: GenerationOperation) => Promise<unknown>): Promise<unknown> {
  // 问这句话的那个回合没了：文稿分镜没有摆在账本里的出价可收，计划留着。
  if (capability === "withdraw" && stored?.sourceDocumentId) return { operation: stored, taskRef: generationTaskReference(operationId), nextAction: "present" };
  if (!deps.canvasLedger || !(isCanvasRunId(operationId) || !stored || stored.sourceDocumentId !== undefined)) return undefined;
  if (CHECK_OR_STOP.has(capability)) return checkOrStop(deps, lease, capability, operationId, stored);
  const { projectId } = lease;
  const sourceDocumentId = capability === "extend" && !stored ? await storyboardDocumentOf(deps, projectId, operationId) : undefined;
  return sourceDocumentId ? extend({ projectId, operationId, sourceDocumentId, state: "draft" } as GenerationOperation) : undefined;
}
