// 内置目录**下架表**——「哪些我们种过的模型行已经下架、换成谁、如何处置老装机」的唯一声明处（2026-12-05，Arch Wave W0-B 合并全量收口）。
//
// 为什么住中立层：主进程启动对账要据它处置老装机里的行与路由（`electron/catalog/seedBuiltins.ts`），
// 渲染层的节点模型格、失败卡「换成 X」、Agent / 文本偏好也要据它说出「这个模型下架了，换成谁」。
// 两边各抄一份就一定会漂，所以只有这一份（原 seedBuiltins.ts 的 RETIRED_APIMART_TEXT_MODEL_KEYS 已并入本表）。
//
// 规矩（TypeScript 编译期 + 门岗 `electron/catalog/modelRetirement.test.ts` 双重锁死）：
//   · 表里的 (vendorKey, modelKey) 不得还在 curated 清单里——否则启动对账插回来、这里摘掉，来回抖；
//   · `successor` 必填：要么指向由 `modelFacts.generated.ts` 生成的**现役同类**内置行（`ActiveBuiltinModelRefForKind<K>`，
//     拼错 / 跨类 / 指向空气 / 指向另一条下架行直接 `tsc` 报错），要么显式写 `null`（无后继）；
//   · 「换成谁」只是告诉创作者，**永远不替他换节点**：不要把旧 key 挂到新行的 `modelAlias` 上，执行侧和选择器
//     都认 alias，老节点会静默改发新模型（换价、换参数），违反 2026-10-06「换模型要点一下才换」；
//   · 下架表变更与老用户偏好迁移必须同 PR 原子闭环（文本经 textBrainResolver + assistantModelIdentity，
//     媒体经 DefaultGenerationModelsSection / retiredModelChip / sameCapabilityAlternative / defaultNodeModelSelection）。
//
// 摘法（`disposition: "prune"`）：按 (vendorKey, modelKey) 摘模型行；按 (vendorKey, modelKey) + 我们种的 `seed-` 前缀 id 连带摘路由。
// 早年种的几条路由没带 modelKey（只按 taskKind 寻址），够不着，用 `legacyMappingIds` 精确点名。
// 留存旁注法（`disposition: "keep_unlisted"`）：历史「列着但调不通」的 APIMart 文本行，行不删、用户启用态不动，只落一次 `unlisted: true` + `catalogLifecycle: "legacy"`。
import type { ActiveBuiltinModelRefForKind, BuiltinModelKind } from "./modelFacts.generated";
import { BUILTIN_VOICE_RETIREMENT, type SeedAudioVoice } from "./audioCapabilities/seedAudio15WireFacts";

export type RetiredModelKind = BuiltinModelKind;
export type RetiredModelDisposition = "prune" | "keep_unlisted";

export type RetiredModelOfKind<K extends RetiredModelKind> = Readonly<{
  vendorKey: string;
  modelKey: string;
  /** 下架前选择器里显示的名字：行没了，老节点的模型格、失败卡只能从这里说出「原来用的是谁」。 */
  label?: string;
  kind: K;
  /** 哪天下架（用户拍板 / 上游关停那天）。 */
  since: string;
  /** 老装机启动对账处置方式：`"prune"` 摘行与种子路由；`"keep_unlisted"` 留行并落 `unlisted: true` + legacy 旁注。 */
  disposition: RetiredModelDisposition;
  /** 只清理历史种子，不向创作者发布下架提示。 */
  silent?: true;
  /** 换成谁：必须在编译期指向现役同类内置行，或显式写 `null`（没有后继，例如上游整条关停）。 */
  successor: ActiveBuiltinModelRefForKind<K> | null;
  /** 早年没带 modelKey 的种子路由 id，按 id 精确摘。新下架的行不需要。 */
  legacyMappingIds?: readonly string[];
  /**
   * 一行里原来合住着几种用法、其中有的**没有停**：卡上存着这种方式（`meta.archetype.modeId`）的，现在归这里写的那一行。
   * 同一个上游模型、同一个价，只是换了行名，所以读的时候直接认（`currentModelAddress`），不用创作者点，也不写项目文件。
   * 真停掉的那种用法不许写进来——那要走 `successor`，点一下才换。
   */
  movedModes?: Readonly<Record<string, ActiveBuiltinModelRefForKind<K>>>;
  /** 旧音色 → 后继里最像的一个；创作者点「换成」那一下带过去。只有配音行有。 */
  voiceSuccessors?: Readonly<Record<string, SeedAudioVoice>>;
}>;

export type RetiredModel =
  | RetiredModelOfKind<"text">
  | RetiredModelOfKind<"image">
  | RetiredModelOfKind<"video">
  | RetiredModelOfKind<"audio">
  | RetiredModelOfKind<"model3d">;

