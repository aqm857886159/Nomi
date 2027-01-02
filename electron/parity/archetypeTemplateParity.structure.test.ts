// 内置模型档案与请求模板双向对账守卫：
//   1. 模板 → 档案：内置目录每条 JSON/HTTP 请求模板引用的 {{request.params.X}}，
//      必须在特化后的档案模式里找得到对应的控件、参考槽、固定参数、无界面参考键或已知未露出标量台账；
//   2. 档案 → 模板：特化后的档案模式声明的每个参数控件，必须在对应请求模板、paramMap、multipart 或 transform 里被消费；
//   3. 变异自证：删掉 fal Gemini Omni 1.1 的视频参考槽、去掉 KIE Seedance 2.5 模板里的 output_format、
//      或在模板里多塞一个未声明的 {{request.params.phantom_knob}}，对账函数必须立刻变红。
import { describe, expect, it } from "vitest";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { buildProfileHttpRequest } from "../catalog/profileHttpRequest";
import { wireReferencedParamKeys } from "../catalog/paramTranslate";
import { taskTemplateParams } from "../catalog/taskParams";
import { selectTaskMapping, type CatalogState, type HttpOperation, type Model, type Vendor } from "../catalog/types";
import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes";
import { effectiveModeParams } from "../shared/modelArchetypes/modeParams";
import { unslottedReferenceKeys } from "../shared/modelArchetypes/referenceKeys";
import { loweringInputKey } from "../shared/generationLowering/slotInputKeys";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { buildArchetypeInputParams } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";

const TEMPLATE_PARAM_RE = /\{\{\s*request\.params\.([A-Za-z0-9_]+)\s*\}\}/g;

/**
 * 已知但刻意不放进界面控件（或由共用模板 + request_transform 在发前按模式裁剪）的模板参数台账。
 * 键形固定为 `${vendorKey}/${modelKey}[${modeId}]:${paramKey}`，只减不增；
 * 任何陈旧条目（代码已对齐但台账没删）都会在下方单独判红。
 */
