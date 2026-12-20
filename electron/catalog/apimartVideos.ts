// apimart 视频模型的 curated 传输配方（11 个高频视频模型，单源）。契约见
// docs/plan/2026-06-07-apimart-curated-onboarding.md 附录 A（R5 抓 + Sora 2 已真 mp4 验证）；
// VEO 3.1 的别名/范围归一参考 R6 对标（Infinite-Canvas 的 apimart_veo31_* helper）。
// 2026-07-29 增补（各自照 docs.apimart.ai 当日文档对账）：Vidu Q3（参考生，无 t2v）、可灵 3.0 Turbo、
// HappyHorse 1.1（单 model 字段自动路由）、Wan 2.7 升级角色参考（wan2.7-r2v，per-mode modelEnum 通道）。
//
// apimart 视频创建是扁平 body：POST /v1/videos/generations { model, prompt, <按模型不同的字段> }
//   → { code:200, data:[{ status:"submitted", task_id }] }。轮询/结果与图片同构（已验证视频结果
//   在 data.result.videos[0].url[0]，url 是嵌套数组）→ 共用 apimartVendor 的 APIMART_VIDEO_QUERY_OP。
//
// 字段名分歧（这正是每条 mapping 各自翻译的原因）：
//   比例：aspect_ratio(veo/kling) · size(seedance/wan) · 无(hailuo)
//   清晰度：resolution(多数) · mode(kling)
//   图生视频：image_urls 数组(多数) · first_frame_image 字符串(hailuo)
//   音频：audio(kling) · generate_audio(seedance)

import type { HttpOperation, ProfileKind } from "./types";
import type { ParamMap } from "./paramTranslate";
import { APIMART_CREATE_TASK_ID_PATH, APIMART_STATUS_MAPPING, APIMART_VIDEO_QUERY_OP } from "./apimartVendor";
import "./apimartMinimaxH3";
import "./apimartModelIds";
import { ARCHETYPE_WIRE_MODEL } from "../shared/modelArchetypes/wireModelIdentity";
import { SAMPLE_FINAL_MODE_ID } from "../shared/videoCapabilities/sampleMode";

const CREATE_HEADERS = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };

// model 字段缺省取 catalog 行 modelKey；变体合并的模型（Seedance：1 catalog 行 + 3 变体）改取
// {{request.params.model}}（值来自档案当前变体的 modelKey，同 happyhorse modelEnum 通道）。
function videoCreateOp(bodyFields: Record<string, unknown>, modelRef = "{{model.modelKey}}", paramMap?: ParamMap): HttpOperation {
  return {
    method: "POST",
    // 只有引用 params.model 的那种才声明收档案所选的变体线上名（wireModelIdentity）。
    ...(modelRef === VARIANT_MODEL_REF ? { wireModel: ARCHETYPE_WIRE_MODEL } : {}),
    path: "/v1/videos/generations",
    headers: CREATE_HEADERS,
    body: { model: modelRef, prompt: "{{request.prompt}}", ...bodyFields },
    response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
    provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
    ...(paramMap ? { paramMap } : {}),
  };
}

// 变体合并模型用：body model = 档案当前变体的 modelKey（{{request.params.model}}）。
const VARIANT_MODEL_REF = "{{request.params.model}}";

