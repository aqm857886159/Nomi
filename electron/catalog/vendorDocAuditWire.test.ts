import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { applyBuiltinSeeds } from "./seedBuiltins";

const fixtureValue = (key: string): unknown => {
  if (key === "model") return "fixture-model";
  if (key === "file") return "fixture.wav";
  if (key === "image_with_roles") return [{ url: "https://fixture.invalid/ref.png", role: "reference_image" }];
  if (key.endsWith("_urls") || key === "image_urls") return ["https://fixture.invalid/ref.png"];
  if (["generate_audio", "audio", "sound", "instrumental", "customMode", "defaultParamFlag", "return_last_frame", "watermark", "nsfw_check", "google_search", "google_image_search", "image_search"].includes(key)) return false;
  if (["duration", "continueAt", "speed", "bpm", "length", "seed"].includes(key)) return 5;
  if (key === "resolution") return "720p";
  if (key === "aspect_ratio" || key === "size") return "16:9";
  if (key === "output_format") return "mp4";
  return `fixture-${key}`;
};

function templateKeys(value: unknown): string[] {
  if (typeof value === "string") {
    return Array.from(value.matchAll(/\{\{request\.params\.([^}]+)\}\}/g), (match) => match[1]);
  }
  if (Array.isArray(value)) return value.flatMap(templateKeys);
  if (value && typeof value === "object") return Object.values(value).flatMap(templateKeys);
  return [];
}

describe("official vendor-doc audit wire construction", () => {
  it("dry-runs every KIE and APIMart mapping, including reference-bearing modes", () => {
    const { state } = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-09-02T00:00:00.000Z");
    const mappings = state.mappings.filter((mapping) => mapping.vendorKey === "kie" || mapping.vendorKey === "apimart");
    // 2026-09-18 +6 kie（GPT Image 2.5 Flare/Sunburst 各 t2i+改图 = 4，Imagen 4 Fast/Ultra 各纯文生 = 2）
    // 与 +7 apimart（GPT Image 2.5 两档各 2 = 4，Gemini 3 Pro 图 t2i+改图 = 2，Grok Imagine 2.0 **只有** t2i = 1）。
    // 2026-10-06 +2 kie：Topaz 图片放大、Recraft 清晰放大，各只有一条 image_edit（没有 prompt，见 imageUpscale.ts）。
    // 2026-12-25 −4 kie：KIE Suno V5.5 已停用，删除 4 条旧映射（music/extend/cover/sounds）。
    // 2026-12-27 −2 kie：nomi-collab#469 退役 nano-banana 第一代（t2i + edit）。
    expect(mappings.filter((mapping) => mapping.vendorKey === "kie")).toHaveLength(34);
    // 2026-09-28 −2 apimart：Sora 2 退役（文生 + 图生两条 mapping 随目录行一起摘掉）。
    // 2026-12-25 +4 apimart：新增 Suno V6.1 / V6.1 WILD 及各自 Sounds 映射。
    // 2026-12-27：停用 nomi-audio 后 140 条；#469 再退役 6 条。
    // FLUX 3 Video 样片增加文生、媒体输入和转成片三条独立映射；
    // Grok Imagine 2.0 Ext 增加 image_edit，PixVerse V6 增加多图融合 reference 独立映射（+2）。
    expect(mappings.filter((mapping) => mapping.vendorKey === "apimart")).toHaveLength(139);
    expect(mappings.filter((mapping) => mapping.modelKey === "flux-3-video-sample").map(({ id }) => id).sort()).toEqual([
      "seed-apimart-flux-3-video-sample-final-text_to_video",
      "seed-apimart-flux-3-video-sample-image_to_video",
      "seed-apimart-flux-3-video-sample-text_to_video",
    ]);

    for (const mapping of mappings) {
      const operation = mapping.create;
      const params = Object.fromEntries(templateKeys(operation.body ?? operation.multipart).map((key) => [key, fixtureValue(key)]));
      const request = { kind: mapping.taskKind, prompt: "fixture prompt", extras: params };
      const context = buildTemplateContext({
        request,
        params,
        model: { modelKey: mapping.modelKey || "fixture-model" },
        modelKey: mapping.modelKey || "fixture-model",
        apiKey: "test-secret",
      });
      const built = buildHttpRequest({
        baseUrl: mapping.vendorKey === "kie" ? "https://api.kie.ai" : "https://api.apimart.ai",
        authType: "bearer",
        apiKey: "test-secret",
        context,
        operation,
      });
      const serialized = JSON.stringify({ url: built.url, query: built.query, body: built.body });
      expect(serialized, `${mapping.vendorKey}/${mapping.id} left a template placeholder`).not.toMatch(/\{\{[^}]+\}\}/);
      expect(built.url).toMatch(mapping.vendorKey === "kie" ? /api\.kie\.ai\/api\/v1/ : /api\.apimart\.ai\/v1/);
    }
  });
});
