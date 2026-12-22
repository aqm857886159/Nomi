// apimart 视频创建请求的公共积木：各家族文件（apimartVideos*.ts）共用的参数占位、创建请求与行构造器。
// 扁平 body 的形状、字段名分歧与模型清单见 apimartVideos.ts 顶部注释；清单顺序（= 目录顺序）也只在那里。

import type { HttpOperation, ProfileKind } from "./types";
import type { ParamMap } from "./paramTranslate";
import { APIMART_CREATE_TASK_ID_PATH } from "./apimartVendor";
import { ARCHETYPE_WIRE_MODEL } from "../shared/modelArchetypes/wireModelIdentity";

export const CREATE_HEADERS = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };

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
export const VARIANT_MODEL_REF = "{{request.params.model}}";

// 通用 snake 参数引用（值取自档案控件/槽，键 = 各模型 apimart 字段名）。
export const ASPECT = "{{request.params.aspect_ratio}}";
// 「不选就不发」的比例（官方明说不要发 auto：选「自动」经 omitAuto 不产出改名后的键，body 引用它、整键丢弃）。
export const ASPECT_OPTIONAL = "{{request.params.aspect_ratio_wire}}";
export const OPTIONAL_ASPECT_PARAM_MAP: ParamMap = { rules: [{ wire: "aspect_ratio_wire", fromMany: ["aspect_ratio"], transform: "omitAuto" }] };
export const SIZE = "{{request.params.size}}";
export const RESOLUTION = "{{request.params.resolution}}";
export const QUALITY = "{{request.params.quality}}";
export const DURATION = "{{request.params.duration}}";
export const MODE = "{{request.params.mode}}";
export const AUDIO = "{{request.params.audio}}";
export const GEN_AUDIO = "{{request.params.generate_audio}}";
export const IMAGE_URLS = "{{request.params.image_urls}}"; // image_ref 槽 inputKey=image_urls
export const VIDEO_URLS = "{{request.params.video_urls}}"; // seedance 全能参考 video_ref 槽 inputKey=video_urls
export const AUDIO_URLS = "{{request.params.audio_urls}}"; // seedance 全能参考 audio_ref 槽 inputKey=audio_urls
export const FIRST_FRAME_IMAGE = "{{request.params.first_frame_image}}"; // hailuo first_frame 槽 inputKey=first_frame_image
export const LAST_FRAME_IMAGE = "{{request.params.last_frame_image}}"; // 尾帧槽 inputKey=last_frame_image
export const SEED = "{{request.params.seed}}"; // 可选种子（无默认 → 未填则模板丢弃）
export const RETURN_LAST_FRAME = "{{request.params.return_last_frame}}"; // Seedance 2.5 独有：返回尾帧图
export const NEGATIVE_PROMPT = "{{request.params.negative_prompt}}"; // 负向提示词（可选，未填则丢弃）
export const GENERATION_TYPE = "{{request.params.generation_type}}"; // 首尾帧/参考图模式标记（mode.fixedParams 注入，Veo/Omni/Wan 3.0）
export const WATERMARK = "{{request.params.watermark}}"; // 水印开关（Wan 3.0，官方默认 false）
// 首尾帧角色数组：整串一个 {{}} → 模板引擎原样透传 [{url,role}] 不 stringify（同 kie 整串透传）。
// 由 archetypeMeta combineSlotsInto 在构造层组装，与 image_urls 互斥（同 body，非当前模式键自动丢）。
export const IMAGE_WITH_ROLES = "{{request.params.image_with_roles}}";

export type ApimartVideoModel = {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  /** `modeId`：只服务档案里这一个方式的映射（样片行的出高清）；不写 = 服务这个任务种类的其余方式。 */
  mappings: { id: string; taskKind: ProfileKind; modeId?: string; name: string; create: HttpOperation }[];
};

export function videoModel(p: {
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

export function withMapping(model: ApimartVideoModel, mapping: ApimartVideoModel["mappings"][number]): ApimartVideoModel {
  return { ...model, mappings: [...model.mappings, mapping] };
}
