import { DETERMINISTIC_PLANNER_PARAMS_POLICY, resolveModelParams } from '../shared/videoCapabilities/resolveModelParams';
import type { ParamRange } from "../shared/videoCapabilities/paramConstraints";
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

/** For each reachable sum above the shortest clips, record the fewest clips
 * needed to add those seconds. Fill the other slots with the shortest tier. */
function tieredDurations(seconds: number, minimum: number, limit: number, tiers: readonly number[]): number[] {
  const shortest = Math.min(...tiers);
  const increments = tiers.filter(t => t > shortest).map(t => t - shortest);
  let best = { count: minimum, extra: 0, total: Infinity };
  const upgrades: number[] = [];
  const lastStep: number[] = [];
  // Once we pass the target, at most one more tier increment is needed.
  const maxExtra = Math.max(0, seconds - minimum * shortest) + Math.max(0, ...increments);
  for (let extra = 0; extra <= maxExtra; extra++) {
    upgrades[extra] = extra === 0 ? 0 : Infinity;
    for (const step of increments) {
      if (step <= extra && upgrades[extra - step] + 1 < upgrades[extra]) {
        upgrades[extra] = upgrades[extra - step] + 1;
        lastStep[extra] = step;
      }
    }
    if (upgrades[extra] > limit) continue;
    const count = Math.max(minimum, upgrades[extra], Math.ceil((seconds - extra) / shortest));
    const total = count * shortest + extra;
    if (count <= limit && (total < best.total || (total === best.total && count < best.count))) {
      best = { count, extra, total };
      if (total === seconds && count === minimum) break;
    }
  }
  const durations = Array<number>(best.count).fill(shortest);
  for (let i = 0, extra = best.extra; extra > 0; i++) {
    const step = lastStep[extra];
    durations[i] += step;
    extra -= step;
  }
  return durations;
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
  const range: ParamRange = (targetDurationSeconds !== undefined ? input.durationRangeFor?.(segments[0]) : undefined)
    ?? DETERMINISTIC_PLANNER_PARAMS_POLICY.durationRange;
  const { min, max } = range;
  const minimumShots = Math.max(totalSegments, Number.isInteger(input.minimumShots) ? Math.min(MAX_SHOTS, Number(input.minimumShots)) : 1);
  const seconds = Math.ceil(targetDurationSeconds ?? 0);
  const requiredShots = Math.max(minimumShots, Math.ceil(seconds / max));
  if (targetDurationSeconds !== undefined && minimumShots * min > targetDurationSeconds) {
    throw new Error(`目标时长 ${targetDurationSeconds} 秒不足以容纳 ${minimumShots} 个镜头（每镜至少 ${min} 秒）`);
  }
  const limit = totalSegments * MAX_SHOTS;
  if (requiredShots > limit) {
    throw new Error(`目标时长需要每段超过 ${MAX_SHOTS} 镜，请细分剧本或缩短目标时长`);
  }
  const tiers = range.enum;
  const base = Math.floor(seconds / requiredShots);
  const remainder = seconds % requiredShots;
  // Keep clips evenly timed whenever both lengths are legal.
  const durations = tiers?.length && (!tiers.includes(base) || (remainder > 0 && !tiers.includes(base + 1)))
    ? tieredDurations(seconds, requiredShots, limit, tiers) : undefined;
  const totalShots = durations?.length ?? requiredShots;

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
  for (let i = startSegment; i <= endSegment; i++) {
    const count = shotsThrough(i) - shotsThrough(i - 1);
    for (let part = 1; part < count; part++) {
      const phase = phases[(prompts.length - 1) % phases.length];
      const label = part > phases.length ? `${phase} ${Math.ceil(part / phases.length)}` : phase;
      prompts.push(`${label}：${segments[i - 1]}`);
    }
  }

  const shots: StoryboardShotDraft[] = prompts.map((prompt, index) => ({
    shotId: `shot-${firstShot + index + 1}`,
    role: "shot",
    included: true,
    prompt,
    ...(targetDurationSeconds === undefined ? {} : { durationSeconds: resolveModelParams({
      controls: [], intent: { duration: durations?.[firstShot + index] ?? base + (firstShot + index < remainder ? 1 : 0) },
      previousParams: {}, policy: { ...DETERMINISTIC_PLANNER_PARAMS_POLICY, durationRange: range },
    }).params.duration as number }),
  }));
  return {
    shots,
    scriptBatch: {
      startSegment, endSegment, totalSegments,
      ...(targetDurationSeconds === undefined ? {} : { durationSeconds: shots.reduce((sum, shot) => sum + shot.durationSeconds!, 0) }),
      ...(endSegment < totalSegments
        ? { hasMore: true, nextStartSegment: endSegment + 1 }
        : { hasMore: false, nextStartSegment: null }),
    },
    ...(targetDurationSeconds === undefined ? {} : { targetDurationSeconds }),
  };
}
