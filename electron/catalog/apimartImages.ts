// apimart 图片模型的 curated 传输配方（6 个高频图片模型，单源）。契约见
// docs/plan/2026-06-07-apimart-curated-onboarding.md 附录 A（R5 已抓，Seedream 已真图验证）。
//
// apimart 图片创建是**扁平 body**（不像 kie 嵌在 input 里）：
//   POST /v1/images/generations  { model, prompt, size?, resolution?, image_urls? }
//   → { code:200, data:[{ status:"submitted", task_id }] }
// task_id 在 data[0].task_id（数组下标）→ create op 同时声明 response_mapping + provider_meta_mapping
// 的 task_id="data.0.task_id"（前者填 result.id，后者填 providerMeta.task_id 供轮询 URL；runtime 零改动）。
// 轮询/状态归一共用 apimartVendor 的 APIMART_IMAGE_QUERY_OP + APIMART_STATUS_MAPPING。
//
// model enum 经 catalog 行的 modelKey（body 用 {{model.modelKey}}）。档案：共享模型复用 kie 已建档案
// （标 meta.archetypeId，apimart 专属 params 由档案 vendorParams 提供，见 B 分层）；独占模型新建档案。

import type { HttpOperation, ProfileKind } from "./types";
import type { ParamMap } from "./paramTranslate";
import { APIMART_CREATE_TASK_ID_PATH, APIMART_IMAGE_QUERY_OP, APIMART_STATUS_MAPPING } from "./apimartVendor";
import "./apimartModelIds";
import { ARCHETYPE_WIRE_MODEL } from "../shared/modelArchetypes/wireModelIdentity";

const CREATE_HEADERS = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };

/** 扁平图片 create op 工厂：model+prompt 固定，bodyFields 补 size/resolution/image_urls 等（undefined 键模板引擎丢弃）。
 *  model 缺省取 catalog 行 modelKey；变体合并模型（Qwen：标准/Pro）传 VARIANT_MODEL_REF（取档案当前变体的 modelKey）。
 *  paramMap：把档案的中性 canonical 参数翻译成 apimart 字段（如 gpt-image-2 的 比例→size、清晰度档位小写）。 */
function imageCreateOp(bodyFields: Record<string, unknown>, modelRef = "{{model.modelKey}}", paramMap?: ParamMap, includePrompt = true): HttpOperation {
  return {
    method: "POST",
    // 只有引用 params.model 的那种才声明收档案所选的变体线上名（wireModelIdentity）。
    ...(modelRef === VARIANT_MODEL_REF ? { wireModel: ARCHETYPE_WIRE_MODEL } : {}),
    path: "/v1/images/generations",
    headers: CREATE_HEADERS,
    body: { model: modelRef, ...(includePrompt ? { prompt: "{{request.prompt}}" } : {}), ...bodyFields },
    response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
    provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
    ...(paramMap ? { paramMap } : {}),
  };
}

// GPT Image 2 的 apimart 翻译（铁律）：中性 比例(aspect_ratio) → apimart 的 size 字段；
// 清晰度档位小写（apimart 历史用 1k/2k/4k，中性 canonical 用 1K/2K/4K）。
// 改图比例「自动」= 不发 size（omitAuto，同 2.5 / 2.6）：官方原话「Without `size`, output resolution = input image resolution;
// with `size`, output is forced to the specified ratio」「When `size` is set to `auto`, the default ratio is `1:1`」——显式发 auto
// 出的是 1:1，不是跟输入图。只有改图 body 读 size_wire；文生图仍读 size（auto 照发）。
const GPT_IMAGE_2_APIMART_PARAM_MAP: ParamMap = {
  rules: [
    { wire: "size", from: "aspect_ratio" },
    { wire: "size_wire", fromMany: ["aspect_ratio"], transform: "omitAuto" },
    { wire: "resolution", fromMany: ["resolution"], transform: "toLowerCase" },
  ],
};

// 变体合并模型用：body model = 档案当前变体的 modelKey（{{request.params.model}}，同视频侧）。
const VARIANT_MODEL_REF = "{{request.params.model}}";

