import { GenerationOperationNotFoundError } from "../productionRun/productionRunErrors";
import { shotDurationSeconds } from "./mcpGenerationVideoResolve";

type ReadCandidate = { references?: ReadonlyArray<{ assetId?: unknown }>; parameters?: Record<string, unknown> };
type ReadDraft = { operation?: { candidate?: ReadCandidate; shots?: ReadonlyArray<{ shotId?: unknown; candidate?: ReadCandidate }> } };

/** 出卡前预检读的每一镜候选事实（键 "" = 单镜草稿那一镜）。 */
export type ShotCandidateFacts = Readonly<{
  references: Readonly<Record<string, readonly string[]>>;
  durationSeconds: Readonly<Record<string, number>>;
}>;

/** 从主进程那份草稿读每一镜的候选。只有「没有这份草稿」当成空；别的读失败照抛，调用方不出卡。 */
export async function shotCandidateFactsOf(readDraft: () => Promise<unknown>): Promise<ShotCandidateFacts> {
  let read: ReadDraft | undefined;
  try {
    read = await readDraft() as ReadDraft | undefined;
  } catch (error) {
    // 没有这份任务（id 是编的）：下一步出价会照实拒。
    if (error instanceof GenerationOperationNotFoundError) return { references: {}, durationSeconds: {} };
    throw error;
  }
  const operation = read?.operation;
  if (!operation) throw new Error("generation_operation_not_found");
  // 单镜草稿没有 shots 数组，参考在 operation.candidate 上：按「一镜」处理，键 "" = 没有镜头 id 的那一镜。
  const entries: Array<[string, ReadCandidate | undefined]> = Array.isArray(operation.shots)
    ? operation.shots.flatMap((shot) => typeof shot.shotId === "string" ? [[shot.shotId, shot.candidate] as [string, ReadCandidate | undefined]] : [])
    : [["", operation.candidate]];
  const references: Record<string, readonly string[]> = {};
  const durationSeconds: Record<string, number> = {};
  for (const [shotId, candidate] of entries) {
    // 他自己写的镜头只在分镜表里，主进程没有第二份候选可以和预演对不上：不列，预演照画布上的卡查。
    if (!candidate) continue;
    references[shotId] = (candidate.references ?? []).flatMap((reference) => typeof reference?.assetId === "string" ? [reference.assetId] : []);
    const seconds = shotDurationSeconds({ parameters: candidate.parameters ?? {} } as never);
    if (typeof seconds === "number" && seconds > 0) durationSeconds[shotId] = seconds;
  }
  return { references, durationSeconds };
}
