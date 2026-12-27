import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// HiTem3D v21 档案（RunningHub 图生3D，无文生3D）。参数+options 逐字照官方注册表：
// requestType:LIST(mesh/both) / resolution:LIST(1536pro/1536fast) / face:INT(默认 2000000) / imageUrl:IMAGE。
const BOOL_OPTIONS: ModelParameterControl["options"] = [
  { value: false, label: "关闭" },
  { value: true, label: "开启" },
];

const HITEM3D_PARAMS: ModelParameterControl[] = [
  {
    key: "requestType", label: "输出", type: "select",
    options: [{ value: "mesh", label: "网格" }, { value: "both", label: "网格+纹理" }],
    defaultValue: "mesh",
  },
  {
    key: "resolution", label: "精度", type: "select",
    options: [{ value: "1536pro", label: "1536 Pro" }, { value: "1536fast", label: "1536 Fast" }],
    defaultValue: "1536pro",
  },
  { key: "face", label: "面数", type: "number", options: [], min: 10000, max: 5000000, step: 10000, defaultValue: 2000000 },
];

// fal Hi3D v3.0 使用 2048quality/2048master 与原生布尔/面数/去光照参数；export_format 固定 "glb"（匹配 GLB staging）。
const HITEM3D_FAL_PARAMS: ModelParameterControl[] = [
  {
    key: "resolution", label: "精度", type: "select",
    options: [{ value: "2048quality", label: "2048 Quality" }, { value: "2048master", label: "2048 Master" }],
    defaultValue: "2048quality",
  },
  { key: "enable_texture", label: "生成纹理", type: "boolean", options: BOOL_OPTIONS, defaultValue: true },
  {
    key: "enable_pbr", label: "PBR 材质", type: "boolean", options: BOOL_OPTIONS, defaultValue: true,
    optionConstraints: [{ when: { key: "enable_texture", value: false }, values: [false] }],
  },
  { key: "face_count", label: "面数", type: "number", options: [], min: 100000, max: 5000000, step: 50000, defaultValue: 2000000 },
  { key: "shading", label: "去光照强度", type: "number", options: [], min: 0, max: 1, step: 0.05, defaultValue: 0.5 },
  { key: "enable_safety_checker", label: "内容安全检查", type: "boolean", options: BOOL_OPTIONS, defaultValue: true },
];

export const HITEM3D_ARCHETYPE: ModelArchetype = {
  id: "hitem3d",
  family: "hitem3d",
  label: "HiTem3D v21",
  kind: "model3d",
  defaultModeId: "image",
  transportTaskKind: "image_to_3d",
  identifierPatterns: ["hitem3d-v21", "hitem3d/hi3d/v3.0", "hitem3d", "hitem-3d"],
  modes: [
    {
      id: "image",
      intent: "single",
      vendorTerm: "图生3D",
      hint: "上传/连接一张图生成高精度 3D 模型",
      promptRequired: false,
      slots: [{ kind: "first_frame", label: "参考图", min: 1, max: 1, inputKey: "imageUrl" }],
      vendorParams: { fal: HITEM3D_FAL_PARAMS },
      params: HITEM3D_PARAMS,
      transportTaskKind: "image_to_3d",
    },
  ],
};