// GPT Image 2.5 的 apimart 翻译：档案（vendorParams.apimart）已直接用 apimart 的字段名 `size`，
// 只剩清晰度大小写这一件事——档案暴露 1K/2K/4K（全站一致的中性档位串），apimart 线缆要 1k/2k/4k。
// 与 GPT Image 2 的 paramMap 相比少了 size←aspect_ratio 那条改名规则（2.5 的 apimart 枚举比 kie 多 7 档，
// 无法共用一份 canonical 比例控件，故档案层就分了 vendor，不需要再改名）。
// 改图比例「auto」= 不发（omitAuto）：官方原话「For image-to-image requests, omit size to let the service calculate
// dimensions from the input aspect ratio」（2.5）/「omitting this field for still-image editing selects dimensions from the
// first input image's aspect ratio」（2.6），显式发 auto 是让上游自己挑，不是跟随原图。只有改图 body 读 size_wire；文生图仍读 size。
const GPT_IMAGE_25_APIMART_PARAM_MAP: ParamMap = {
  rules: [
    { wire: "resolution", fromMany: ["resolution"], transform: "toLowerCase" },
    { wire: "size_wire", fromMany: ["size"], transform: "omitAuto" },
  ],
};
const EDIT_SIZE_FOLLOWS_INPUT = "{{request.params.size_wire}}";

const SIZE = "{{request.params.size}}";
const RESOLUTION = "{{request.params.resolution}}";
const QUALITY = "{{request.params.quality}}"; // GPT Image 2.5 专属质量档（kie 那四个端点没有这个字段）
const BACKGROUND = "{{request.params.background}}"; // 透明/不透明/自动
const ASPECT_RATIO = "{{request.params.aspect_ratio}}";
// 「不选就不发」的比例：官方明说不要发 auto：生成框选「自动」，经 omitAuto 不产出改名后的键，body 引用它、整键丢弃。
const ASPECT_RATIO_OPTIONAL = "{{request.params.aspect_ratio_wire}}";
const OPTIONAL_ASPECT_PARAM_MAP: ParamMap = { rules: [{ wire: "aspect_ratio_wire", fromMany: ["aspect_ratio"], transform: "omitAuto" }] };
const GROUNDING = "{{request.params.grounding}}"; // FLUX 3 联网检索（FLUX 3 布尔；3.1 是字符串 off / auto / force）
const WATERMARK = "{{request.params.watermark}}";
const NSFW_CHECK = "{{request.params.nsfw_check}}"; // 提交前内容审核（官方默认 false；命中返回同步 400、不扣费）
const OUTPUT_FORMAT = "{{request.params.output_format}}";
const STEPS = "{{request.params.steps}}";
const SEED = "{{request.params.seed}}"; // 可选种子（无默认 → 未填则模板丢弃）
const NEGATIVE_PROMPT = "{{request.params.negative_prompt}}"; // 负向提示词（可选，未填则丢弃）
const IMAGE_URLS = "{{request.params.image_urls}}"; // 改图模式的输入图数组（档案 slot inputKey=image_urls）
// 图层分离（Seedream 5.5 / 5.0 Pro）：只在图层分离方式里有值（固定参数开关 + 该方式的三个控件），普通改图这几个键都不存在、整键丢弃，
// 普通改图的报文一个字节不变。档案方式见 shared/modelArchetypes/modeForInputs.ts 的图层分离段；清晰度档存 layer_size，在这里写成 wire 的 size。
const LAYER_DECOMPOSITION = "{{request.params.layer_decomposition}}";
const LAYER_DECOMPOSITION_OPTIONS = "{{request.params.layer_decomposition_options}}";
const SEEDREAM_LAYER_PARAM_MAP: ParamMap = {
  rules: [
    { wire: "layer_decomposition", fromMany: ["layer_decomposition"], transform: "toBoolean" },
    { wire: "layer_decomposition_options", fromMany: ["layer_count", "text_recognition"], transform: "layerDecompositionOptions" },
    { wire: "size", from: "layer_size" },
  ],
};
// 5.0 Pro 的图层分离只有开关（层数写死、不识别文字、清晰度走上游默认）。
const SEEDREAM_PRO_LAYER_PARAM_MAP: ParamMap = {
  rules: [{ wire: "layer_decomposition", fromMany: ["layer_decomposition"], transform: "toBoolean" }],
};

