import { BoundedCache } from "../boundedCache";
import { synchronousSha256 } from "../synchronousSha256";

/**
 * 写前「模型上次看到的那份」基线与按格准入判官（唯一主人）。
 *
 * 原则：
 * - 不让模型手填 `baseRevision`，由宿主从会话内最近一次读 / 写 / 选中发送自动维护；
 * - 调用方必须显式交出 `SeenWriteBaseline`（`seen` / `unseen-in-app` / `external-unseen`）——漏传直接编译不过；
 * - 核对粒度是要改的那几格：创作者改的是别的格就放行并在回执里说明，改的是目标格就拒并带回当前内容；
 * - 模型只看过截断预览（`truncated: true`）时禁止整段 `replace`，先把全文回给它。
 */

export type SeenFieldState = Readonly<{
  /** 字段名 -> 规范化值摘要（sha256-...）。未出现的键表示上次见到的记录里没有该字段。 */
  digests: Readonly<Record<string, string>>;
  /** 模型上次只看到了截断内容（例如未选中节点的前 60 字预览或超出预算）。 */
  truncated?: boolean;
}>;

export type SeenWriteBaseline =
  | Readonly<{ kind: "seen"; digests: Readonly<Record<string, string>>; truncated?: boolean }>
  | Readonly<{ kind: "unseen-in-app" }>
  | Readonly<{ kind: "external-unseen" }>;

export type SeenWriteAdmissionInput = Readonly<{
  baseline: SeenWriteBaseline;
  currentDigests: Readonly<Record<string, string>>;
  targetFields: readonly string[];
  /** 正文写入语义：`replace` 在截断基线下拒写并先回全文；`append` 不丢尾部，仅在基线已变时拒写。 */
  mode?: "replace" | "append";
}>;

export type SeenWriteAdmissionResult =
  | Readonly<{
      ok: true;
      /** 同一对象上未被本次写入触碰、但创作者改过的字段。 */
      otherChangedFields: readonly string[];
      /** 外部无会话基线写入时，目标字段中原本已有非空内容、被本次覆盖的字段。 */
      overwrittenFields: readonly string[];
    }>
  | Readonly<{
      ok: false;
      reason: "target_changed" | "unseen_must_read_first" | "truncated_not_seen_in_full";
      changedFields: readonly string[];
    }>;