// 通用 snake 参数引用（值取自档案控件/槽，键 = 各模型 apimart 字段名）。
const ASPECT = "{{request.params.aspect_ratio}}";
// 「不选就不发」的比例（官方明说不要发 auto：选「自动」经 omitAuto 不产出改名后的键，body 引用它、整键丢弃）。
const ASPECT_OPTIONAL = "{{request.params.aspect_ratio_wire}}";
const OPTIONAL_ASPECT_PARAM_MAP: ParamMap = { rules: [{ wire: "aspect_ratio_wire", fromMany: ["aspect_ratio"], transform: "omitAuto" }] };
const MAGI_2_PARAM_MAP: ParamMap = {
  rules: [{ wire: "enhance_prompt_wire", fromMany: ["enhance_prompt"], transform: "toOptionalBoolean" }],
};
const SIZE = "{{request.params.size}}";
const RESOLUTION = "{{request.params.resolution}}";
const QUALITY = "{{request.params.quality}}";
const DURATION = "{{request.params.duration}}";
const MODE = "{{request.params.mode}}";
const AUDIO = "{{request.params.audio}}";
const GEN_AUDIO = "{{request.params.generate_audio}}";
const IMAGE_URLS = "{{request.params.image_urls}}"; // image_ref 槽 inputKey=image_urls
const VIDEO_URLS = "{{request.params.video_urls}}"; // seedance 全能参考 video_ref 槽 inputKey=video_urls
const AUDIO_URLS = "{{request.params.audio_urls}}"; // seedance 全能参考 audio_ref 槽 inputKey=audio_urls
const FIRST_FRAME_IMAGE = "{{request.params.first_frame_image}}"; // hailuo first_frame 槽 inputKey=first_frame_image
const LAST_FRAME_IMAGE = "{{request.params.last_frame_image}}"; // 尾帧槽 inputKey=last_frame_image
const SEED = "{{request.params.seed}}"; // 可选种子（无默认 → 未填则模板丢弃）
const RETURN_LAST_FRAME = "{{request.params.return_last_frame}}"; // Seedance 2.5 独有：返回尾帧图
const NEGATIVE_PROMPT = "{{request.params.negative_prompt}}"; // 负向提示词（可选，未填则丢弃）
const GENERATION_TYPE = "{{request.params.generation_type}}"; // 首尾帧/参考图模式标记（mode.fixedParams 注入，Veo/Omni/Wan 3.0）
const WATERMARK = "{{request.params.watermark}}"; // 水印开关（Wan 3.0，官方默认 false）
// 首尾帧角色数组：整串一个 {{}} → 模板引擎原样透传 [{url,role}] 不 stringify（同 kie 整串透传）。
// 由 archetypeMeta combineSlotsInto 在构造层组装，与 image_urls 互斥（同 body，非当前模式键自动丢）。
const IMAGE_WITH_ROLES = "{{request.params.image_with_roles}}";

// Seedance 三变体共享的 body 形状（单源 P1，见下方 APIMART_VIDEO_MODELS 注释）。
const SEEDANCE_T2V_BODY = { size: SIZE, resolution: RESOLUTION, duration: DURATION, seed: SEED, generate_audio: GEN_AUDIO };
const SEEDANCE_I2V_BODY = { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS, image_with_roles: IMAGE_WITH_ROLES, seed: SEED, generate_audio: GEN_AUDIO };

const H3_REGENERATION_CREATE_OP: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  headers: CREATE_HEADERS,
  body: { model: "{{model.modelKey}}", source_task_id: "{{request.params.source_task_id}}" },
  response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
};

