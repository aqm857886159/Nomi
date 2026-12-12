import { findSkillRecord, normalizeSkillLookupKey } from "../shared/skillKey";
import type { SkillRecord } from "./skillStore";

/**
 * 已删除的 7 个与 `effect-*` 同源重复的 `curated-*` 技能包 → 对应现存 `effect-*` 包。
 * 仅供老项目会话 `.jsonl` 在打开阶段做一次性落盘改写（★1c）；`findSkillRecord` 本身不保留别名或兜底分支。
 */
export const RETIRED_CURATED_SKILL_TO_EFFECT: Readonly<Record<string, string>> = Object.freeze({
  "curated-cross-view": "effect-overhead-view",
  "curated-expression-reference": "effect-transfer-expression",
  "curated-expression-sheet": "effect-expression-grid",
  "curated-film-storyboard": "effect-storyboard-panels",
  "curated-multi-view": "effect-character-three-view",
  "curated-outpaint": "effect-fill-outpaint",
  "curated-restore-image": "effect-restore-drawing",
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mayContainRetiredCuratedSkillKey(content: string): boolean {
  return content.includes("curated");
}

export function rewriteRetiredSkillKeysInSessionContent(
  content: string,
  records: readonly SkillRecord[],
): { readonly migrated: boolean; readonly content: string } {
  if (!mayContainRetiredCuratedSkillKey(content)) {
    return { migrated: false, content };
  }
  const lines = content.split("\n");
  let migrated = false;
  const rewritten = lines.map((line) => {
    if (!line || !mayContainRetiredCuratedSkillKey(line)) return line;
    const hasCarriageReturn = line.endsWith("\r");
    const clean = hasCarriageReturn ? line.slice(0, -1) : line;
    let parsed: unknown;
    try {
      parsed = JSON.parse(clean);
    } catch {
      return line;
    }
    if (!isRecord(parsed) || parsed.type !== "message" || !isRecord(parsed.message)) {
      return line;
    }
    if (parsed.message.role !== "nomi.input" || !isRecord(parsed.message.context)) {
      return line;
    }
    const context = parsed.message.context;
    const rawSkillKey = typeof context.skillKey === "string"
      ? context.skillKey
      : isRecord(context.skillSnapshot) && typeof context.skillSnapshot.name === "string"
        ? context.skillSnapshot.name
        : "";
    if (!rawSkillKey) return line;
    const replacementKey = RETIRED_CURATED_SKILL_TO_EFFECT[normalizeSkillLookupKey(rawSkillKey)];
    if (!replacementKey) return line;
    const target = findSkillRecord(replacementKey, replacementKey, records);
    if (!target) return line;
    const nextContext: Record<string, unknown> = {
      ...context,
      skillKey: target.name,
      skillSnapshot: {
        name: target.name,
        contentHash: target.contentHash,
      },
    };
    delete nextContext.expectedSkillHash;
    parsed.message = {
      ...parsed.message,
      context: nextContext,
    };
    migrated = true;
    return `${JSON.stringify(parsed)}${hasCarriageReturn ? "\r" : ""}`;
  });
  return migrated ? { migrated: true, content: rewritten.join("\n") } : { migrated: false, content };
}