const KNOWN_UNEXPOSED_TEMPLATE_KEYS: Readonly<Record<string, string>> = {
  // Agnes：request_transform 按当前模式写 mode 字段，非用户手动输入控件。
  "agnes/agnes-video-2.5-flash[keyframe]:mode": "agnes-video-2.5 transform 内部路由键",
  "agnes/agnes-video-2.5-flash[reference]:mode": "agnes-video-2.5 transform 内部路由键",
  "agnes/agnes-video-2.5[keyframe]:mode": "agnes-video-2.5 transform 内部路由键",
  "agnes/agnes-video-2.5[reference]:mode": "agnes-video-2.5 transform 内部路由键",
  "agnes/agnes-video-v2.0[i2v]:mode": "agnes-video-v2 transform 内部路由键",
  "agnes/agnes-video-v2.0[keyframes]:mode": "agnes-video-v2 transform 内部路由键",
  // APIMart flux-3-video：共用 image_to_video 模板同时兼容单值 video_url 与数组 video_urls。
  "apimart/flux-3-video-sample[i2v]:video_url": "共用模板的单视频兼容别名",
  "apimart/flux-3-video-sample[v2v]:video_url": "共用模板的单视频兼容别名",
  "apimart/flux-3-video[i2v]:video_url": "共用模板的单视频兼容别名",
  "apimart/flux-3-video[v2v]:video_url": "共用模板的单视频兼容别名",
  // fal：风控/安全或平台可选默认字段，暂不作为画布控件暴露。
  "fal/bytedance/seedance-2.5[first]:end_user_id": "fal 终端用户风控标识，非创作参数",
  "fal/bytedance/seedance-2.5[firstlast]:end_user_id": "fal 终端用户风控标识，非创作参数",
  "fal/bytedance/seedance-2.5[omni]:end_user_id": "fal 终端用户风控标识，非创作参数",
  "fal/bytedance/seedance-2.5[t2v]:end_user_id": "fal 终端用户风控标识，非创作参数",
  "fal/fal-ai/elevenlabs/sound-effects/v2[sfx]:output_format": "fal 音频可选输出格式，沿用服务端默认",
  "fal/fal-ai/nano-banana-2[edit]:num_images": "fal 批量张数键，当前共享档案未暴露",
  "fal/fal-ai/nano-banana-2[t2i]:num_images": "fal 批量张数键，当前共享档案未暴露",
  "fal/minimax/h3-max[i2v]:enable_safety_checker": "fal 安全过滤开关，当前共享档案未暴露",
  "fal/minimax/h3-max[i2v]:prompt_expansion_mode": "fal 提示词扩写档位，当前共享档案未暴露",
  "fal/minimax/h3-max[t2v]:enable_safety_checker": "fal 安全过滤开关，当前共享档案未暴露",
  "fal/minimax/h3-max[t2v]:prompt_expansion_mode": "fal 提示词扩写档位，当前共享档案未暴露",
  // Metaso HappyWan：metaso-video-content transform 内部嵌套参数容器与可选封装。
  "metaso/happywan[first]:model_parameters": "metaso-video-content transform 嵌套参数容器",
  "metaso/happywan[first]:output_format": "metaso 可选输出格式，沿用默认 mp4",
  "metaso/happywan[firstlast]:model_parameters": "metaso-video-content transform 嵌套参数容器",
  "metaso/happywan[firstlast]:output_format": "metaso 可选输出格式，沿用默认 mp4",
  "metaso/happywan[last]:model_parameters": "metaso-video-content transform 嵌套参数容器",
  "metaso/happywan[last]:output_format": "metaso 可选输出格式，沿用默认 mp4",
  "metaso/happywan[ref]:model_parameters": "metaso-video-content transform 嵌套参数容器",
  "metaso/happywan[ref]:output_format": "metaso 可选输出格式，沿用默认 mp4",
  "metaso/happywan[t2v]:model_parameters": "metaso-video-content transform 嵌套参数容器",
  "metaso/happywan[t2v]:output_format": "metaso 可选输出格式，沿用默认 mp4",
  // Runway：runwayVideoCreate / runwaySeedance25Body 共用模板，runway-* transform 按联合体规范裁剪。
  "runway/grok_imagine_1_5[t2v]:aspect_ratio": "runway-video-contract 共用模板字段",
  "runway/hailuo3[i2v]:aspect_ratio": "runway-video-contract 共用模板字段",
  "runway/hailuo3[i2v]:resolution": "runway-video-contract 共用模板字段",
  "runway/seedance2_5[first]:reference_audio_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[first]:reference_image_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[first]:reference_video_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[firstlast]:reference_audio_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[firstlast]:reference_image_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[firstlast]:reference_video_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[t2v]:reference_audio_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[t2v]:reference_image_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
  "runway/seedance2_5[t2v]:reference_video_urls": "runway-seedance2-5 共用模板字段，非 omni 留空裁剪",
};