// FLUX 3.1 图像：官方「width 和 height 必须一起传；精确尺寸与 resolution、aspect_ratio 二选一」。两个都填了就不发清晰度和比例；
// 只填一个时照发，让上游按文档回 400（不建任务不扣费），不悄悄丢掉创作者填的那个数。
const FLUX_31_PARAM_MAP: ParamMap = {
  rules: [
    { wire: "width_wire", fromMany: ["custom_width"], transform: "toOptionalNumber" },
    { wire: "height_wire", fromMany: ["custom_height"], transform: "toOptionalNumber" },
    { wire: "resolution_wire", fromMany: ["resolution", "custom_width", "custom_height"], transform: "omitWithCustomSize" },
    { wire: "aspect_ratio_wire", fromMany: ["aspect_ratio", "custom_width", "custom_height"], transform: "omitWithCustomSize" },
  ],
};
const FLUX_31_BODY = {
  mode: "{{request.params.mode}}", resolution: "{{request.params.resolution_wire}}", aspect_ratio: ASPECT_RATIO_OPTIONAL,
  width: "{{request.params.width_wire}}", height: "{{request.params.height_wire}}", grounding: GROUNDING, output_format: OUTPUT_FORMAT,
  safety_tolerance: "{{request.params.safety_tolerance}}", nsfw_check: NSFW_CHECK,
};

const NB3_PARAM_MAP: ParamMap = {
  rules: [{ wire: "google_search", fromMany: ["google_search", "google_image_search"], transform: "anyTrue" }],
};

/** 一个 apimart 图片模型的 curated 定义：catalog 行（modelKey=apimart enum）+ 档案指针 + 1~3 条 mapping。 */
export type ApimartImageModel = {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  mappings: { id: string; taskKind: ProfileKind; modeId?: string; name: string; create: HttpOperation }[];
};

/** t2i + edit (+ 可选 upscale) mapping（共享同一 query/status）。modelKey 精确路由（同 vendor 同桶不撞）。 */
function imageModel(p: {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  /** body 的 model 字段引用。缺省 {{model.modelKey}}；变体合并模型传 VARIANT_MODEL_REF。 */
  modelRef?: string;
  t2iBody: Record<string, unknown>;
  editBody?: Record<string, unknown>; // 省略 = 该模型仅文生图（imagen / z-image）
  /** 仅服务 `upscale` 模式的独立映射（不传 prompt，避免 Ext 等通道 400）。 */
  upscaleBody?: Record<string, unknown>;
  /** 中性 canonical → apimart 字段的翻译（如 gpt-image-2）。缺省 = 档案 params 键即 apimart 字段名（透传）。 */
  paramMap?: ParamMap;
  /** 只给改图那条 mapping 的翻译（图层分离只走改图端点）；缺省用 paramMap。 */
  editParamMap?: ParamMap;
  upscaleParamMap?: ParamMap;
  requestTransform?: string;
  editRequestTransform?: string;
}): ApimartImageModel {
  const mappings: ApimartImageModel["mappings"] = [
    {
      id: `seed-apimart-${p.archetypeId}-text_to_image`,
      taskKind: "text_to_image",
      name: `${p.labelZh} · 文生图`,
      create: imageCreateOp(p.t2iBody, p.modelRef, p.paramMap),
    },
  ];
  if (p.editBody) {
    mappings.push({
      id: `seed-apimart-${p.archetypeId}-image_edit`,
      taskKind: "image_edit",
      name: `${p.labelZh} · 改图`,
      create: imageCreateOp(p.editBody, p.modelRef, p.editParamMap ?? p.paramMap),
    });
  }
  if (p.upscaleBody) {
    mappings.push({
      id: `seed-apimart-${p.archetypeId}-upscale-image_edit`,
      taskKind: "image_edit",
      modeId: "upscale",
      name: `${p.labelZh} · 放大`,
      create: imageCreateOp(p.upscaleBody, p.modelRef, p.upscaleParamMap, false),
    });
  }
  for (const mapping of mappings) {
    if (p.requestTransform) mapping.create.request_transform = p.requestTransform;
  }
  if (p.editRequestTransform) {
    const editMapping = mappings.find((mapping) => mapping.taskKind === "image_edit" && !mapping.modeId);
    if (editMapping) editMapping.create.request_transform = p.editRequestTransform;
  }
  return { modelKey: p.modelKey, labelZh: p.labelZh, archetypeId: p.archetypeId, mappings };
}