// Seedance 2.5 两条映射的 body（普通行和样片行共用这一份，P1 单源）：
// watermark / output_format 是 2.5 页新列的字段；omni_reference_task_type 由视频编辑 / 续写方式的 fixedParams 注入（其余方式不带，保持 auto）。
const SEEDANCE_2_5_EXTRA_BODY = { return_last_frame: RETURN_LAST_FRAME, watermark: WATERMARK, output_format: "{{request.params.output_format}}", nsfw_check: "{{request.params.nsfw_check}}" };
const SEEDANCE_2_5_T2V_BODY = { ...SEEDANCE_T2V_BODY, ...SEEDANCE_2_5_EXTRA_BODY };
const SEEDANCE_2_5_I2V_BODY = { ...SEEDANCE_I2V_BODY, ...SEEDANCE_2_5_EXTRA_BODY, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" };
// Seedance 2.6（docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md，2026-12-20 取）：键和 2.5 相同，多一个 web_search 布尔。
// 另起常量，不往 2.5 共用的那份里加键（2.5 发了 web_search 是没核过的键）。
const SEEDANCE_2_6_EXTRA_BODY = { ...SEEDANCE_2_5_EXTRA_BODY, web_search: "{{request.params.web_search}}" };
const SEEDANCE_2_6_T2V_BODY = { ...SEEDANCE_T2V_BODY, ...SEEDANCE_2_6_EXTRA_BODY };
const SEEDANCE_2_6_I2V_BODY = { ...SEEDANCE_I2V_BODY, ...SEEDANCE_2_6_EXTRA_BODY, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" };

// Seedance 2.5 样片转成片（docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation，2026-11-26 取）：
// 「draft_task_id: Generate a 1080p final video from a completed draft」，继承字段「do not resend」「even identical values return 400」
// → body 只有 model / draft_task_id / resolution，不经 videoCreateOp（那里固定塞 prompt），照 H3 再生成的写法。
const SEEDANCE_2_5_SAMPLE_FINAL_CREATE_OP: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  headers: CREATE_HEADERS,
  body: { model: "{{model.modelKey}}", draft_task_id: "{{request.params.draft_task_id}}", resolution: RESOLUTION },
  response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  request_transform: "apimart-canonical-model-id",
};

export type ApimartVideoModel = {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  /** `modeId`：只服务档案里这一个方式的映射（样片行的出高清）；不写 = 服务这个任务种类的其余方式。 */
  mappings: { id: string; taskKind: ProfileKind; modeId?: string; name: string; create: HttpOperation }[];
};

function videoModel(p: {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  /** mapping id 的稳定后缀。缺省 = archetypeId（每模型唯一时够用）。 */
  idKey?: string;
  /** body 的 model 字段引用。缺省 {{model.modelKey}}；变体合并模型传 VARIANT_MODEL_REF。 */
  modelRef?: string;
  /** 模板渲染后、HTTP 发送前的具名请求护栏。 */
  requestTransform?: string;
  /** 省略 = 该模型无纯文生模式（Vidu Q3 参考生：image_urls 必填，只有 i2v mapping）。 */
  t2vBody?: Record<string, unknown>;
  i2vBody?: Record<string, unknown>;
  /**
   * i2v 收到也不发的键（明示 drop）。档案图生已不声明它们（面板不显示），这里只为「调用方照旧带来」时不发、也不拒：
   * Agent / MCP 无界面请求不过方式参数 owner，严格的生成提供方见到映射不认的键会整单拒（apimartGenerationProjection）。
   */
  i2vDrops?: string[];
  /** 两个方式共用的参数翻译（如「不选就不发」的比例）；i2v 同时有 i2vDrops 时 drops 并入。 */
  paramMap?: ParamMap;
}): ApimartVideoModel {
  const idKey = p.idKey ?? p.archetypeId;
  const mappings: ApimartVideoModel["mappings"] = [];
  if (p.t2vBody) {
    const create = videoCreateOp(p.t2vBody, p.modelRef, p.paramMap);
    if (p.requestTransform) create.request_transform = p.requestTransform;
    mappings.push({ id: `seed-apimart-${idKey}-text_to_video`, taskKind: "text_to_video", name: `${p.labelZh} · 文生视频`, create });
  }
  if (p.i2vBody) {
    const create = videoCreateOp(p.i2vBody, p.modelRef, p.i2vDrops?.length ? { ...(p.paramMap ?? { rules: [] }), drops: p.i2vDrops } : p.paramMap);
    if (p.requestTransform) create.request_transform = p.requestTransform;
    mappings.push({ id: `seed-apimart-${idKey}-image_to_video`, taskKind: "image_to_video", name: `${p.labelZh} · 图生视频`, create });
  }
  return { modelKey: p.modelKey, labelZh: p.labelZh, archetypeId: p.archetypeId, mappings };
}

function withMapping(model: ApimartVideoModel, mapping: ApimartVideoModel["mappings"][number]): ApimartVideoModel {
  return { ...model, mappings: [...model.mappings, mapping] };
}

/** apimart 视频模型（单源）。 */
export const APIMART_VIDEO_MODELS: ApimartVideoModel[] = [
  // Vidu Q3（2026-07-29）：参考生视频，1-7 张参考图必填、无纯文生 → 只种 i2v mapping。
  // 变体（标准 viduq3 / Mix viduq3-mix）→ body model 取 {{request.params.model}}。
  videoModel({
    modelKey: "viduq3", labelZh: "Vidu Q3", archetypeId: "vidu-q3", modelRef: VARIANT_MODEL_REF,
    i2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, image_urls: IMAGE_URLS, seed: SEED },
  }),
  // 可灵 3.0 Turbo（2026-07-29）：无画质档（resolution 代替 mode），图生=单张 first_frame_image 字符串、
  // 比例随首帧（i2v 不声明 aspect_ratio，无需 drop）。watermark 不发=默认无。
  videoModel({
    modelKey: "kling-3.0-turbo", labelZh: "可灵 3.0 Turbo", archetypeId: "kling-3.0-turbo",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE },
  }),
  // HappyHorse 1.1（2026-07-29）：单 model id，上游按字段自动路由（first_frame_image=图生 /
  // image_urls 1-9=角色参考）。i2v/ref 共用一条 i2v mapping：互斥由 M2 模式投影保证（非当前模式键不进 body）；
  // size 仅 t2v/ref 模式声明（图生被官方忽略→不声明不发，同 body 键自动丢）。
  videoModel({
    modelKey: "happyhorse-1.1", labelZh: "HappyHorse 1.1", archetypeId: "happyhorse-1.1",
    t2vBody: { resolution: RESOLUTION, size: SIZE, duration: DURATION, seed: SEED },
    i2vBody: { resolution: RESOLUTION, size: SIZE, duration: DURATION, seed: SEED, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS },
  }),
  // Grok Imagine 1.5：文生/图生共用标准视频端点。图生最多 7 图，比例自动跟随参考图，故不发 size。
  videoModel({
    modelKey: "grok-imagine-1.5-video-apimart", labelZh: "Grok Imagine 1.5", archetypeId: "grok-imagine-1.5-video",
    requestTransform: "apimart-canonical-model-id",
    t2vBody: { size: SIZE, quality: QUALITY, duration: DURATION },
    i2vBody: { quality: QUALITY, duration: DURATION, image_urls: IMAGE_URLS },
  }),
  // Sora 2 已退役（2026-09-28，OpenAI 于 2026-09-24 关停 Sora 2 与 Videos API）：这里删掉的同时，
  // seedBuiltins 的退役清单把老装机里已落盘的那一行摘掉——两处必须同删，否则启动时插回来来回抖。
  // Veo 3.1：变体（fast/quality/lite）→ {{request.params.model}}。i2v 含 generation_type（reference 参考图 /
  // frame 首尾帧，由 mode.fixedParams 注入）；duration 固定 8 不发（走 API 默认）。图模式同样发比例（官方页示例即图生 + aspect_ratio）。
  videoModel({
    modelKey: "veo3.1-fast", labelZh: "Veo 3.1", archetypeId: "veo-3.1", modelRef: VARIANT_MODEL_REF,
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, image_urls: IMAGE_URLS, generation_type: GENERATION_TYPE },
  }),
  // Kling v3：共享 kie 的 kling-3.0 档案（i2v 结构对齐：image_urls 数组槽）+ apimart vendorParams（图生不声明比例，跟首/尾帧走）。
  videoModel({
    modelKey: "kling-v3", labelZh: "可灵 3.0", archetypeId: "kling-3.0",
    t2vBody: { mode: MODE, duration: DURATION, aspect_ratio: ASPECT, audio: AUDIO, negative_prompt: NEGATIVE_PROMPT },
    i2vBody: { mode: MODE, duration: DURATION, image_urls: IMAGE_URLS, audio: AUDIO, negative_prompt: NEGATIVE_PROMPT },
    i2vDrops: ["aspect_ratio"],
  }),
  // Seedance 2.0：catalog 始终只有 **1 个**基础行；档案提供 Seedance 2.0 / Fast / Mini 三种模式。
  // 3 变体由档案 variants 声明（seedanceApimart.ts），用户经 VariantBar 切换；body 的 model 字段取
  // {{request.params.model}}（= 档案当前变体的 modelKey，如 doubao-seedance-2.0-fast），同 happyhorse 通道。
  // body 形状一致（SEEDANCE_*_BODY 单源 P1）：i2vBody 一条覆盖 图生/全能参考/首尾帧 三模式——
  // image_urls + video_urls/audio_urls + image_with_roles(与 image_urls 互斥) + seed；空键由模板自动丢（M2）。
  videoModel({ modelKey: "doubao-seedance-2.0", labelZh: "Seedance 2.0", archetypeId: "seedance-2-apimart", modelRef: VARIANT_MODEL_REF, requestTransform: "apimart-canonical-model-id", t2vBody: SEEDANCE_T2V_BODY, i2vBody: SEEDANCE_I2V_BODY }),
  // Seedance 2.5（2026-08-12 接入，逐项对账 docs.apimart.ai/cn/api-reference/videos/doubao-seedance-2-5）。
  // 与 2.0 的通道差异：无变体（官方 model 固定 doubao-seedance-2.5，故用默认 {{model.modelKey}}）、
  // 多一个 return_last_frame（2.5 独有，返回尾帧图）。参考通道键名与 2.0 相同（image_urls /
  // video_urls / audio_urls / image_with_roles），故沿用同款 body 形状 + 该字段。
  // size 在首尾帧模式由档案 fixedParams 钉成 adaptive（官方硬约束），不在这里 drop —— 值照发即可。
  videoModel({
    modelKey: "doubao-seedance-2.5", labelZh: "Seedance 2.5", archetypeId: "seedance-2.5-apimart",
    requestTransform: "apimart-canonical-model-id",
    t2vBody: SEEDANCE_2_5_T2V_BODY,
    i2vBody: SEEDANCE_2_5_I2V_BODY,
  }),
  // Seedance 2.5（样片模式，2026-11-26）：目录里独立一行，紧跟 2.5（档案由 2.5 推出，见 seedance25ApimartSample.ts）。
  // 出样片 = 2.5 的同一份 body 加 `draft: true`（文档「Set to true to generate a 480p draft」，清晰度已由档案收窄成 480p）；
  // 出高清是第三条映射，只服务档案的出高清方式（modeId），body 只带样片号和目标清晰度。
  withMapping(
    videoModel({
      modelKey: "doubao-seedance-2.5-sample", labelZh: "Seedance 2.5（样片模式）", archetypeId: "seedance-2.5-apimart-sample",
      requestTransform: "apimart-canonical-model-id",
      t2vBody: { ...SEEDANCE_2_5_T2V_BODY, draft: true },
      i2vBody: { ...SEEDANCE_2_5_I2V_BODY, draft: true },
    }),
    { id: "seed-apimart-seedance-2.5-apimart-sample-final-text_to_video", taskKind: "text_to_video", modeId: SAMPLE_FINAL_MODE_ID, name: "Seedance 2.5（样片模式） · 出高清", create: SEEDANCE_2_5_SAMPLE_FINAL_CREATE_OP },
  ),
  // Seedance 2.6（2026-12-20 整页对齐官方页，能力表 docs/models/capabilities/seedance-2-6.md）：方式与参考同 2.5；
  // 目录键 = 线上名 seedance-2-6（文档：带点的 seedance-2.6 不支持），不经名字转换；没有样片行（文档：draft 400）。
  videoModel({
    modelKey: "seedance-2-6", labelZh: "Seedance 2.6", archetypeId: "seedance-2-6-apimart",
    t2vBody: SEEDANCE_2_6_T2V_BODY,
    i2vBody: SEEDANCE_2_6_I2V_BODY,
  }),
  videoModel({
    modelKey: "MiniMax-H3", labelZh: "MiniMax H3", archetypeId: "minimax-h3-apimart",
    requestTransform: "apimart-minimax-h3",
    // webhook 是管道（能力表「不露出 · 管道」）：档案不声明、body 不引用；老节点存着的或调用方带来的照旧收下不发，不整单拒。
    paramMap: { drops: ["webhook"], rules: [] },
    t2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, watermark: "{{request.params.watermark}}" },
    i2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, watermark: "{{request.params.watermark}}", first_frame_image: "{{request.params.first_frame_image}}", last_frame_image: "{{request.params.last_frame_image}}", image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
  }),
  // Wan 2.7（2026-07-29 升级角色参考）：三模式经 per-mode modelEnum 发不同 model（t2v/i2v=wan2.7、
  // 角色参考=wan2.7-r2v）→ body model 改取 {{request.params.model}}。i2v/ref 共用一条 i2v mapping：
  // i2v 走 image_urls（首/尾帧）；ref 走 image_with_roles（combineSlotsInto 产 [{url,role:'reference_image'}]）
  // + video_urls；互斥由 M2 模式投影保证。size 从 i2v 模式移除（官方忽略 → 不声明不发，替代旧 drops 明示）。
  videoModel({
    modelKey: "wan2.7", labelZh: "Wan 2.7", archetypeId: "wan-2.7", modelRef: VARIANT_MODEL_REF,
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, negative_prompt: NEGATIVE_PROMPT },
    i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, negative_prompt: NEGATIVE_PROMPT, seed: SEED },
  }),
  // Wan 3.0（2026-08-27 接入，逐项对账 docs.apimart.ai/cn/api-reference/videos/wan3.0-video/generation）。
  // 单 model id（无变体 → 默认 {{model.modelKey}}）；四模式（文生/首帧/首尾帧/全能参考）共用一条 i2v mapping。
  // **generation_type 是这里的关键**：image_urls 在「首尾帧族」和「参考族」之间被官方重载，
  // 只有它能告诉上游这批素材属于哪族 → 由档案 mode.fixedParams 钉死（frame / reference），不靠上游猜。
  // 首/尾帧走 image_with_roles（combineSlotsInto 产 [{url,role:'first_frame'|'last_frame'}]），
  // 参考族走裸 image_urls + video_urls + audio_urls；互斥由 M2 模式投影保证。
  // 比例字段是 size（同 Wan 2.7，不是 aspect_ratio）；首尾帧模式档案已把 size 收窄为 adaptive → 值照发。
  videoModel({
    modelKey: "wan3.0-video", labelZh: "Wan 3.0", archetypeId: "wan-3.0-apimart",
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED },
    i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED, generation_type: GENERATION_TYPE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
  }),
  // Hailuo 2.3：无 aspect_ratio；图生视频用 first_frame_image（字符串，非数组）。变体（标准 / Fast）→ {{request.params.model}}。
  videoModel({
    modelKey: "MiniMax-Hailuo-2.3", labelZh: "Hailuo 2.3", archetypeId: "hailuo-2.3", modelRef: VARIANT_MODEL_REF,
    t2vBody: { resolution: RESOLUTION, duration: DURATION },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE },
  }),
  // Omni-Flash-Ext：Omni 类，比例字段用 size（与 aspect_ratio 同义）；参考图融合 image_urls（1 或 3 张）+
  // generation_type:reference（mode.fixedParams 注入，否则 3 图被拒）。
  videoModel({
    modelKey: "Omni-Flash-Ext", labelZh: "Omni-Flash-Ext", archetypeId: "omni-flash-ext",
    requestTransform: "apimart-omni-flash-ext-contract",
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, generation_type: GENERATION_TYPE },
  }),
  // ── 2026-11-07 最新代补齐（各自照 docs.apimart.ai 当日官方页对账）──
  // 可灵 4.0：永远带声音、无 mode；图生 = 首帧（first_frame_image）+ 可选尾帧，比例跟随首帧（i2v 不声明比例）。可灵 3.0 是上一代。
  videoModel({
    modelKey: "kling-v4", labelZh: "可灵 4.0", archetypeId: "kling-v4",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
  }),
  // MAGI-2（2026-12-10 照 docs.apimart.ai videos/magi-2/generation.md 对齐 R5.1）：文生 + 首尾帧 + 全能参考。
  // 清晰度只有 1080p，不发；enhance_prompt 默认省略（auto）以防意外强切 SandBase；已接 seed / nsfw_check。
  videoModel({
    modelKey: "magi-2", labelZh: "MAGI-2", archetypeId: "magi-2",
    t2vBody: {
      aspect_ratio: ASPECT, duration: DURATION, generate_audio: GEN_AUDIO,
      enhance_prompt: "{{request.params.enhance_prompt_wire}}", seed: SEED, nsfw_check: "{{request.params.nsfw_check}}",
    },
    i2vBody: {
      aspect_ratio: ASPECT, duration: DURATION, generate_audio: GEN_AUDIO,
      enhance_prompt: "{{request.params.enhance_prompt_wire}}", seed: SEED, nsfw_check: "{{request.params.nsfw_check}}",
      omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
      first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
      image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
    },
    paramMap: MAGI_2_PARAM_MAP,
  }),
  // 可灵 4.0 Flash（2026-11-12 整页对齐官方页，能力表 docs/models/capabilities/kling-v4-flash.md）：五种方式（文生 / 图生 / 全能参考 / 编辑 / 续写）。
  // 只有 720p（默认，不发清晰度）；比例选「auto」= 不发（omitAuto；图生与续写发比例会 400，由方式的声明保证不带）；
  // 参考 / 编辑 / 续写由 mode.fixedParams 注入 omni_reference_task_type，让约束在提交时就校验。
  videoModel({
    modelKey: "kling-v4-flash", labelZh: "可灵 4.0 Flash", archetypeId: "kling-v4-flash",
    t2vBody: { aspect_ratio: ASPECT_OPTIONAL, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}" },
    i2vBody: {
      aspect_ratio: ASPECT_OPTIONAL, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS,
      omni_reference_task_type: "{{request.params.omni_reference_task_type}}", audio_setting: "{{request.params.audio_setting}}", nsfw_check: "{{request.params.nsfw_check}}",
    },
    paramMap: OPTIONAL_ASPECT_PARAM_MAP,
  }),
  // 可灵 4.5 Preview（2026-12-20 整页对齐官方页，能力表 docs/models/capabilities/kling-v4-5-preview.md）：文生 + 图生（首帧，可带尾帧）。
  // 比例只文生发（6 档无 auto，图生传了 400）；首帧 / 尾帧用 first_frame_image / last_frame_image（image_urls、image_with_roles 是同一件事，不混发）。
  videoModel({
    modelKey: "kling-v4.5-preview", labelZh: "可灵 4.5 Preview", archetypeId: "kling-v4.5-preview",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}" },
    i2vBody: {
      resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
      nsfw_check: "{{request.params.nsfw_check}}",
    },
  }),
  // MiniMax H3-Max（2026-11-12 照官方页 videos/minimax-h3/max 整页对账，含多模态参考方式 ref）：与 fal 共用 minimax-h3-max 档案（槽键就是标准帧键
  // first_frame_image / last_frame_image，fal 那边的 mapping 把它们写进自己的 image_url / end_image_url）；清晰度 480P / 768P / 1080P，水印不声明（1080P 必须不发）。
  videoModel({
    modelKey: "MiniMax-H3-Max", labelZh: "MiniMax H3-Max", archetypeId: "minimax-h3-max",
    t2vBody: { resolution: RESOLUTION, duration: DURATION, aspect_ratio: ASPECT, nsfw_check: "{{request.params.nsfw_check}}" },
    i2vBody: {
      aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
      image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS, nsfw_check: "{{request.params.nsfw_check}}",
    },
  }),
  // Grok Imagine Video 1.5 官方通道：字段名 resolution / aspect_ratio（Ext 那条叫 quality / size），图生只发 image_urls。
  videoModel({
    modelKey: "grok-imagine-video-1.5", labelZh: "Grok Imagine Video 1.5 官方", archetypeId: "grok-imagine-video-1.5-official",
    t2vBody: { aspect_ratio: ASPECT_OPTIONAL, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS },
    paramMap: OPTIONAL_ASPECT_PARAM_MAP,
  }),
  // PixVerse V6：比例字段 size；单图 image_urls，首尾帧 first_frame_image + last_frame_image（互斥由模式投影保证）。
  videoModel({
    modelKey: "pixverse-v6", labelZh: "PixVerse V6", archetypeId: "pixverse-v6",
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
  }),
  // PixVerse V6 Max：比例字段 aspect_ratio；图生刚好 1 张。
  videoModel({
    modelKey: "pixverse-v6-max", labelZh: "PixVerse V6 Max", archetypeId: "pixverse-v6-max",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
  }),
  // Muse Video Ext：时长 / 清晰度 / 声音官方都固定，比例没选就不发。
  videoModel({
    modelKey: "muse-video-ext", labelZh: "Muse Video", archetypeId: "muse-video-ext",
    t2vBody: { aspect_ratio: ASPECT_OPTIONAL },
    i2vBody: { aspect_ratio: ASPECT_OPTIONAL, image_urls: IMAGE_URLS },
    paramMap: OPTIONAL_ASPECT_PARAM_MAP,
  }),
  // FLUX 3 Video：resolution 取 hd / fhd；图生关键帧 1–10 张。
  videoModel({
    modelKey: "flux-3-video", labelZh: "FLUX 3 Video", archetypeId: "flux-3-video",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
  }),
  // Wan 3.0 Prime：官方写明与 wan3.0-video 参数逐字相同 → body 形状直接共用同一份。
  videoModel({
    modelKey: "wan3.0-video-prime", labelZh: "Wan 3.0 Prime", archetypeId: "wan-3.0-prime-apimart",
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED },
    i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED, generation_type: GENERATION_TYPE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
  }),
  // HappyWan / Prime（2026-12-10 照 docs.apimart.ai videos/happywan/generation.md 对齐 R5.1）：两档参数相同。
  // 补齐 视频编辑 / 视频续写 / return_last_frame / nsfw_check；seed 由官方明确拒绝（仅省略或 -1），绝不发。
  videoModel({
    modelKey: "happywan", labelZh: "HappyWan", archetypeId: "happywan",
    t2vBody: {
      aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
      return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
    },
    i2vBody: {
      aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
      return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
      generation_type: GENERATION_TYPE, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
      image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
    },
  }),
  videoModel({
    modelKey: "happywan-prime", labelZh: "HappyWan Prime", archetypeId: "happywan-prime",
    t2vBody: {
      aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
      return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
    },
    i2vBody: {
      aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
      return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
      generation_type: GENERATION_TYPE, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
      image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
    },
  }),
  // Veo 3.1 官方通道（按秒计费）：首帧 first_frame_image 必填、尾帧可选；generate_audio 默认关。
  videoModel({
    modelKey: "veo3.1-fast-official", labelZh: "Veo 3.1 Fast 官方", archetypeId: "veo3.1-fast-official",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
  }),
  videoModel({
    modelKey: "veo3.1-quality-official", labelZh: "Veo 3.1 Quality 官方", archetypeId: "veo3.1-quality-official",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
  }),
  // Vidu Q3 Pro / Turbo：1 张图生、2 张首尾帧，有图时不发比例（官方禁止同时发）。
  videoModel({
    modelKey: "viduq3-pro", labelZh: "Vidu Q3 Pro", archetypeId: "viduq3-pro",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
  }),
  videoModel({
    modelKey: "viduq3-turbo", labelZh: "Vidu Q3 Turbo", archetypeId: "viduq3-turbo",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
  }),
  // Vidu Q4 预览版：没有文生；图生走 first_frame_image，参考生走 image_with_roles（[{url, role:'reference_image'}]，
  // 模式的 combineSlotsInto 组装）+ aspect_ratio。官方：只给 1 张、不带角色时按图生视频走，所以参考生不能发扁平的 image_urls；
  // 两个模式共用一条 mapping，互斥由模式投影保证。image_urls 只留给没有模式的 headless 调用（官方：1 张 = 图生，2–15 张 = 参考生）。
  videoModel({
    modelKey: "viduq4-preview", labelZh: "Vidu Q4 预览版", archetypeId: "viduq4-preview",
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES },
  }),
  // Gemini Omni 1.2：两条通道都有首帧 / 首尾帧 / 多图参考；多图参考发 omni_reference_task_type=reference（mode.fixedParams 注入）。
  // 比例只有 16:9 / 9:16（官方没有 auto），每种模式照发。R5.1 缺口（待补）：视频编辑 / 续写（video_urls）暂未接。Omni 1.1（Omni-Flash-Ext）是上一代，保留可选。
  videoModel({
    modelKey: "gemini-omni-1.2-flash", labelZh: "Gemini Omni 1.2 Flash", archetypeId: "gemini-omni-1.2-flash",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE, image_urls: IMAGE_URLS, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" },
  }),
  videoModel({
    modelKey: "gemini-omni-1.2-flash-ext", labelZh: "Gemini Omni 1.2 Flash Ext", archetypeId: "gemini-omni-1.2-flash-ext",
    t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION },
    i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE, image_urls: IMAGE_URLS, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" },
  }),
  {
    modelKey: "MiniMax-H3-Regeneration",
    labelZh: "MiniMax H3 再生成",
    archetypeId: "minimax-h3-regeneration",
    mappings: [{ id: "seed-apimart-minimax-h3-regeneration-text_to_video", taskKind: "text_to_video", name: "MiniMax H3 · 再生成（768P → 2K）", create: H3_REGENERATION_CREATE_OP }],
  },
];

export const APIMART_VIDEO_QUERY = APIMART_VIDEO_QUERY_OP;
export const APIMART_VIDEO_STATUS = APIMART_STATUS_MAPPING;
