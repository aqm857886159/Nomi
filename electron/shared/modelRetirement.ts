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
    // 为什么：Nano Banana 第一代：Nano Banana 2 逐项包含它（参考图 ≤14、比例 15 档、1K/2K/4K），价格也没有独有优势
    successor: { vendorKey: "apimart", modelKey: "gemini-3.1-flash-image-preview" },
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
    // 为什么：APIMart Suno 文档的版本枚举只剩 v6 / v6-wild / v6-mini（08-30 还写 v5.5）
    successor: { vendorKey: "apimart", modelKey: "suno-v6" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-sounds-v5.5", label: "Suno Sounds V5.5", kind: "audio", since: "2026-12-05", disposition: "prune",
    // 为什么：能力与 Sounds V6 相同；APIMart 音效文档的版本枚举只剩 v6 三档
    successor: { vendorKey: "apimart", modelKey: "suno-sounds-v6" },
  },
  // ── APIMart 移除 gemini-4-argon（2026-12-23 实测：/v1/models 已缺席，调用返回 HTTP 400 model_not_available）。
  {
    vendorKey: "apimart", modelKey: "gemini-4-argon", label: "Gemini 4 Argon", kind: "text", since: "2026-12-23", disposition: "prune",
    // 为什么：上游已下架（model_not_available）；原生 /v1beta 的 gemini-4-neon 为推荐多模态后继
    successor: { vendorKey: "apimart", modelKey: "gemini-4-neon" },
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
  return RETIRED_MODELS.find((row) => row.vendorKey === vendorKey && row.modelKey === modelKey);
}

/** 卡上存的地址现在是谁：存着的那种用法搬了家就给新家，其余原样。只读，不写回卡上。 */
export function currentModelAddress<A extends Readonly<{ vendorKey: string; modelKey: string }>>(
  address: A,
  modeId: string | undefined,
): A | Readonly<{ vendorKey: string; modelKey: string }> {
  return (modeId && retiredModelFor(address.vendorKey, address.modelKey)?.movedModes?.[modeId]) || address;
}