export const RETIRED_MODELS: readonly RetiredModel[] = [
  // ── 变体合并（2026-06-16）：Seedance 一族四行合成一行 + 变体轴，旧变体行成孤儿。
  ...([
    ["doubao-seedance-2.0-fast", ["seed-apimart-seedance-2-apimart-fast-text_to_video", "seed-apimart-seedance-2-apimart-fast-image_to_video"]],
    ["doubao-seedance-2.0-face", ["seed-apimart-seedance-2-apimart-face-text_to_video", "seed-apimart-seedance-2-apimart-face-image_to_video"]],
    ["doubao-seedance-2.0-fast-face", ["seed-apimart-seedance-2-apimart-fast-face-text_to_video", "seed-apimart-seedance-2-apimart-fast-face-image_to_video"]],
  ] as const).map(([modelKey, legacyMappingIds]): RetiredModelOfKind<"video"> => ({
    vendorKey: "apimart", modelKey, kind: "video", since: "2026-06-16", disposition: "prune",
    // 为什么：变体合并：并进 Seedance 2.0 一行（变体轴），老节点的旧变体 key 由渲染层归一成 基 key + 变体
    successor: { vendorKey: "apimart", modelKey: "doubao-seedance-2.0" },
    legacyMappingIds,
  })),
  {
    vendorKey: "kie", modelKey: "bytedance/seedance-2-fast", kind: "video", since: "2026-06-16", disposition: "prune",
    // 为什么：变体合并：KIE Seedance 标准 / Fast 合成一行两变体
    successor: { vendorKey: "kie", modelKey: "bytedance/seedance-2" },
  },
  // ── 上游确定性挂掉（2026-07-30 用户拍板）：Google 直连两次 404 `Requested entity was not found.`。
  {
    vendorKey: "apimart", modelKey: "imagen-4.0-apimart", label: "Imagen 4", kind: "image", since: "2026-07-30", disposition: "prune",
    // 为什么：上游确定性 404（APIMart 目录仍列着，列着不等于能调）
    successor: null,
    legacyMappingIds: ["seed-apimart-imagen-4-text_to_image"],
  },
  // ── 历史「列着但调不通」的 APIMart 文本模型（原 seedBuiltins.ts RETIRED_APIMART_TEXT_MODEL_KEYS，合并进唯一退役表）：
  // 行不删、保留用户启用决定，只落一次 `unlisted: true` + `meta.catalogLifecycle = "legacy"`。证据见 apimartTextMigration.test.ts。
  {
    vendorKey: "apimart", modelKey: "deepseek-v3.1-250821", label: "DeepSeek V3.1", kind: "text", since: "2026-08-13", disposition: "keep_unlisted",
    // 为什么：早期误种；老装机只落 unlisted 旁注，不动用户开关
    successor: null,
  },
  {
    vendorKey: "apimart", modelKey: "deepseek-v3.2-think", label: "DeepSeek V3.2 Think", kind: "text", since: "2026-09-06", disposition: "keep_unlisted",
    // 为什么：2026-09-06 实测仍列在目录里但调用确定性 400 "not a valid model ID"
    successor: null,
  },
  {
    vendorKey: "apimart", modelKey: "deepseek-v3.2", label: "DeepSeek V3.2", kind: "text", since: "2026-10-27", disposition: "keep_unlisted",
    // 为什么：2026-10-18 付费走查实录仍列在目录里但调用确定性 404 model_not_found
    successor: null,
  },
  // ── Sora 2 关停（OpenAI 2026-09-24 关停 Sora 2 与 Videos API；2026-09-28 用户拍板撤下两家）。
  {
    vendorKey: "apimart", modelKey: "sora-2", label: "Sora 2", kind: "video", since: "2026-09-28", disposition: "prune",
    // 为什么：上游关停：OpenAI 2026-09-24 关停 Sora 2
    successor: null,
    legacyMappingIds: ["seed-apimart-sora-2-text_to_video", "seed-apimart-sora-2-image_to_video"],
  },
  {
    vendorKey: "runninghub", modelKey: "rhart-video-s-official", kind: "video", since: "2026-09-28", disposition: "prune",
    // 为什么：上游关停：OpenAI 2026-09-24 关停 Sora 2
    successor: null,
    legacyMappingIds: ["seed-rh-sora2-t2v", "seed-rh-sora2-i2v"],
  },
  // ── 旧模型下架一批（2026-12-05 用户拍板，名单与依据：docs/plan/2026-12-05-retire-old-models.md）。
  {
    vendorKey: "apimart", modelKey: "gemini-2.5-flash-image-preview", label: "Nano Banana", kind: "image", since: "2026-12-05", disposition: "prune",
    // 为什么：Nano Banana 第一代：2.1 Ext 逐项包含它（支持参考图、比例 15 档、1K/2K/4K）且与原 2 代同价（$0.012/$0.014/$0.018）
    successor: { vendorKey: "apimart", modelKey: "gemini-nano-banana-2.1-ext" },
  },
  {
    vendorKey: "apimart", modelKey: "gemini-3.5-flash", label: "Gemini 3.5 Flash", kind: "text", since: "2026-12-05", disposition: "prune",
    // 为什么：上一代：3.8 Flash 同样能读图、收 PDF，价格一半
    successor: { vendorKey: "apimart", modelKey: "gemini-3.8-flash" },
  },
  {
    vendorKey: "apimart", modelKey: "deepseek-v4-flash", label: "DeepSeek V4 Flash", kind: "text", since: "2026-12-05", disposition: "prune",
    // 为什么：上一代：V4.1 Flash 更便宜且能看图
    successor: { vendorKey: "apimart", modelKey: "deepseek-v4.1-flash" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-v5.5", label: "Suno V5.5", kind: "audio", since: "2026-12-05", disposition: "prune",
    // 为什么：APIMart Suno 文档的 v5.5 已停用；v6 随后退役至 v6.1
    successor: { vendorKey: "apimart", modelKey: "suno-v6.1" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-sounds-v5.5", label: "Suno Sounds V5.5", kind: "audio", since: "2026-12-05", disposition: "prune",
    // 为什么：v5.5 已停用；Sounds V6 随后退役至 Sounds V6.1
    successor: { vendorKey: "apimart", modelKey: "suno-sounds-v6.1" },
  },
  // ── APIMart 移除 gemini-4-argon（2026-12-23 实测：/v1/models 已缺席，调用返回 HTTP 400 model_not_available）。
  {
    vendorKey: "apimart", modelKey: "gemini-4-argon", label: "Gemini 4 Argon", kind: "text", since: "2026-12-23", disposition: "prune",
    // 为什么：上游已下架（model_not_available）；原生 /v1beta 的 gemini-4-neon 为推荐多模态后继
    successor: { vendorKey: "apimart", modelKey: "gemini-4-neon" },
  },
  // ── 退役老两代与已被同家新档位全面覆盖的内置模型（2026-12-27，nomi-collab#469）。
  {
    vendorKey: "agnes", modelKey: "agnes-image-2.0-flash", label: "Agnes Image 2.0", kind: "image", since: "2026-12-27", disposition: "prune",
    // 为什么：老一代像素档且 agnes-image 档案已并入 agnes-image-2.1；2.1 严格超集（1K–4K + 8 比例 + 无限参考图）
    successor: { vendorKey: "agnes", modelKey: "agnes-image-2.1-flash" },
  },
  {
    vendorKey: "agnes", modelKey: "agnes-2.0-flash", label: "Agnes 2.0 Flash", kind: "text", since: "2026-12-27", disposition: "prune",
    // 为什么：与 Agnes 2.5 Flash 同价（$0.03/$0.15 MTok）且同带读图，2.5 上下文窗口更清晰（524K）
    successor: { vendorKey: "agnes", modelKey: "agnes-2.5-flash" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-v6", label: "Suno V6", kind: "audio", since: "2026-12-27", disposition: "prune",
    // 为什么：nomi-collab#469 Suno 精简规则：仅保留 v6.1 / v6.1-wild / v6-mini，v6 退役至同形态 v6.1
    successor: { vendorKey: "apimart", modelKey: "suno-v6.1" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-v6-wild", label: "Suno V6 WILD", kind: "audio", since: "2026-12-27", disposition: "prune",
    // 为什么：nomi-collab#469 Suno 精简规则：v6-wild 退役至同形态 v6.1-wild
    successor: { vendorKey: "apimart", modelKey: "suno-v6.1-wild" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-sounds-v6", label: "Suno Sounds V6", kind: "audio", since: "2026-12-27", disposition: "prune",
    // 为什么：nomi-collab#469 Suno 配对音效精简：sounds-v6 退役至同形态 sounds-v6.1
    successor: { vendorKey: "apimart", modelKey: "suno-sounds-v6.1" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-sounds-v6-wild", label: "Suno Sounds V6 WILD", kind: "audio", since: "2026-12-27", disposition: "prune",
    // 为什么：nomi-collab#469 Suno 配对音效精简：sounds-v6-wild 退役至同形态 sounds-v6.1-wild
    successor: { vendorKey: "apimart", modelKey: "suno-sounds-v6.1-wild" },
  },
  {
    vendorKey: "apimart", modelKey: "gemini-3.1-flash-image-preview", label: "Nano Banana 2", kind: "image", since: "2026-12-27", disposition: "prune",
    // 为什么：距 Nano Banana 3 落后两代；同家 Nano Banana 2.1 Ext 1K/2K/4K 逐档完全同价（$0.012/$0.014/$0.018）且覆盖其能力（参考图、15 比例、文生图+改图）
    successor: { vendorKey: "apimart", modelKey: "gemini-nano-banana-2.1-ext" },
  },
  {
    vendorKey: "kie", modelKey: "nano-banana", label: "Nano Banana", kind: "image", since: "2026-12-27", disposition: "prune",
    // 为什么：落后三代（older）；同家 kie:nano-banana-2 严格超集（14 vs 10 参考图、15 vs 11 比例、新增 1K/2K/4K）
    successor: { vendorKey: "kie", modelKey: "nano-banana-2" },
  },
  {
    vendorKey: "runway", modelKey: "gemini_2.5_flash", label: "Runway Gemini 2.5 Flash Image", kind: "image", since: "2026-12-27", disposition: "prune",
    // 为什么：落后三代（older）；同家 runway:gemini_image3.1_flash 严格超集（14 vs 3 参考图、56 比例含全部旧比例、新增 output_count 1 或 4）
    successor: { vendorKey: "runway", modelKey: "gemini_image3.1_flash" },
  },
  {
    vendorKey: "volcengine", modelKey: "doubao-seedream-4-0-250828", label: "Seedream 4.0", kind: "image", since: "2026-12-27", disposition: "prune",
    successor: null,
  },
  {
    vendorKey: "volcengine", modelKey: "doubao-seedream-5-0-260128", label: "Seedream 5.0 lite", kind: "image", since: "2026-11-24", disposition: "prune", successor: null,
  },
  {
    vendorKey: "volcengine", modelKey: "doubao-seedream-4-5-251128", label: "Seedream 4.5", kind: "image", since: "2026-11-24", disposition: "prune", successor: null,
  },
  // Kie 已停用 V5_5，旧目录只摘种子。
  {
    vendorKey: "kie", modelKey: "suno-v5.5", label: "Suno V5.5", kind: "audio", since: "2026-12-25", disposition: "prune", silent: true, successor: null,
  },
  {
    vendorKey: "kie", modelKey: "suno-sounds-v5-5", label: "Suno Sounds V5.5", kind: "audio", since: "2026-12-25", disposition: "prune", silent: true, successor: null,
  },
  // ── 自带的配音「声音」（一行两种用法：配音 gpt-4o-mini-tts、转写 whisper-1）。
  {
    vendorKey: "apimart", modelKey: "nomi-audio", label: BUILTIN_VOICE_RETIREMENT.label, kind: "audio", since: "2026-12-27", disposition: "prune",
    // 为什么：上游 2027-01-06 停用 gpt-4o-mini-tts（https://platform.openai.com/docs/deprecations）
    successor: { vendorKey: "apimart", modelKey: "seed-audio-1.5" },
    legacyMappingIds: ["seed-apimart-nomi-audio-text_to_audio", "seed-apimart-nomi-audio-transcribe"],
    movedModes: { transcribe: { vendorKey: "apimart", modelKey: "whisper-1" } },
    voiceSuccessors: BUILTIN_VOICE_RETIREMENT.voiceSuccessors,
  },
];

export type ScheduledRetirement = Readonly<{
  vendorKey: string;
  modelKey: string;
  kind: RetiredModelKind;
  /** 上游公布的停用日。 */
  shutdownOn: string;
  /** 到那天换成谁（现役内置行）。 */
  successor: ActiveBuiltinModelRefForKind<RetiredModelKind>;
  source: string;
}>;

/**
 * 还在用、但上游已经公布停用日的行。今天什么都不改，到日子前挪进上面那张表。
 * 提醒走现成的到期账（`concept-owners/catalog.model-retirement.json` 的 exception_deadlines），两边对不上测试会红。
 * @internal 只给测试用
 */
export const SCHEDULED_RETIREMENTS: readonly ScheduledRetirement[] = [
  {
    vendorKey: "apimart", modelKey: "whisper-1", kind: "audio", shutdownOn: "2027-02-26",
    successor: { vendorKey: "local-speech", modelKey: "whisper-cpp-local" },
    source: "https://platform.openai.com/docs/deprecations",
  },
];

/** 这一行下架了没有、换成谁。没下架返回 undefined。 */
export function retiredModelFor(vendorKey: string | null | undefined, modelKey: string | null | undefined): RetiredModel | undefined {
  if (!vendorKey || !modelKey) return undefined;
  return RETIRED_MODELS.find((row) => !row.silent && row.vendorKey === vendorKey && row.modelKey === modelKey);
}

/** 卡上存的地址现在是谁：存着的那种用法搬了家就给新家，其余原样。只读，不写回卡上。 */
export function currentModelAddress<A extends Readonly<{ vendorKey: string; modelKey: string }>>(
  address: A,
  modeId: string | undefined,
): A | Readonly<{ vendorKey: string; modelKey: string }> {
  return (modeId && retiredModelFor(address.vendorKey, address.modelKey)?.movedModes?.[modeId]) || address;
}
