import type { HttpOperation, ProfileKind } from "./types";

// 火山 Seedream 图片传输配方（单源）。形状 100% 来自真实 API 验证（见 volcengineVendor.ts）。
// **同步**族：create 响应即结果（data[0].url），无 task_id / 无 query / 无 statusMapping
// ——runtime 见 response_mapping.image_url 有值即判 succeeded（同 apimart 音频同步族）。

const CREATE_HEADERS = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };

export type VolcengineImageModel = {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  mappings: { id: string; taskKind: ProfileKind; name: string; create: HttpOperation }[];
};

/**
 * Seedream 5.0 **pro** 的 create / edit op。与 lite/4.x 同端点同响应，多一个 `background`
 * （透明底，pro 独有；官方 background: transparent | opaque，默认 opaque）。
 * pro **不支持** sequential_image_generation，故改图那条不发它（lite/4.x 那条发 disabled 出单图）。
 */
export function seedreamCreateOp(withImage: boolean, family: "pro" | "standard"): HttpOperation {
  return {
    method: "POST",
    path: "/api/v3/images/generations",
    // 路径自带 /api/v3 → 必须从主机根拼（hostRootJoin：剥版本段 + 折叠 base/path 重叠段）。
    // 漏了它就走 joinUrl，而种子 vendor 的 baseUrl 是 `https://ark…/api/v3` →
    // 拼成 `/api/v3/api/v3/images/generations` 全线 404（2026-08-26 真 key 实发验证过这条）。
    pathFrom: "host-root",
    headers: CREATE_HEADERS,
    body: {
      model: "{{model.modelKey}}",
      prompt: "{{request.prompt}}",
      ...(withImage ? { image: "{{request.params.image_urls}}" } : {}),
      size: "{{request.params.size}}",
      ...(family === "pro" ? { background: "{{request.params.background}}" }
        : withImage ? { sequential_image_generation: "disabled" } : {}),
      watermark: false,
    },
    response_mapping: { image_url: "data.0.url" },
  };
}

export const VOLCENGINE_IMAGE_MODELS: VolcengineImageModel[] = [
  {
    // Seedream 5.0 pro（2026-08-26 接入）——旗舰，独立档案：像素域 [921600, 4624220] 与 lite 的
    // [3686400, 16777216] 几乎不重叠，共用一份 size 清单必然有一边 400。详见 seedreamVolcengine5Pro.ts。
    modelKey: "doubao-seedream-5-0-pro-260628",
    labelZh: "Seedream 5.0 Pro",
    archetypeId: "volcengine-seedream-5-pro",
    mappings: [
      {
        id: "seed-volcengine-seedream-5-pro-text_to_image",
        taskKind: "text_to_image",
        name: "Seedream 5.0 Pro · 文生图",
        create: seedreamCreateOp(false, "pro"),
      },
      {
        id: "seed-volcengine-seedream-5-pro-image_edit",
        taskKind: "image_edit",
        name: "Seedream 5.0 Pro · 改图",
        create: seedreamCreateOp(true, "pro"),
      },
    ],
  },
];