function collectTemplateParamKeys(value: unknown, out: Set<string>): void {
  if (typeof value === "string") {
    for (const match of value.matchAll(TEMPLATE_PARAM_RE)) {
      if (match[1]) out.add(match[1]);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTemplateParamKeys(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectTemplateParamKeys(item, out);
    }
  }
}

function operationReferencedParamKeys(op: HttpOperation): Set<string> {
  const keys = new Set<string>(wireReferencedParamKeys(op));
  collectTemplateParamKeys(op.path, keys);
  collectTemplateParamKeys(op.query, keys);
  collectTemplateParamKeys(op.headers, keys);
  return keys;
}

export type ArchetypeTemplateAudit = {
  templateNotInArchetype: string[];
  archetypeParamNotInTemplate: string[];
  staleAllowlistKeys: string[];
};

const BASE_TASK_KEYS = new Set(
  Object.keys(taskTemplateParams({ extras: {} }, { vendorKey: "probe", modelKey: "probe" })),
);

export function auditArchetypeTemplateParity(
  state: CatalogState,
  options?: {
    overrideArchetype?: (model: Model, resolved: NonNullable<ReturnType<typeof resolveModelArchetype>>) => NonNullable<ReturnType<typeof resolveModelArchetype>>;
  },
): ArchetypeTemplateAudit {
  const templateNotInArchetype: string[] = [];
  const archetypeParamNotInTemplate: string[] = [];
  const seenAllowlistKeys = new Set<string>();

  for (const model of state.models) {
    if (!model.enabled) continue;
    const baseResolved = resolveModelArchetype(model, { variant: EVERY_VARIANT });
    if (!baseResolved) continue;
    const archetype = options?.overrideArchetype ? options.overrideArchetype(model, baseResolved) : baseResolved;

    const allModelModeSlotKeys = new Set(archetype.modes.flatMap((m) => [
      ...m.slots.map((slot) => loweringInputKey(slot)),
      ...(m.combineSlotsInto ? [m.combineSlotsInto.key] : []),
    ]));
    const allModelModeParamKeys = new Set(archetype.modes.flatMap((m) => [
      ...m.params.map((param) => param.key),
      ...Object.keys(m.fixedParams ?? {}),
    ]));
    const unslotted = new Set(unslottedReferenceKeys(archetype));

    for (const mode of archetype.modes) {
      const taskKind = modeTransportFor(mode, archetype, model.vendorKey);
      const mapping = selectTaskMapping(state.mappings, model.vendorKey, taskKind, model.modelKey, mode.id);
      if (!mapping?.create) continue;
      const op = mapping.create;
      if (op.multipart || op.process || op.body === undefined) continue;

      const referenced = operationReferencedParamKeys(op);
      const paramMapWires = new Set((op.paramMap?.rules ?? []).map((rule) => rule.wire));
      const paramMapFroms = new Set(
        (op.paramMap?.rules ?? []).flatMap((rule) => ("fromMany" in rule ? rule.fromMany : "from" in rule ? [rule.from] : [])),
      );
      const defaultKeys = new Set(Object.keys(op.defaultParams ?? {}));
      const archParamKeys = new Set(mode.params.map((param) => param.key));
      const fixedKeys = new Set(Object.keys(mode.fixedParams ?? {}));
      const slotKeys = new Set(mode.slots.map((slot) => loweringInputKey(slot)));
      if (mode.combineSlotsInto) slotKeys.add(mode.combineSlotsInto.key);
      const attachKeys = new Set([
        ...(mode.attachmentLimits?.files.map((file) => file.key) ?? []),
        ...(mode.attachmentLimits?.documents ? [mode.attachmentLimits.documents.key] : []),
        ...(mode.attachmentLimits?.sourceTask ? [mode.attachmentLimits.sourceTask.key, mode.attachmentLimits.sourceTask.alias] : []),
      ]);
      const isSharedMapping = !mapping.modeId;

      for (const key of referenced) {
        if (BASE_TASK_KEYS.has(key) || defaultKeys.has(key) || paramMapWires.has(key)) continue;
        if (archParamKeys.has(key) || fixedKeys.has(key) || slotKeys.has(key) || unslotted.has(key) || attachKeys.has(key)) continue;
        if (isSharedMapping && (allModelModeSlotKeys.has(key) || allModelModeParamKeys.has(key))) continue;
        const id = `${model.vendorKey}/${model.modelKey}[${mode.id}]:${key}`;
        if (id in KNOWN_UNEXPOSED_TEMPLATE_KEYS) {
          seenAllowlistKeys.add(id);
          continue;
        }
        templateNotInArchetype.push(`${id} (${mapping.id})`);
      }

      for (const param of mode.params) {
        if (!referenced.has(param.key) && !paramMapFroms.has(param.key) && !op.request_transform) {
          archetypeParamNotInTemplate.push(`${model.vendorKey}/${model.modelKey}[${mode.id}]:${param.key} (${mapping.id})`);
        }
      }
    }
  }

  const staleAllowlistKeys = Object.keys(KNOWN_UNEXPOSED_TEMPLATE_KEYS)
    .filter((key) => !seenAllowlistKeys.has(key))
    .sort();

  return {
    templateNotInArchetype: [...new Set(templateNotInArchetype)].sort(),
    archetypeParamNotInTemplate: [...new Set(archetypeParamNotInTemplate)].sort(),
    staleAllowlistKeys,
  };
}

function seededCatalog(): CatalogState {
  return applyBuiltinSeeds(
    { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    "2027-01-02T00:00:00.000Z",
  ).state;
}

describe("builtin archetype ↔ request template bidirectional parity", () => {
  const state = seededCatalog();

  it("every builtin template param has a declared archetype owner and every archetype control is consumed by its template", () => {
    const audit = auditArchetypeTemplateParity(state);
    expect(audit.templateNotInArchetype).toEqual([]);
    expect(audit.archetypeParamNotInTemplate).toEqual([]);
    expect(audit.staleAllowlistKeys).toEqual([]);
  });

  it("detects regressions in both directions when a slot, control, or template key drifts", () => {
    // 1. 复现错 1 形状：删掉 fal Gemini Omni 1.1 的视频参考槽 → 模板读 reference_video_urls 立刻报红。
    const droppedVideoSlot = auditArchetypeTemplateParity(state, {
      overrideArchetype: (model, resolved) => (
        model.vendorKey === "fal" && model.modelKey === "google/gemini-omni-flash/v1.1"
          ? {
            ...resolved,
            modes: resolved.modes.map((mode) => (
              mode.id === "reference"
                ? { ...mode, slots: mode.slots.filter((slot) => slot.kind !== "video_ref") }
                : mode
            )),
          }
          : resolved
      ),
    });
    expect(droppedVideoSlot.templateNotInArchetype).toContain(
      "fal/google/gemini-omni-flash/v1.1[reference]:reference_video_urls (seed-fal-google-gemini-omni-flash-v1-1-reference-to-video-reference)",
    );

    // 2. 复现错 2 形状：去掉 KIE Seedance 2.5 模板的 output_format 键 → 档案里的控件立刻被抓成死控件。
    const strippedKieOutputFormat: CatalogState = {
      ...state,
      mappings: state.mappings.map((mapping) => {
        if (mapping.vendorKey !== "kie" || mapping.modelKey !== "bytedance/seedance-2-5") return mapping;
        const body = structuredClone(mapping.create.body) as { input: Record<string, unknown> };
        delete body.input.output_format;
        return { ...mapping, create: { ...mapping.create, body } };
      }),
    };
    const deadControlAudit = auditArchetypeTemplateParity(strippedKieOutputFormat);
    expect(deadControlAudit.archetypeParamNotInTemplate).toEqual(expect.arrayContaining([
      "kie/bytedance/seedance-2-5[t2v]:output_format (seed-kie-seedance2-5-text_to_video)",
      "kie/bytedance/seedance-2-5[first]:output_format (seed-kie-seedance2-5-image_to_video)",
      "kie/bytedance/seedance-2-5[firstlast]:output_format (seed-kie-seedance2-5-image_to_video)",
      "kie/bytedance/seedance-2-5[omni]:output_format (seed-kie-seedance2-5-image_to_video)",
    ]));

    // 3. 在任意模板里加一个未登记的 {{request.params.phantom_knob}} → 模板 → 档案立刻报红。
    const injectedTemplateKey: CatalogState = {
      ...state,
      mappings: state.mappings.map((mapping) => {
        if (mapping.id !== "seed-fal-google-gemini-omni-flash-v1-1-text-to-video-t2v") return mapping;
        const body = { ...(mapping.create.body as Record<string, unknown>), phantom_knob: "{{request.params.phantom_knob}}" };
        return { ...mapping, create: { ...mapping.create, body } };
      }),
    };
    expect(auditArchetypeTemplateParity(injectedTemplateKey).templateNotInArchetype).toContain(
      "fal/google/gemini-omni-flash/v1.1[t2v]:phantom_knob (seed-fal-google-gemini-omni-flash-v1-1-text-to-video-t2v)",
    );
  });

  it("fal Gemini Omni 1.1 reference mode projects video_ref into reference_video_urls while KIE and Runway do not inherit it", () => {
    const falModel = state.models.find((m) => m.vendorKey === "fal" && m.modelKey === "google/gemini-omni-flash/v1.1")!;
    const falVendor = state.vendors.find((v) => v.key === "fal")! as Vendor;
    const falArch = resolveModelArchetype(falModel, { variant: EVERY_VARIANT })!;
    const falRef = falArch.modes.find((mode) => mode.id === "reference")!;
    expect(falRef.slots.map((slot) => ({ kind: slot.kind, inputKey: slot.inputKey }))).toEqual([
      { kind: "image_ref", inputKey: "image_urls" },
      { kind: "video_ref", inputKey: "reference_video_urls" },
    ]);

    const projected = buildArchetypeInputParams(
      { archetype: { id: falArch.id, modeId: "reference" } },
      falRef,
      { referenceImages: ["https://cdn.example.invalid/ref.png"], referenceVideos: ["https://cdn.example.invalid/ref.mp4"] } as never,
    );
    const mapping = selectTaskMapping(state.mappings, "fal", "image_to_video", falModel.modelKey, "reference")!;
    const built = buildProfileHttpRequest({
      vendor: falVendor,
      model: falModel,
      operation: mapping.create,
      apiKey: "sk-test",
      request: {
        kind: "image_to_video",
        prompt: "camera pans around subject",
        extras: {
          ...effectiveModeParams({ archetype: falArch, modeId: "reference", stored: {} }).params,
          archetype: { id: falArch.id, modeId: "reference" },
          archetypeInput: projected,
          referenceImages: ["https://cdn.example.invalid/ref.png"],
          referenceVideos: ["https://cdn.example.invalid/ref.mp4"],
        },
      },
    });
    expect(built.body).toMatchObject({
      image_urls: ["https://cdn.example.invalid/ref.png"],
      reference_video_urls: ["https://cdn.example.invalid/ref.mp4"],
    });

    const kieModel = state.models.find((m) => m.vendorKey === "kie" && m.modelKey === "google/gemini-omni-flash-1-1")!;
    const kieRef = resolveModelArchetype(kieModel, { variant: EVERY_VARIANT })!.modes.find((m) => m.id === "reference")!;
    expect(kieRef.slots.map((slot) => slot.kind)).toEqual(["image_ref"]);

    const runwayModel = state.models.find((m) => m.vendorKey === "runway" && m.modelKey === "gemini_omni_flash")!;
    const runwayRef = resolveModelArchetype(runwayModel, { variant: EVERY_VARIANT })!.modes.find((m) => m.id === "reference")!;
    expect(runwayRef.slots.map((slot) => slot.kind)).toEqual(["image_ref"]);
  });

  it("KIE Seedance 2.5 sends output_format mp4/mov across all four modes while Runway and fal stay isolated", () => {
    const kieVendor = state.vendors.find((v) => v.key === "kie")! as Vendor;
    const kieModel = state.models.find((m) => m.vendorKey === "kie" && m.modelKey === "bytedance/seedance-2-5")!;
    const kieArch = resolveModelArchetype(kieModel, { variant: EVERY_VARIANT })!;

    for (const modeId of ["t2v", "first", "firstlast", "omni"] as const) {
      const mode = kieArch.modes.find((m) => m.id === modeId)!;
      const taskKind = modeTransportFor(mode, kieArch, "kie");
      const mapping = selectTaskMapping(state.mappings, "kie", taskKind, kieModel.modelKey, modeId)!;
      for (const format of ["mp4", "mov"] as const) {
        const built = buildProfileHttpRequest({
          vendor: kieVendor,
          model: kieModel,
          operation: mapping.create,
          apiKey: "sk-test",
          request: {
            kind: taskKind,
            prompt: "studio turntable shot",
            extras: {
              ...effectiveModeParams({ archetype: kieArch, modeId, stored: { output_format: format } }).params,
              archetype: { id: kieArch.id, modeId },
            },
          },
        });
        expect((built.body as { input: Record<string, unknown> }).input.output_format).toBe(format);
      }
    }

    const falModel = state.models.find((m) => m.vendorKey === "fal" && m.modelKey === "bytedance/seedance-2.5")!;
    for (const mode of resolveModelArchetype(falModel, { variant: EVERY_VARIANT })!.modes) {
      expect(mode.params.some((p) => p.key === "output_format")).toBe(false);
    }

    const runwayModel = state.models.find((m) => m.vendorKey === "runway" && m.modelKey === "seedance2_5")!;
    for (const mode of resolveModelArchetype(runwayModel, { variant: EVERY_VARIANT })!.modes) {
      expect(mode.params.some((p) => p.key === "output_format")).toBe(false);
    }
  });
});
