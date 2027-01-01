// 「新建节点默认用哪个模型」的用户偏好合同（2026-11-27 AutoModel 板拍板升至 schemaVersion 2）。
//
// 设计要点：
// 1. **按媒介收成 `image` / `video` 两项（SG-1）**：图片一行同时管文字出图与改图，
//    视频一行同时管文字出视频与图片出视频。任务层仍保留四类 `GenerationDefaultTaskKind`
//    供执行与规划层按模式校验发布资格（通过 `mediaKindForTaskKind` 映射到两项偏好）。
// 2. **身份必须是双段 `(vendorKey, modelKey)`**：两个中转站可能提供同名模型，只记 modelKey 会串台。
// 3. **缺席 = 自动（推荐梯队 + 本机可用连接 + 连败避让）**：不把当前推荐模型写死进盘，
//    避免目录升级推荐模型后老用户永远卡在旧值上。
// 4. **老用户旧 `schemaVersion: 1`（按四类任务各存一条）不迁移（SG-3）**：读取旧版文件时不报错、
//    不猜冲突四键，直接归一为 `{ schemaVersion: 2, byKind: {} }` 回到「自动」。
// 5. **默认模型只有 `byKind` 两项（2026-12-05 用户拍板「删掉，回到两行」）**：主线曾在设置里加过「按场景细分」，
//    多存一份按任务的默认，但没有任何读者用它挑模型。类型里不再有这个字段；盘上旧文件多出来的字段
//    读取时直接丢弃，不报错、不迁移、读时不回写（用户下次保存时自然不再写它）。
// 6. **`starterVideoResolution` = 这个人是新装的，视频「自动」先走便宜档（2026-12-27）**：只在全新安装、连模型目录都
//    还没有的那一次启动写进来（`catalogStore.ensureBuiltinModelSeeds`），值是他最后一次点「生成」时卡上停着的清晰度。
//    **缺席 = 老用户**，「自动」照旧走推荐梯队，一个字都不变。它只说「自动」怎么挑：手选了固定的视频模型就不起作用，
//    改回自动又接着用原来那一档，所以手选时不删它。挑哪个模型不写在这里（`generationAutoPolicy.ts`）。

/** 两类可设默认模型的生成媒介（设置 › AI 策略 2 行）。 */
export const GENERATION_DEFAULT_MEDIA_KINDS = ["image", "video"] as const;

export type GenerationDefaultMediaKind = (typeof GENERATION_DEFAULT_MEDIA_KINDS)[number];

/** 四类生成任务（与渲染侧 / 主进程规划层 TaskKind 一一对应）。 */
export const GENERATION_DEFAULT_TASK_KINDS = [
  "text_to_image",
  "image_edit",
  "text_to_video",
  "image_to_video",
] as const;

export type GenerationDefaultTaskKind = (typeof GENERATION_DEFAULT_TASK_KINDS)[number];

export const TASK_KINDS_BY_MEDIA: Readonly<
  Record<GenerationDefaultMediaKind, readonly [GenerationDefaultTaskKind, GenerationDefaultTaskKind]>
> = {
  image: ["text_to_image", "image_edit"],
  video: ["text_to_video", "image_to_video"],
};

export function mediaKindForTaskKind(taskKind: GenerationDefaultTaskKind): GenerationDefaultMediaKind {
  return taskKind === "text_to_image" || taskKind === "image_edit" ? "image" : "video";
}

/**
 * 一条默认模型选择。两段都必填且非空——少任何一段都不构成唯一可解析的模型身份，
 * 与其存半条不如当没设置（回退到自动，行为可预期）。
 */
export type GenerationModelDefault = {
  vendorKey: string;
  modelKey: string;
};

/** 新装的人确认卡上那两格：先便宜的，想清楚一点再换。 */
export const STARTER_VIDEO_RESOLUTIONS = ["480p", "720p"] as const;

export type StarterVideoResolution = (typeof STARTER_VIDEO_RESOLUTIONS)[number];

export function isStarterVideoResolution(value: unknown): value is StarterVideoResolution {
  return typeof value === "string" && (STARTER_VIDEO_RESOLUTIONS as readonly string[]).includes(value);
}

