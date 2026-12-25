import { DETERMINISTIC_PLANNER_PARAMS_POLICY, resolveModelParams } from '../shared/videoCapabilities/resolveModelParams';
import type { ScriptBatch, StoryboardPlanInput, StoryboardPlanResult, StoryboardShotDraft } from "./mcpGenerationMultiShot";

export const MAX_SHOTS = 48;

function scriptSegments(scriptText: string): string[] {
  const lines = scriptText.replace(/\r\n?/g, "\n").split(/\n+|(?<=[。！？!?；;])\s*/u);
  const segments: string[] = [];
  for (const line of lines) {
    const part = line.trim();
    if (!part) continue;
    if (part.length <= 240) {
      segments.push(part);
      continue;
    }
    // Keep a Unicode code point together even at a batch boundary.
    for (const [fragment] of part.matchAll(/.{1,200}/gsu)) {
      if (fragment.trim()) segments.push(fragment.trim());
    }
  }
  return segments;
}

/** The cursor addresses source segments, independent of how many clips carry each one. */
export function planStoryboardFromScript(input: StoryboardPlanInput): StoryboardPlanResult & { scriptBatch: ScriptBatch } {
  const { scriptText, startSegment = 1, targetDurationSeconds } = input;
  if (typeof scriptText !== "string" || !scriptText.trim()) throw new Error("剧本文本为空，无法拟镜");
  const segments = scriptSegments(scriptText);
  const totalSegments = segments.length;
  if (!Number.isSafeInteger(startSegment) || startSegment < 1 || startSegment > totalSegments) {
    throw new Error(`startSegment must be an integer from 1 to ${totalSegments}.`);
  }
  if (targetDurationSeconds !== undefined
    && (!Number.isFinite(targetDurationSeconds) || targetDurationSeconds <= 0)) {
    throw new Error("目标时长必须是正数（秒）");
  }

  // Allocate once over the entire script. Repeating the request with a cursor
  // must neither restart the duration budget nor pad a short final batch.
  const { min, max } = DETERMINISTIC_PLANNER_PARAMS_POLICY.durationRange;
  const minimumShots = Number.isInteger(input.minimumShots) ? Math.min(MAX_SHOTS, Number(input.minimumShots)) : 1;
  const totalShots = Math.max(totalSegments, minimumShots, Math.ceil((targetDurationSeconds ?? 0) / max));
  if (targetDurationSeconds !== undefined && totalShots * min > targetDurationSeconds) {
    throw new Error(`目标时长 ${targetDurationSeconds} 秒不足以容纳 ${totalShots} 个镜头（每镜至少 ${min} 秒）`);
  }
  if (totalShots > totalSegments * MAX_SHOTS) {
    throw new Error(`目标时长需要每段超过 ${MAX_SHOTS} 镜，请细分剧本或缩短目标时长`);
  }

  // Usually one shot per segment. For a short brief requiring extra clips,
  // distribute the phases across segments and keep each segment in one batch.
  const shotsThrough = (n: number) => Math.floor(n * totalShots / totalSegments);
  const firstShot = shotsThrough(startSegment - 1);
  let endSegment = startSegment - 1;
  while (endSegment < totalSegments && shotsThrough(endSegment + 1) - firstShot <= MAX_SHOTS) {
    endSegment++;
  }
  const prompts = segments.slice(startSegment - 1, endSegment);
  const phases = ["开场", "发展", "收束", "余韵"];
  while (prompts.length < shotsThrough(endSegment) - firstShot) {
    const phase = phases[(prompts.length - 1) % phases.length];
    prompts.push(`${phase}：${prompts[0]}`);
  }

  const seconds = Math.ceil(targetDurationSeconds ?? 0);
  const base = Math.floor(seconds / totalShots);
  const remainder = seconds % totalShots;
  const secondsThrough = (n: number) => n * base + Math.min(n, remainder);
  const shots: StoryboardShotDraft[] = prompts.map((prompt, index) => ({
    shotId: `shot-${firstShot + index + 1}`,
    role: "shot",
    included: true,
    prompt,
    ...(targetDurationSeconds === undefined ? {} : { durationSeconds: resolveModelParams({
      controls: [], intent: { duration: secondsThrough(firstShot + index + 1) - secondsThrough(firstShot + index) },
      previousParams: {}, policy: DETERMINISTIC_PLANNER_PARAMS_POLICY,
    }).params.duration as number }),
  }));
  return {
    shots,
    scriptBatch: {
      startSegment, endSegment, totalSegments,
      ...(targetDurationSeconds === undefined ? {} : { durationSeconds: secondsThrough(firstShot + shots.length) - secondsThrough(firstShot) }),
      ...(endSegment < totalSegments
        ? { hasMore: true, nextStartSegment: endSegment + 1 }
        : { hasMore: false, nextStartSegment: null }),
    },
    ...(targetDurationSeconds === undefined ? {} : { targetDurationSeconds }),
  };
}