export function stableSeenJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (Array.isArray(value)) return `[${value.map(stableSeenJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableSeenJson(child)}`)
      .join(",")}}`;
  }
  return "null";
}

export function seenFieldDigest(value: unknown): string {
  return `sha256-${synchronousSha256(`nomi-seen-field:v1\0${stableSeenJson(value)}`)}`;
}

const EMPTY_STRING_DIGEST = seenFieldDigest("");

function sameDigests(left: Readonly<Record<string, string>>, right: Readonly<Record<string, string>>): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

/** 唯一写前准入判官。`baseline` 为必填判别联合，漏传即编译失败。 */
export function judgeSeenWriteAdmission(input: SeenWriteAdmissionInput): SeenWriteAdmissionResult {
  const uniqueTargets = Array.from(new Set(input.targetFields));
  const mode = input.mode ?? "replace";
  const { baseline, currentDigests } = input;

  if (baseline.kind === "external-unseen") {
    const overwrittenFields = mode === "append"
      ? []
      : uniqueTargets.filter((field) => {
          const digest = currentDigests[field];
          return digest !== undefined && digest !== EMPTY_STRING_DIGEST;
        });
    return Object.freeze({
      ok: true as const,
      otherChangedFields: Object.freeze([]),
      overwrittenFields: Object.freeze(overwrittenFields),
    });
  }

  if (baseline.kind === "unseen-in-app") {
    const nonEmptyTargets = uniqueTargets.filter((field) => {
      const digest = currentDigests[field];
      return digest !== undefined && digest !== EMPTY_STRING_DIGEST;
    });
    if (nonEmptyTargets.length > 0) {
      return Object.freeze({
        ok: false as const,
        reason: "unseen_must_read_first" as const,
        changedFields: Object.freeze(nonEmptyTargets),
      });
    }
    return Object.freeze({
      ok: true as const,
      otherChangedFields: Object.freeze([]),
      overwrittenFields: Object.freeze([]),
    });
  }

  if (baseline.truncated === true) {
    if (mode === "replace") {
      return Object.freeze({
        ok: false as const,
        reason: "truncated_not_seen_in_full" as const,
        changedFields: Object.freeze(uniqueTargets),
      });
    }
    // 截断基线与全文正文不是同一份投影，哈希不可直接对比；append 不丢尾部，直接放行。
    return Object.freeze({
      ok: true as const,
      otherChangedFields: Object.freeze([]),
      overwrittenFields: Object.freeze([]),
    });
  }

  const changedTargetFields = uniqueTargets.filter(
    (field) => baseline.digests[field] !== currentDigests[field],
  );
  if (changedTargetFields.length > 0) {
    return Object.freeze({
      ok: false as const,
      reason: "target_changed" as const,
      changedFields: Object.freeze(changedTargetFields),
    });
  }

  const targetSet = new Set(uniqueTargets);
  const allKeys = new Set([
    ...Object.keys(baseline.digests),
    ...Object.keys(currentDigests),
  ]);
  const otherChangedFields = Array.from(allKeys)
    .filter((field) => !targetSet.has(field) && baseline.digests[field] !== currentDigests[field])
    .sort();

  return Object.freeze({
    ok: true as const,
    otherChangedFields: Object.freeze(otherChangedFields),
    overwrittenFields: Object.freeze([]),
  });
}

export type SeenBaselineStore = Readonly<{
  recordSeen(key: string, state: SeenFieldState): void;
  recordWrite(key: string, digests: Readonly<Record<string, string>>): void;
  getBaseline(key: string): SeenWriteBaseline;
  has(key: string): boolean;
  clear(): void;
}>;

/** 会话内有界「已见基线」记录表（最近读 / 写 / 选中发送），复用唯一 BoundedCache 主人。 */
export function createSeenBaselineStore(maxEntries = 1024): SeenBaselineStore {
  const entries = new BoundedCache<string, SeenFieldState>({ maxEntries, order: "write" });

  const set = (key: string, state: SeenFieldState): void => {
    entries.set(key, {
      digests: Object.freeze({ ...state.digests }),
      ...(state.truncated ? { truncated: true } : {}),
    });
  };

  return Object.freeze({
    recordSeen(key, state) {
      const existing = entries.get(key);
      // 同一份正文已经看过全文时，后续未选中的画布总览（60 字预览）不该把全文状态降级回截断。
      if (existing && !existing.truncated && state.truncated && sameDigests(existing.digests, state.digests)) {
        return;
      }
      set(key, state);
    },
    recordWrite(key, digests) {
      set(key, { digests, truncated: false });
    },
    getBaseline(key): SeenWriteBaseline {
      const existing = entries.get(key);
      if (!existing) return Object.freeze({ kind: "unseen-in-app" as const });
      return Object.freeze({
        kind: "seen" as const,
        digests: existing.digests,
        ...(existing.truncated ? { truncated: true } : {}),
      });
    },
    has: (key) => entries.has(key),
    clear: () => entries.clear(),
  });
}

export function isSeenWriteBaseline(value: unknown): value is SeenWriteBaseline {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.kind === "external-unseen" || record.kind === "unseen-in-app") return true;
  if (record.kind !== "seen") return false;
  if (record.truncated !== undefined && typeof record.truncated !== "boolean") return false;
  if (!record.digests || typeof record.digests !== "object" || Array.isArray(record.digests)) return false;
  return Object.values(record.digests as Record<string, unknown>).every((item) => typeof item === "string");
}

export function canvasTextSeenKey(nodeId: string): string {
  return `canvas-text:${nodeId}`;
}

export function canvasTextFieldDigests(text: string): Readonly<Record<string, string>> {
  return Object.freeze({ text: seenFieldDigest(text) });
}

export const DEFAULT_STORYBOARD_SEEN_SESSION = "desktop-lane";

export function storyboardSubjectSeenKey(
  sessionId: string,
  projectId: string,
  documentId: string,
  designId: string,
  shotId: string,
): string {
  return `storyboard:${sessionId}\u0000${projectId}\u0000${documentId}\u0000${designId}\u0000${shotId}`;
}

const IGNORED_SUBJECT_KEYS = new Set(["index", "shotId", "id"]);

export function storyboardSubjectFieldDigests(subject: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const digests: Record<string, string> = {};
  for (const [key, value] of Object.entries(subject)) {
    if (IGNORED_SUBJECT_KEYS.has(key) || value === undefined) continue;
    digests[key] = seenFieldDigest(value);
  }
  return Object.freeze(digests);
}

/**
 * 与 `patchStoryboardSubject` 保持同一套字段映射：算出一次 patch 真正会改到的格。
 */
export function storyboardPatchTargetFields(
  patch: Readonly<Record<string, unknown>>,
  subject: Readonly<Record<string, unknown>>,
  hasReferences = false,
): string[] {
  const isAnchor = "description" in subject;
  const fields = new Set<string>();
  const authored = patch.storyboard && typeof patch.storyboard === "object" && !Array.isArray(patch.storyboard)
    ? patch.storyboard as Record<string, unknown>
    : undefined;
  if (authored) {
    for (const [key, value] of Object.entries(authored)) {
      if (IGNORED_SUBJECT_KEYS.has(key) || value === undefined) continue;
      fields.add(key);
    }
  }
  if (patch.prompt !== undefined) {
    fields.add(isAnchor ? "description" : "prompt");
  }
  if (patch.modelId !== undefined) fields.add("modelKey");
  if (patch.providerId !== undefined) fields.add("modelVendor");
  if (patch.modeId !== undefined) fields.add("modeId");
  if (patch.parameters !== undefined && typeof patch.parameters === "object" && patch.parameters !== null && !Array.isArray(patch.parameters)) {
    fields.add("params");
    const params = patch.parameters as Record<string, unknown>;
    if (!isAnchor && authored?.durationSec === undefined && (params.duration !== undefined || params.durationSec !== undefined)) {
      fields.add("durationSec");
    }
  }
  if (patch.taskKind !== undefined && !isAnchor) fields.add("shotKind");
  if (hasReferences || patch.references !== undefined) fields.add("referenceBindings");
  return Array.from(fields);
}

export function formatOtherChangedNotice(fields: readonly string[]): string {
  const labels = fields.join(", ") || "other fields";
  return `The creator also changed ${labels} on this shot since you last saw it; their changes were kept.`;
}

export function formatTargetChangedNotice(fields: readonly string[]): string {
  const labels = fields.join(", ") || "this shot";
  return `The creator changed ${labels} since you last saw it, so nothing was changed.`;
}

export function formatUnseenMustReadNotice(fields: readonly string[]): string {
  const labels = fields.join(", ") || "this shot";
  return `You have not read ${labels} in the current session (for example after Nomi reopened), and it already has content that the creator may have edited, so nothing was changed.`;
}

export function formatOverwrittenNotice(fields: readonly string[]): string {
  const labels = fields.join(", ") || "this shot";
  return `External write (no seen baseline for this session) overwrote: ${labels}.`;
}