export type GenerationModelDefaults = {
  schemaVersion: 2;
  /** 只放用户显式设过的媒介类型；缺席 = 该类走「自动」。 */
  byKind: Partial<Record<GenerationDefaultMediaKind, GenerationModelDefault>>;
  /** 新装的人：视频「自动」用便宜的那一档，和他上次停在哪一格。缺席 = 老用户（见文件头第 6 条）。 */
  starterVideoResolution?: StarterVideoResolution;
};

/**
 * 已保存的默认选择唯一解析口。候选由实际任务的可用性闸筛好；只认设置里存的目录身份，
 * 不按别名、同名供应商或目录顺序替换。没设或不在候选中时返回 undefined，
 * 由当前动作的原有自动选择或确认流程处理。
 */
export function pickSavedGenerationModel<Row>(
  candidates: readonly Row[],
  defaults: GenerationModelDefaults["byKind"],
  kind: GenerationDefaultMediaKind,
  identityOf: (row: Row) => Readonly<{ vendorKey: string | null | undefined; modelKey: string }>,
): Row | undefined {
  const preferred = defaults[kind];
  if (!preferred) return undefined;
  return candidates.find((row) => {
    const identity = identityOf(row);
    return identity.vendorKey === preferred.vendorKey && identity.modelKey === preferred.modelKey;
  });
}

export const DEFAULT_GENERATION_MODEL_DEFAULTS: GenerationModelDefaults = {
  schemaVersion: 2,
  byKind: {},
};

/** 全新安装第一次启动写进盘的那一份：没手选过模型，视频先走 480p。 */
export const FRESH_INSTALL_GENERATION_MODEL_DEFAULTS: GenerationModelDefaults = {
  schemaVersion: 2,
  byKind: {},
  starterVideoResolution: "480p",
};

/**
 * 单段 key 长度上限。防写坏保护：这份设置每次启动读进内存，真实的 vendor/model key 都是短标识符。
 */
export const GENERATION_MODEL_KEY_MAX_LENGTH = 200;

const MEDIA_KIND_SET = new Set<string>(GENERATION_DEFAULT_MEDIA_KINDS);
const TASK_KIND_SET = new Set<string>(GENERATION_DEFAULT_TASK_KINDS);

export function isGenerationDefaultMediaKind(value: unknown): value is GenerationDefaultMediaKind {
  return typeof value === "string" && MEDIA_KIND_SET.has(value);
}

export function isGenerationDefaultTaskKind(value: unknown): value is GenerationDefaultTaskKind {
  return typeof value === "string" && TASK_KIND_SET.has(value);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** 取一段合法 key：必须是去空白后非空的字符串，且不超长。拿不到就返回 null（整条作废）。 */
function keySegment(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > GENERATION_MODEL_KEY_MAX_LENGTH) return null;
  return trimmed;
}

/**
 * 清洗一份可能来自旧版本 / 被手改过 / 被写坏的设置文件。
 * - SG-3：非 `schemaVersion: 2`（含老用户 `schemaVersion: 1` 的四类任务各一条）一律不迁移，
 *   安全返回 `{ schemaVersion: 2, byKind: {} }` 回到「自动」。
 * - 丢弃：`byKind` 与 `starterVideoResolution` 以外的一切字段（含已删的「按场景细分」）、未知媒介类型、形状不对的条目、两段 key 缺任何一段的条目。
 */
export function normalizeGenerationModelDefaults(value: unknown): GenerationModelDefaults {
  const raw = record(value);
  if (raw.schemaVersion !== 2) {
    return { schemaVersion: 2, byKind: {} };
  }
  const rawByKind = record(raw.byKind);
  const byKind: Partial<Record<GenerationDefaultMediaKind, GenerationModelDefault>> = {};
  for (const [mediaKind, entry] of Object.entries(rawByKind)) {
    if (!isGenerationDefaultMediaKind(mediaKind)) continue;
    const item = record(entry);
    const vendorKey = keySegment(item.vendorKey);
    const modelKey = keySegment(item.modelKey);
    if (!vendorKey || !modelKey) continue;
    byKind[mediaKind] = { vendorKey, modelKey };
  }
  return {
    schemaVersion: 2,
    byKind,
    ...(isStarterVideoResolution(raw.starterVideoResolution) ? { starterVideoResolution: raw.starterVideoResolution } : {}),
  };
}

