// 内置目录**下架表**——「哪些我们种过的模型行已经下架、换成谁」的唯一声明处（2026-12-05）。
//
// 为什么住中立层：主进程启动对账要据它把老装机里的行与路由摘掉（`electron/catalog/seedBuiltins.ts`），
// 渲染层的节点模型格、失败卡「换成 X」、Agent / 文本偏好也要据它说出「这个模型下架了，换成谁」。
// 两边各抄一份就一定会漂，所以只有这一份。
//
// 规矩（门岗 `electron/catalog/modelRetirement.test.ts` 机器核）：
//   · 表里的 (vendorKey, modelKey) 不得还在 curated 清单里——否则启动对账插回来、这里摘掉，来回抖；
//   · `successor` 若写了，必须是**现役**的 curated 行、且与被下架的是同一类（kind）——不许指向空气；
//   · 「换成谁」只是告诉创作者，**永远不替他换**：不要把旧 key 挂到新行的 `modelAlias` 上，执行侧和选择器
//     都认 alias，老节点会静默改发新模型（换价、换参数），违反 2026-10-06「换模型要点一下才换」。
//
// 摘法：按 (vendorKey, modelKey) 摘模型行；按 (vendorKey, modelKey) + 我们种的 `seed-` 前缀 id 连带摘路由。
// 早年种的几条路由没带 modelKey（只按 taskKind 寻址），够不着，用 `legacyMappingIds` 精确点名。

export type RetiredModelKind = "text" | "image" | "video" | "audio";

export type RetiredModel = Readonly<{
  vendorKey: string;
  modelKey: string;
  /** 下架前选择器里显示的名字：行没了，老节点的模型格、失败卡只能从这里说出「原来用的是谁」。 */
  label?: string;
  kind: RetiredModelKind;
  /** 哪天下架（用户拍板 / 上游关停那天）。 */
  since: string;
  /** 换成谁：同一家里的现役行。没有就不写（例如上游整条关停、家里没有同类）。 */
  successor?: Readonly<{ vendorKey: string; modelKey: string }>;
  /** 早年没带 modelKey 的种子路由 id，按 id 精确摘。新下架的行不需要。 */
  legacyMappingIds?: readonly string[];
}>;

export const RETIRED_MODELS: readonly RetiredModel[] = [
  // ── 变体合并（2026-06-16）：Seedance 一族四行合成一行 + 变体轴，旧变体行成孤儿。
  ...([
    ["doubao-seedance-2.0-fast", ["seed-apimart-seedance-2-apimart-fast-text_to_video", "seed-apimart-seedance-2-apimart-fast-image_to_video"]],
    ["doubao-seedance-2.0-face", ["seed-apimart-seedance-2-apimart-face-text_to_video", "seed-apimart-seedance-2-apimart-face-image_to_video"]],
    ["doubao-seedance-2.0-fast-face", ["seed-apimart-seedance-2-apimart-fast-face-text_to_video", "seed-apimart-seedance-2-apimart-fast-face-image_to_video"]],
  ] as const).map(([modelKey, legacyMappingIds]): RetiredModel => ({
    vendorKey: "apimart", modelKey, kind: "video", since: "2026-06-16",
    // 为什么：变体合并：并进 Seedance 2.0 一行（变体轴），老节点的旧变体 key 由渲染层归一成 基 key + 变体
    successor: { vendorKey: "apimart", modelKey: "doubao-seedance-2.0" },
    legacyMappingIds,
  })),
  {
    vendorKey: "kie", modelKey: "bytedance/seedance-2-fast", kind: "video", since: "2026-06-16",
    // 为什么：变体合并：KIE Seedance 标准 / Fast 合成一行两变体
    successor: { vendorKey: "kie", modelKey: "bytedance/seedance-2" },
  },
  // ── 上游确定性挂掉（2026-07-30 用户拍板）：Google 直连两次 404 `Requested entity was not found.`。
  {
    vendorKey: "apimart", modelKey: "imagen-4.0-apimart", label: "Imagen 4", kind: "image", since: "2026-07-30",
    // 为什么：上游确定性 404（APIMart 目录仍列着，列着不等于能调）
    legacyMappingIds: ["seed-apimart-imagen-4-text_to_image"],
  },
  // ── Sora 2 关停（OpenAI 2026-09-24 关停 Sora 2 与 Videos API；2026-09-28 用户拍板撤下两家）。
  {
    vendorKey: "apimart", modelKey: "sora-2", label: "Sora 2", kind: "video", since: "2026-09-28",
    // 为什么：上游关停：OpenAI 2026-09-24 关停 Sora 2
    legacyMappingIds: ["seed-apimart-sora-2-text_to_video", "seed-apimart-sora-2-image_to_video"],
  },
  {
    vendorKey: "runninghub", modelKey: "rhart-video-s-official", kind: "video", since: "2026-09-28",
    // 为什么：上游关停：OpenAI 2026-09-24 关停 Sora 2
    legacyMappingIds: ["seed-rh-sora2-t2v", "seed-rh-sora2-i2v"],
  },
  // ── 旧模型下架一批（2026-12-05 用户拍板，名单与依据：docs/plan/2026-12-05-retire-old-models.md）。
  {
    vendorKey: "apimart", modelKey: "gemini-2.5-flash-image-preview", label: "Nano Banana", kind: "image", since: "2026-12-05",
    // 为什么：Nano Banana 第一代：Nano Banana 2 逐项包含它（参考图 ≤14、比例 15 档、1K/2K/4K），价格也没有独有优势
    successor: { vendorKey: "apimart", modelKey: "gemini-3.1-flash-image-preview" },
  },
  {
    vendorKey: "apimart", modelKey: "gemini-3.5-flash", label: "Gemini 3.5 Flash", kind: "text", since: "2026-12-05",
    // 为什么：上一代：3.8 Flash 同样能读图、收 PDF，价格一半
    successor: { vendorKey: "apimart", modelKey: "gemini-3.8-flash" },
  },
  {
    vendorKey: "apimart", modelKey: "deepseek-v4-flash", label: "DeepSeek V4 Flash", kind: "text", since: "2026-12-05",
    // 为什么：上一代：V4.1 Flash 更便宜且能看图
    successor: { vendorKey: "apimart", modelKey: "deepseek-v4.1-flash" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-v5.5", label: "Suno V5.5", kind: "audio", since: "2026-12-05",
    // 为什么：APIMart Suno 文档的版本枚举只剩 v6 / v6-wild / v6-mini（08-30 还写 v5.5）
    successor: { vendorKey: "apimart", modelKey: "suno-v6" },
  },
  {
    vendorKey: "apimart", modelKey: "suno-sounds-v5.5", label: "Suno Sounds V5.5", kind: "audio", since: "2026-12-05",
    // 为什么：能力与 Sounds V6 相同；APIMart 音效文档的版本枚举只剩 v6 三档
    successor: { vendorKey: "apimart", modelKey: "suno-sounds-v6" },
  },
];

/** 这一行下架了没有、换成谁。没下架返回 undefined。 */
export function retiredModelFor(vendorKey: string | null | undefined, modelKey: string | null | undefined): RetiredModel | undefined {
  if (!vendorKey || !modelKey) return undefined;
  return RETIRED_MODELS.find((row) => row.vendorKey === vendorKey && row.modelKey === modelKey);
}