/** apimart 图片模型（单源；seedBuiltins 据此注册 catalog 行 + mapping）。 */
export const APIMART_IMAGE_MODELS: ApimartImageModel[] = [
  // Seedream 5.0 Pro（2026-07-29 照 docs.apimart.ai seedream-5-0-pro/generation.md 对账）：
  // ≤10 张参考图多参一图（首张免费）；resolution 仅 1K/2K（3K/4K 会 400）→ 独立档案不与 4.5 共享。
  imageModel({
    modelKey: "doubao-seedream-5-0-pro", labelZh: "Seedream 5.0 Pro", archetypeId: "seedream-5-pro",
    requestTransform: "apimart-canonical-model-id",
    t2iBody: { size: SIZE, resolution: RESOLUTION, output_format: OUTPUT_FORMAT, watermark: WATERMARK, nsfw_check: NSFW_CHECK },
    editBody: { size: SIZE, resolution: RESOLUTION, background: BACKGROUND, output_format: OUTPUT_FORMAT, watermark: WATERMARK, nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS, layer_decomposition: LAYER_DECOMPOSITION },
    editParamMap: SEEDREAM_PRO_LAYER_PARAM_MAP,
  }),
  // Seedream 5.5（2026-11-12 照 docs.apimart.ai seedream-5-5/generation.md 对账，能力表见 docs/models/capabilities/seedream-5-5.md）。
  imageModel({
    modelKey: "seedream-5-5", labelZh: "Seedream 5.5", archetypeId: "seedream-5-5",
    t2iBody: { size: SIZE, resolution: RESOLUTION, background: BACKGROUND, output_format: OUTPUT_FORMAT, watermark: WATERMARK, nsfw_check: NSFW_CHECK },
    editBody: {
      size: SIZE, resolution: RESOLUTION, background: BACKGROUND, output_format: OUTPUT_FORMAT, watermark: WATERMARK, nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS,
      layer_decomposition: LAYER_DECOMPOSITION, layer_decomposition_options: LAYER_DECOMPOSITION_OPTIONS,
    },
    editParamMap: SEEDREAM_LAYER_PARAM_MAP,
  }),
  // 共享档案（kie 已建）：Seedream / GPT-Image-2（Nano Banana 第一代 2026-12-05 下架，见 electron/shared/modelRetirement.ts） —— apimart 专属 params 由档案 vendorParams 提供。
  imageModel({
    modelKey: "doubao-seedream-4.5", labelZh: "Seedream 4.5", archetypeId: "seedream",
    requestTransform: "apimart-canonical-model-id",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  // Nano Banana 2（2026-08-26 照 docs.apimart.ai gemini-3.1-flash/generation.md 对账）：
  // **≤14 张参考图**（全市场最多，直接服务跨镜身份一致性）；resolution 0.5K/1K/2K/4K，档案只暴露 1K/2K/4K
  // （取与 kie 的交集，见 nanoBanana2.ts）。这里选 `gemini-3.1-flash-image-preview`（别名 nano-banana-2-ext）
  // 而非 `-official`：文档同页两条同契约，ext 是常规通道；official 走官方直连、贵且限流严，
  // 需要时用户可自建自定义模型指过去，不占 curated 名额（D4 极简）。
  imageModel({
    modelKey: "gemini-3.1-flash-image-preview", labelZh: "Nano Banana 2", archetypeId: "nano-banana-2",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "gpt-image-2", labelZh: "GPT Image 2", archetypeId: "gpt-image-2",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    // GPT 档案改图槽 inputKey=input_urls（kie 契约），apimart 字段名是 image_urls → 值读 input_urls。
    editBody: { size: EDIT_SIZE_FOLLOWS_INPUT, resolution: RESOLUTION, image_urls: "{{request.params.input_urls}}" },
    // 铁律迁移：gpt-image-2 已中性化（档案 params=比例+清晰度），apimart 字段是 size/resolution → 翻译。
    paramMap: GPT_IMAGE_2_APIMART_PARAM_MAP,
  }),
  // GPT Image 2.5（2026-09-18 照 docs.apimart.ai gpt-image-2.5/generation.md 对账）：
  // **单 model id 双模式**（给 image_urls 即改图，≤16 张）→ modelRef 取行 modelKey；
  // Flare(快) / Sunburst(精修) 是两个并列产品、两份档案（kie 侧那四个拆分 id 见 kieImages2026）。
  // ⚠️ 改图输入图 apimart 叫 `image_urls`，档案槽 inputKey 是 kie 契约名 `input_urls` → 这里做键名转接
  //    （同 gpt-image-2 那行）。抄成 `image_urls: IMAGE_URLS` 会静默丢掉所有参考图。
  // ⚠️ quality 只在 apimart 有（档案 vendorParams.apimart 声明），故只能出现在这两行、不能进 kie 的 body。
  imageModel({
    modelKey: "gpt-image-2.5-flare", labelZh: "GPT Image 2.5 Flare", archetypeId: "gpt-image-2.5-flare",
    t2iBody: { size: SIZE, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND },
    editBody: { size: EDIT_SIZE_FOLLOWS_INPUT, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND, image_urls: "{{request.params.input_urls}}" },
    paramMap: GPT_IMAGE_25_APIMART_PARAM_MAP,
  }),
  imageModel({
    modelKey: "gpt-image-2.5-sunburst", labelZh: "GPT Image 2.5 Sunburst", archetypeId: "gpt-image-2.5-sunburst",
    t2iBody: { size: SIZE, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND },
    editBody: { size: EDIT_SIZE_FOLLOWS_INPUT, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND, image_urls: "{{request.params.input_urls}}" },
    paramMap: GPT_IMAGE_25_APIMART_PARAM_MAP,
  }),
  // GPT Image 2.6 Flare / Sunburst（2026-12-10 照 docs.apimart.ai gpt-image-2.6/generation.md 对齐 R5.1）：
  // 补齐 complexity / n / output_format(png|jpeg|webp) / moderation / nsfw_check，以及改图侧 mask_url / markup_url（互斥守卫）。
  imageModel({
    modelKey: "gpt-image-2.6-flare", labelZh: "GPT Image 2.6 Flare", archetypeId: "gpt-image-2.6-flare",
    t2iBody: {
      size: SIZE, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND,
      complexity: "{{request.params.complexity}}", n: "{{request.params.n}}", output_format: OUTPUT_FORMAT,
      moderation: "{{request.params.moderation}}", nsfw_check: NSFW_CHECK,
    },
    editBody: {
      size: EDIT_SIZE_FOLLOWS_INPUT, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND,
      complexity: "{{request.params.complexity}}", n: "{{request.params.n}}", output_format: OUTPUT_FORMAT,
      moderation: "{{request.params.moderation}}", nsfw_check: NSFW_CHECK,
      image_urls: "{{request.params.input_urls}}", mask_url: "{{request.params.mask_url}}", markup_url: "{{request.params.markup_url}}",
    },
    paramMap: GPT_IMAGE_25_APIMART_PARAM_MAP,
    editRequestTransform: "apimart-gpt-image-26-edit",
  }),
  imageModel({
    modelKey: "gpt-image-2.6-sunburst", labelZh: "GPT Image 2.6 Sunburst", archetypeId: "gpt-image-2.6-sunburst",
    t2iBody: {
      size: SIZE, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND,
      complexity: "{{request.params.complexity}}", n: "{{request.params.n}}", output_format: OUTPUT_FORMAT,
      moderation: "{{request.params.moderation}}", nsfw_check: NSFW_CHECK,
    },
    editBody: {
      size: EDIT_SIZE_FOLLOWS_INPUT, resolution: RESOLUTION, quality: QUALITY, background: BACKGROUND,
      complexity: "{{request.params.complexity}}", n: "{{request.params.n}}", output_format: OUTPUT_FORMAT,
      moderation: "{{request.params.moderation}}", nsfw_check: NSFW_CHECK,
      image_urls: "{{request.params.input_urls}}", mask_url: "{{request.params.mask_url}}", markup_url: "{{request.params.markup_url}}",
    },
    paramMap: GPT_IMAGE_25_APIMART_PARAM_MAP,
    editRequestTransform: "apimart-gpt-image-26-edit",
  }),
  // ── 2026-11-07 最新代补齐（各自照 docs.apimart.ai 当日官方页对账；单 model id 双模式，给 image_urls 即改图）──
  // Nano Banana 2.1：official（token 计费，n 1–4）/ Ext（逐张计费，n 只能 1）；Nano Banana 2 是上一代，保留可选。
  imageModel({
    modelKey: "gemini-nano-banana-2.1", labelZh: "Nano Banana 2.1", archetypeId: "gemini-nano-banana-2.1",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "gemini-nano-banana-2.1-ext", labelZh: "Nano Banana 2.1 Ext", archetypeId: "gemini-nano-banana-2.1-ext",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  // Nano Banana 3（2026-12-10 照 docs.apimart.ai gemini-nano-banana-3/generation.md 对齐 R5.1）：
  // 官方通道比例 size、Ext 比例 aspect_ratio；两边都带 放大 modeId="upscale" 映射（禁发 size/aspect_ratio/background/thinking_level/media_resolution/搜索，Ext 不带 prompt）。
  imageModel({
    modelKey: "gemini-nano-banana-3", labelZh: "Nano Banana 3", archetypeId: "gemini-nano-banana-3",
    t2iBody: {
      size: SIZE, resolution: RESOLUTION, n: "{{request.params.n}}", background: BACKGROUND, output_format: OUTPUT_FORMAT,
      thinking_level: "{{request.params.thinking_level}}", google_search: "{{request.params.google_search}}",
      google_image_search: "{{request.params.google_image_search}}", nsfw_check: NSFW_CHECK,
    },
    editBody: {
      size: SIZE, resolution: RESOLUTION, n: "{{request.params.n}}", background: BACKGROUND, output_format: OUTPUT_FORMAT,
      thinking_level: "{{request.params.thinking_level}}", media_resolution: "{{request.params.media_resolution}}",
      google_search: "{{request.params.google_search}}", google_image_search: "{{request.params.google_image_search}}",
      nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS, mask_url: "{{request.params.mask_url}}",
    },
    upscaleBody: {
      task: "{{request.params.task}}", resolution: RESOLUTION, output_format: OUTPUT_FORMAT, nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS,
    },
    paramMap: NB3_PARAM_MAP,
    editRequestTransform: "apimart-nano-banana-3-edit",
  }),
  imageModel({
    modelKey: "gemini-nano-banana-3-ext", labelZh: "Nano Banana 3 Ext", archetypeId: "gemini-nano-banana-3-ext",
    t2iBody: {
      aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, background: BACKGROUND, output_format: OUTPUT_FORMAT,
      thinking_level: "{{request.params.thinking_level}}", google_search: "{{request.params.google_search}}",
      image_search: "{{request.params.image_search}}", nsfw_check: NSFW_CHECK,
    },
    editBody: {
      aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, background: BACKGROUND, output_format: OUTPUT_FORMAT,
      thinking_level: "{{request.params.thinking_level}}", media_resolution: "{{request.params.media_resolution}}",
      google_search: "{{request.params.google_search}}", image_search: "{{request.params.image_search}}",
      nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS,
    },
    upscaleBody: {
      generation_type: "{{request.params.generation_type}}", resolution: RESOLUTION, output_format: OUTPUT_FORMAT, nsfw_check: NSFW_CHECK, image_urls: IMAGE_URLS,
    },
  }),
  // Nano Banana Lite（Gemini 3.1 最便宜档）：只出 1K，不发 resolution；ratio 字段 size。
  imageModel({
    modelKey: "gemini-3.1-flash-lite-image", labelZh: "Nano Banana Lite", archetypeId: "gemini-3.1-flash-lite-image",
    t2iBody: { size: SIZE },
    editBody: { size: SIZE, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "gemini-3.1-flash-lite-image-ext", labelZh: "Nano Banana Lite Ext", archetypeId: "gemini-3.1-flash-lite-image-ext",
    t2iBody: { size: SIZE },
    editBody: { size: SIZE, image_urls: IMAGE_URLS },
  }),
  // FLUX 3：字段名 aspect_ratio（官方 size 只是它的兼容别名，二选一，只发一个）；标准版带 grounding，Klein 带 steps / seed / output_format。
  imageModel({
    modelKey: "flux-3-image", labelZh: "FLUX 3", archetypeId: "flux-3-image",
    t2iBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, grounding: GROUNDING },
    editBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, grounding: GROUNDING, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "flux-3-image-klein", labelZh: "FLUX 3 Klein", archetypeId: "flux-3-image-klein",
    t2iBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, output_format: OUTPUT_FORMAT, steps: STEPS, seed: SEED },
    editBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, output_format: OUTPUT_FORMAT, steps: STEPS, seed: SEED, image_urls: IMAGE_URLS },
  }),
  // FLUX 3.1（2026-12-22 照 docs.apimart.ai flux-3.1-image/generation.md，能力表 docs/models/capabilities/flux-3-1-image.md）。
  imageModel({
    modelKey: "flux-3.1-image", labelZh: "FLUX 3.1", archetypeId: "flux-3.1-image",
    t2iBody: FLUX_31_BODY,
    editBody: { ...FLUX_31_BODY, image_urls: IMAGE_URLS, mask_url: "{{request.params.mask_url}}" },
    paramMap: FLUX_31_PARAM_MAP,
  }),
  // Grok Imagine Image 2.0 官方通道：quality 只在文生图发（官方：带 image_urls 时不能发）。
  imageModel({
    modelKey: "grok-imagine-image-2.0", labelZh: "Grok Imagine Image 2.0 官方", archetypeId: "grok-imagine-image-2.0-official",
    t2iBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, quality: QUALITY },
    editBody: { aspect_ratio: ASPECT_RATIO, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "hy-image-v3.5-preview", labelZh: "混元图像 3.5", archetypeId: "hy-image-v3.5-preview",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  // Muse Image Ext：比例没选就不发（官方不收 auto，也不收 resolution）。
  imageModel({
    modelKey: "muse-image-ext", labelZh: "Muse Image", archetypeId: "muse-image-ext",
    t2iBody: { aspect_ratio: ASPECT_RATIO_OPTIONAL },
    editBody: { aspect_ratio: ASPECT_RATIO_OPTIONAL, image_urls: IMAGE_URLS },
    paramMap: OPTIONAL_ASPECT_PARAM_MAP,
  }),
  // 万相 2.7 图像：改图比例跟随最后一张输入图，所以改图 body 不发 size。
  imageModel({
    modelKey: "wan2.7-image", labelZh: "万相 2.7 图像", archetypeId: "wan2.7-image",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  imageModel({
    modelKey: "wan2.7-image-pro", labelZh: "万相 2.7 图像 Pro", archetypeId: "wan2.7-image-pro",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { resolution: RESOLUTION, image_urls: IMAGE_URLS },
  }),
  // Gemini 3 Pro Image（2026-09-18 照 docs.apimart.ai gemini-3-pro/generation.md 对账）：
  // 复用已有档案 `gemini-image-3-pro`（原只有 Runway 一条线，见 runwayNativeImage.ts 文件头的
  // 「日后别家也提供同一模型，原地加 identifierPatterns + vendorParams 即可」）——P4：档案是模型身份。
  // 参考图上限 14（两家一致，是模型本身的能力）。档案槽 inputKey 沿用 Runway 契约名 `reference_image_urls`
  // → 这里转接成 apimart 的 `image_urls`。resolution 此处是**大写** 1K/2K/4K（文档如此），不加小写 paramMap。
  // 选 `-preview`（常规通道）不选 `-official`：同 nano-banana-2 的既有拍板（D4，见档案注释）。
  imageModel({
    modelKey: "gemini-3-pro-image-preview", labelZh: "Gemini 3 Pro 图像", archetypeId: "gemini-image-3-pro",
    t2iBody: { size: SIZE, resolution: RESOLUTION },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: "{{request.params.reference_image_urls}}" },
  }),
  // Grok Imagine 2.0 Ext（2026-09-18 照 docs.apimart.ai grok-imagine-2.0-ext/generation.md 对账）：
  // 同样复用已有档案 `grok-imagine-image-2`（Runway 那条线是同一个产品）。
  // ⚠️ **只有 t2i，没有 editBody**——文档白纸黑字「Not supported: Image-to-image」。这是拒绝不是缺漏，
  //    补一条改图 mapping 等于造一个永远 400 的入口。
  // ⚠️ 不发 resolution：该模型只认 `"quality"` 一个值，档案因此不声明该控件（见档案注释）。
  imageModel({
    modelKey: "grok-imagine-2.0-ext", labelZh: "Grok Imagine 2.0", archetypeId: "grok-imagine-image-2",
    t2iBody: { size: SIZE },
  }),
  // 独占档案（apimart 专属，新建）：Qwen-Image / Z-Image-Turbo。
  // Imagen 4 已退役（2026-07-30：上游 Google 确定性 404，见 seedBuiltins 的 RETIRED_APIMART_IMAGE_*）
  // —— curated 与退役清单**互斥**，别在这儿加回来，否则每次启动 reconcileModels 插回、prune 再删，
  // 来回抖。上游修好要恢复：这里加回 + 那边两条删掉，一次 commit。
  // Qwen-Image：变体（标准 qwen-image-2.0 / Pro qwen-image-2.0-pro）→ body model 取 {{request.params.model}}。
  imageModel({
    modelKey: "qwen-image-2.0", labelZh: "Qwen-Image 2.0", archetypeId: "qwen-image", modelRef: VARIANT_MODEL_REF,
    t2iBody: { size: SIZE, resolution: RESOLUTION, negative_prompt: NEGATIVE_PROMPT },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS, negative_prompt: NEGATIVE_PROMPT },
  }),
  // Qwen-Image 3.0（2026-08-26 照 docs.apimart.ai qwen-image-3.0/generation.md 对账）：
  // 变体标准/Pro（Pro 强于密集排版与文字渲染）→ body model 取 {{request.params.model}}。
  // ⚠️ 改图参考图**只收 1–3 张**（2.0 是 4 张，别照抄）——档案槽已按 3 收口。
  imageModel({
    modelKey: "qwen-image-3.0", labelZh: "Qwen-Image 3.0", archetypeId: "qwen-image-3", modelRef: VARIANT_MODEL_REF,
    t2iBody: { size: SIZE, resolution: RESOLUTION, negative_prompt: NEGATIVE_PROMPT },
    editBody: { size: SIZE, resolution: RESOLUTION, image_urls: IMAGE_URLS, negative_prompt: NEGATIVE_PROMPT },
  }),
  imageModel({
    modelKey: "z-image-turbo", labelZh: "Z-Image Turbo", archetypeId: "z-image-turbo",
    t2iBody: { size: SIZE, resolution: RESOLUTION }, // 仅 t2i
  }),
];

/** 所有 apimart 图片 mapping 共用的轮询 + 状态归一（seedBuiltins 注册时套上）。 */
export const APIMART_IMAGE_QUERY = APIMART_IMAGE_QUERY_OP;
export const APIMART_IMAGE_STATUS = APIMART_STATUS_MAPPING;
