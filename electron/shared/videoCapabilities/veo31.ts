import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";
import { RUNWAY_GENERATE_AUDIO_CONTROL, runwayDurationControl, runwayRatioControl } from "./runwayWireFacts";

// Veo 3.1（apimart 独占）视频档案。
// 变体（官方 model 枚举 veo3.1-fast/quality/lite，-ext 别名等价）：fast 默认。
//   - lite：2026-12-25 核 https://docs.apimart.ai/en/api-reference/videos/veo3/generation.md 与 https://apimart.ai/model/veo-3-1，
//     仅文生视频（固定 8s），由 variants[].allowedModeIds: ["t2v"] 源头门控，并在 apimart-veo31-contract 请求变换中省略
//     generation_type / image_urls / official_fallback；identifierPatterns 含别名 veo3.1-lite-ext。
//   - quality：2026-12-25 核 https://apimart.ai/model/veo-3-1（"reference images; not on veo3.1-quality"），
//     仅允许 t2v 与 frame（首尾帧），由 variants[].allowedModeIds: ["t2v", "frame"] 源头门控。
// APIMart Ext 固定 8s：请求省略 duration，约价和菜单从渠道固定输出读时长。
// generation_type（C 类）：图模式分「参考图 reference」（≤3 张）与「首尾帧 frame」（image_urls[0]首[1]尾）。
//   由模式 fixedParams 注入，不需用户选 1 项下拉（R2 极简）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

// 三个方式同一组：文生、参考图、首尾帧都露出比例并发出去。官方页 aspect_ratio 不分方式（16:9 / 9:16），
// 页上的请求示例本身就是带 image_urls 的图生请求、同时写着 "aspect_ratio": "16:9"（2026-11-15 核）。
// 图模式以前不发，是 2026-06-07 首版照抄 Sora 图生的 body 形状，没有文档或上游报错依据。
// 2026-12-25 核 generation.md：补 enable_gif（与 1080p/4k 互斥，只允许 720p）与 nsfw_check（默认 false）。
const PARAMS: ModelParameterControl[] = [
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16"]), defaultValue: "16:9" },
  {
    key: "resolution", label: "清晰度", type: "select", options: opt(["720p", "1080p", "4k"]), defaultValue: "720p",
    optionConstraints: [{ when: { key: "enable_gif", value: true }, values: ["720p"] }],
  },
  { key: "enable_gif", label: "GIF 输出", type: "boolean", options: [], defaultValue: false },
  { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
];

// Runway 转售的 veo3.1 / veo3.1_fast：Runway union 的 veo 变体是 ratio / duration / audio——
// **没有 resolution**（apimart 的 720p/1080p/4k 在这里发不出去），比例是像素式枚举
// （1280:720…，不是 apimart 的 "16:9"），且**时长只接受 4/6/8 秒**（发别的值必 400；此前传输层
// 默默把它夹到 4，用户选的数与真正生成的长度不是一回事）。三项全部从 shared 的同一张表 derive：
// 用户在 UI 里选得到的，就是线缆收得下的。
const RUNWAY_PARAMS: ModelParameterControl[] = [
  runwayRatioControl("veo"),
  runwayDurationControl("veo")!,
  RUNWAY_GENERATE_AUDIO_CONTROL,
];

const VEO_EXT_OUTPUT = { durationSeconds: 8 } as const;

export const VEO_3_1_ARCHETYPE: ModelArchetype = {
  // Runway 的 veo3.1 / veo3.1_fast 两行原挂平台档案 runway-video（已删）；存量节点靠 legacyIds 迁到这里。
  legacyIds: ["runway-video"],
  id: "veo-3.1",
  family: "veo",
  fixedOutputByVendor: { apimart: VEO_EXT_OUTPUT },
  sources: [
    { url: "https://docs.apimart.ai/en/api-reference/videos/veo3/generation.md", checkedAt: "2026-12-25", vendorKey: "apimart",
      covers: "Veo 3.1 Lite (alias veo3.1-lite-ext): t2v only, fixed 8s, omit generation_type/image_urls/official_fallback; enable_gif (false default, mutually exclusive with 1080p/4k); nsfw_check (false default)." },
    { url: "https://apimart.ai/model/veo-3-1", checkedAt: "2026-12-25", vendorKey: "apimart",
      covers: "Ext variants (-ext aliases equivalent): generation_type reference excluded on veo3.1-quality; image_urls/generation_type/official_fallback excluded on veo3.1-lite; enable_gif and nsfw_check default false across Ext family." },
    { url: "https://api.apimart.ai/api/pricing/model?model=veo3.1-fast", checkedAt: "2026-12-06", vendorKey: "apimart", covers: "duration_options [8]; per-second pricing by resolution." },
  ],
  label: "Veo 3.1",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  // "veo3.1_fast" 是 Runway 的判别串（veo3.1 已在前面）。
  identifierPatterns: ["veo-3.1", "veo3.1", "veo3.1-fast", "veo3.1-fast-ext", "veo3.1-quality", "veo3.1-quality-ext", "veo3.1-lite", "veo3.1-lite-ext", "veo3.1_fast"],
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成视频", promptRequired: true, transportTaskKind: "text_to_video", slots: [], params: PARAMS, vendorParams: { apimart: PARAMS, runway: RUNWAY_PARAMS } },
    {
      id: "reference", intent: "single", vendorTerm: "参考图", hint: "参考图驱动（最多 3 张）", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [{ kind: "image_ref", label: "参考图", min: 1, max: 3, inputKey: "image_urls" }],
      params: PARAMS, vendorParams: { apimart: PARAMS, runway: RUNWAY_PARAMS },
      fixedParams: { generation_type: "reference" },
    },
    {
      id: "frame", intent: "firstlast", vendorTerm: "首尾帧", hint: "首帧（+可选尾帧）补间生成", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [
        { kind: "first_frame", label: "首帧", min: 1, max: 1 },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1 },
      ],
      // 首尾帧 → image_urls 有序扁平数组 [首url, 尾url]（位置语义，非 role 对象）。
      combineSlotsInto: { key: "image_urls", flat: true },
      params: PARAMS, vendorParams: { apimart: PARAMS, runway: RUNWAY_PARAMS },
      fixedParams: { generation_type: "frame" },
    },
  ],
  // 变体：fast（默认）/ quality / lite。modelKey = 实际发请求的 model 字符串。
  variants: [
    { id: "fast", label: "快速", modelKey: "veo3.1-fast", identifierPatterns: ["veo3.1", "veo-3.1", "veo3.1-fast-ext"] },
    // 2026-12-25 核 https://apimart.ai/model/veo-3-1：generation_type=reference 不支持 veo3.1-quality（仅 t2v / frame）。
    { id: "quality", label: "高质", modelKey: "veo3.1-quality", identifierPatterns: ["veo3.1-quality", "veo3.1-quality-ext"], allowedModeIds: ["t2v", "frame"] },
    { id: "lite", label: "轻量", modelKey: "veo3.1-lite", identifierPatterns: ["veo3.1-lite", "veo3.1-lite-ext"], allowedModeIds: ["t2v"] },
  ],
  defaultVariantId: "fast",
};
