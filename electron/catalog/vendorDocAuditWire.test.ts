import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { applyBuiltinSeeds } from "./seedBuiltins";

const fixtureValue = (key: string): unknown => {
  if (key === "model") return "fixture-model";
  if (key === "file") return "fixture.wav";
  if (key === "image_with_roles") return [{ url: "https://fixture.invalid/ref.png", role: "reference_image" }];
  if (key.endsWith("_urls") || key === "image_urls") return ["https://fixture.invalid/ref.png"];
  if (["generate_audio", "audio", "sound", "instrumental", "customMode", "defaultParamFlag", "return_last_frame", "watermark"].includes(key)) return false;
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
    expect(mappings.filter((mapping) => mapping.vendorKey === "kie")).toHaveLength(40);
    // 2026-09-28 −2 apimart：Sora 2 退役（文生 + 图生两条 mapping 随目录行一起摘掉）。
    expect(mappings.filter((mapping) => mapping.vendorKey === "apimart")).toHaveLength(128); // 2026-12-10 +10：Nano Banana 3 / Ext 各文生+改图，MAGI-2 / HappyWan / Prime 各文生+图生；2026-12-05 −4：Nano Banana 第一代 2 条、Suno V5.5 / Sounds V5.5 各 1 条下架；2026-11-26 +3：Seedance 2.5 样片行（文生 + 图生 + 出高清）；2026-11-12 +6：Seedream 5.5 / 可灵 4.0 Flash / MiniMax H3-Max 各 2 条；之前： Suno V6 音乐/音效 +6；媒体 +4：GPT Image 2.6 Flare/Sunburst 各 t2i+改图；2026-11-07 +49：剩余图片 11 个各 2 条、视频 14 个各 2 条（Vidu Q4 预览版只有图生 1 条）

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
