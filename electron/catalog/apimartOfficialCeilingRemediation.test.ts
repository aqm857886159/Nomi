import { describe, expect, it, vi } from "vitest";
import { desktopT } from "../desktopStrings";
import * as vendorHttp from "../vendor/vendorHttp";
import { BUILTIN_VOICE_SUCCESSORS } from "../shared/audioCapabilities/seedAudio15WireFacts";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { executeMultipartOperation } from "./multipartOperation";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";
import { applyParamMap } from "./paramTranslate";
import { APIMART_AUDIO_MODELS } from "./apimartAudios";
import { APIMART_TEXT_MODELS } from "./apimartTexts";
import { SEED_AUDIO_VOICE_LINE_TRANSFORM, validateSeedAudioGenerateBody } from "./apimartSeedAudioVoice";
import { applyRequestTransformSync, validateRequestTransformSync } from "../tasks/requestTransforms";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes/entry";
import { UPSTREAM_TEXT_MODEL_FACTS } from "../shared/modelFacts.generated";
import { officialModelContextWindow } from "../shared/modelContextWindow";
import { readModelDeclaration } from "./modelDeclaration";
import { runAudioTask } from "../audioTaskRunner";
import type { Vendor } from "./types";

const seeded = applyBuiltinSeeds(
  { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
  "2026-12-30T00:00:00.000Z",
).state;

function previewAudio(modelKey: string, extras: Record<string, unknown> = {}) {
  const model = APIMART_AUDIO_MODELS.find((row) => row.modelKey === modelKey)!;
  const mapping = model.mappings.find((row) => row.taskKind === "text_to_audio")!;
  const selection = { vendorKey: "apimart", modelKey, modelMeta: { archetypeId: model.archetypeId }, taskKind: "text_to_audio" };
  const request = {
    kind: "text_to_audio" as const,
    prompt: "Bright cinematic chime",
    extras: applyHeadlessParamDefaults(extras, selection, mapping.create.defaultParams, mapping.create.body),
  };
  const params = applyParamMap(mapping.create.paramMap, taskTemplateParams(request, { ...selection, operation: mapping.create }), "text_to_audio");
  const context = buildTemplateContext({ request, params, model: { modelKey }, modelKey, apiKey: "fixture-only" });
  return buildHttpRequest({ baseUrl: "https://api.apimart.ai", authType: "bearer", apiKey: "fixture-only", context, operation: mapping.create });
}

describe("APIMart official capability ceiling remediation (Image / Video / Audio / Text)", () => {
  it("unlocks APIMart 14-image ceiling on nano-banana without altering KIE 10-image cap, and resolves official aliases", () => {
    const apimartNano = resolveModelArchetype({ vendorKey: "apimart", modelKey: "gemini-2.5-flash-image-preview" }, { variant: EVERY_VARIANT })!;
    const apimartEdit = apimartNano.modes.find((m) => m.id === "edit")!;
    expect(apimartEdit.slots[0]?.max).toBe(14);

    const kieNano = resolveModelArchetype({ vendorKey: "kie", modelKey: "google/nano-banana-edit" }, { variant: EVERY_VARIANT })!;
    expect(kieNano.modes.find((m) => m.id === "edit")?.slots[0]?.max).toBe(10);

    expect(resolveModelArchetype({ vendorKey: "apimart", modelKey: "nano-banana-ext" }, { variant: EVERY_VARIANT })?.id).toBe("nano-banana");
    expect(resolveModelArchetype({ vendorKey: "apimart", modelKey: "nano-banana-3-ext" }, { variant: EVERY_VARIANT })?.id).toBe("gemini-nano-banana-3-ext");
    expect(resolveModelArchetype({ vendorKey: "apimart", modelKey: "nano-banana-2-lite-ext" }, { variant: EVERY_VARIANT })?.id).toBe("gemini-3.1-flash-lite-image-ext");
    expect(resolveModelArchetype({ vendorKey: "apimart", modelKey: "gemini-3-pro-image-preview-official" }, { variant: EVERY_VARIANT })?.id).toBe("gemini-image-3-pro");
    expect(resolveModelArchetype({ vendorKey: "apimart", modelKey: "gpt-image-2-ext" }, { variant: EVERY_VARIANT })?.id).toBe("gpt-image-2");
  });

  it("wires official Whisper temperature/languages, omits hidden stale prompt, and rejects >25MB uploads pre-send", async () => {
    const whisper = APIMART_AUDIO_MODELS.find((row) => row.modelKey === "whisper-1")!;
    const mapping = whisper.mappings[0]!;
    const archetype = getArchetypeById("apimart-whisper")!;
    const langControl = archetype.modes[0]!.params.find((p) => p.key === "language")!;
    const tempControl = archetype.modes[0]!.params.find((p) => p.key === "temperature")!;
    expect(langControl.options.length).toBeGreaterThanOrEqual(15);
    expect(tempControl).toMatchObject({ type: "number", min: 0, max: 1, step: 0.1 });

    const sentFields: Record<string, string> = {};
    const request = { kind: "transcribe" as const, prompt: "隐藏未清掉的旧配音台词", extras: { language: "es", temperature: 0.2, file: "https://example.com/clip.mp3" } };
    const params = taskTemplateParams(request, { vendorKey: "apimart", modelKey: "whisper-1", modelMeta: { archetypeId: "apimart-whisper" }, operation: mapping.create });
    const context = buildTemplateContext({ request, params, model: { modelKey: "whisper-1" }, modelKey: "whisper-1", apiKey: "fixture-only" });
    await executeMultipartOperation({
      multipart: mapping.create.multipart!,
      context,
      resolveFile: async () => ({ bytes: Buffer.from("abc"), contentType: "audio/mpeg", fileName: "clip.mp3" }),
      send: async (form) => {
        for (const [k, v] of form.entries()) {
          if (typeof v === "string") sentFields[k] = v;
        }
        return { text: "hola" };
      },
    });
    expect(sentFields).toEqual({ model: "whisper-1", language: "es", temperature: "0.2", response_format: "verbose_json" });
    expect(sentFields).not.toHaveProperty("prompt");

    const apimartVendor = seeded.vendors.find((v) => v.key === "apimart") as Vendor;
    const whisperModel = seeded.models.find((m) => m.vendorKey === "apimart" && m.modelKey === "whisper-1")!;
    const runnerFields: Record<string, string> = {};
    const multipartSpy = vi.spyOn(vendorHttp, "requestMultipart").mockImplementation(async (_vendor, _key, _url, _headers, _query, form) => {
      for (const [k, v] of form.entries()) {
        if (typeof v === "string") runnerFields[k] = v;
      }
      return { text: "hola" };
    });
    try {
      await runAudioTask({
        vendor: apimartVendor,
        model: whisperModel,
        apiKey: "fixture-only",
        request: {
          kind: "transcribe",
          prompt: "隐藏未清掉的旧配音台词",
          extras: { language: "es", temperature: 0.2, file: `data:audio/mpeg;base64,${Buffer.from("abc").toString("base64")}` },
        },
        kind: "transcribe",
        taskId: "t-omit-prompt",
        projectId: "proj-test",
        nodeId: "node-test",
        mapping: null,
      });
    } finally {
      multipartSpy.mockRestore();
    }
    expect(runnerFields).toEqual({ model: "whisper-1", language: "es", temperature: "0.2", response_format: "verbose_json" });
    expect(runnerFields).not.toHaveProperty("prompt");

    const oversizedDataUrl = `data:audio/mpeg;base64,${Buffer.alloc(25 * 1024 * 1024 + 16).toString("base64")}`;
    await expect(runAudioTask({
      vendor: apimartVendor,
      model: whisperModel,
      apiKey: "fixture-only",
      request: { kind: "transcribe", prompt: "", extras: { file: oversizedDataUrl } },
      kind: "transcribe",
      taskId: "t-oversize",
      projectId: "proj-test",
      nodeId: "node-test",
      mapping: null,
    })).rejects.toThrow(/25 MB/);
  });

  it("wires Suno Sounds audio_format and Lyria 3.5 lyrics + seed while keeping default omitted bodies clean", () => {
    const soundsDefault = previewAudio("suno-sounds-v6.1", { sound_type: "loop", sound_tempo: 90, sound_key: "Cm" });
    expect(soundsDefault.body).not.toHaveProperty("audio_format");
    const soundsWav = previewAudio("suno-sounds-v6.1", { sound_type: "loop", sound_tempo: 90, sound_key: "Cm", audio_format: "wav" });
    expect(soundsWav.body).toMatchObject({ model: "suno", version: "v6.1", audio_format: "wav" });

    const lyriaArchetype = getArchetypeById("lyria-3.5")!;
    expect(lyriaArchetype.modes[0]!.params.find((p) => p.key === "seed")).toMatchObject({ type: "number", min: 0, step: 1 });
    const lyria = previewAudio("flowmusic-lyria-3.5", { lyrics: "[Verse] Neon rain", seed: 4217, length: 45 });
    expect(lyria.body).toMatchObject({ model: "flowmusic", version: "lyria-3.5", lyrics: "[Verse] Neon rain", seed: "4217", length: 45 });
  });

  it("preserves image-only generation when no voice was selected", () => {
    const image_urls = ["https://example.com/ref.png"];
    const { body } = previewAudio("seed-audio-1.5", { archetypeInput: { image_urls } });
    const context = { baseUrl: "https://api.apimart.ai" };
    expect(body).toMatchObject({ image_urls });
    expect(body).not.toHaveProperty("audio_urls");
    expect(applyRequestTransformSync(SEED_AUDIO_VOICE_LINE_TRANSFORM, body, context)).toEqual(body);
  });

  it.each([
    "file://voice-01ABC",
    BUILTIN_VOICE_SUCCESSORS.fable!.presetVoice,
    BUILTIN_VOICE_SUCCESSORS.alloy!.presetVoice,
  ])("refuses an image with the chosen voice %s before spend and dispatch", (preset_voice) => {
    const image_urls = ["https://example.com/ref.png"];
    const { body } = previewAudio("seed-audio-1.5", { preset_voice, archetypeInput: { image_urls } });
    const context = { baseUrl: "https://api.apimart.ai" };
    expect(body).toMatchObject({ image_urls, audio_urls: [preset_voice] });
    expect(() => validateRequestTransformSync(SEED_AUDIO_VOICE_LINE_TRANSFORM, body, context)).toThrow(desktopT("seedAudio.imageOrVoice"));
    expect(() => applyRequestTransformSync(SEED_AUDIO_VOICE_LINE_TRANSFORM, body, context)).toThrow(desktopT("seedAudio.imageOrVoice"));
  });

  it("rejects mixed uploads and more than six audio references without changing a valid spoken line", () => {
    expect(() => validateSeedAudioGenerateBody({
      task_type: "generate",
      prompt: "hello",
      image_urls: ["https://example.com/ref.png"],
      audio_urls: ["https://example.com/uploaded.mp3"],
    })).toThrow(desktopT("seedAudio.imageOrVoice"));

    expect(() => validateRequestTransformSync(SEED_AUDIO_VOICE_LINE_TRANSFORM, {
      task_type: "generate",
      prompt: "hello",
      audio_urls: [
        "https://example.com/1.mp3",
        "https://example.com/2.mp3",
        "https://example.com/3.mp3",
        "https://example.com/4.mp3",
        "https://example.com/5.mp3",
        "https://example.com/6.mp3",
        "speaker://zh_female_vv_uranus_bigtts",
      ],
    }, { baseUrl: "https://api.apimart.ai" })).toThrow(desktopT("seedAudio.tooManySources", { count: 6 }));

    const ok = applyRequestTransformSync(SEED_AUDIO_VOICE_LINE_TRANSFORM, {
      task_type: "generate",
      prompt: "你好世界",
      audio_urls: ["speaker://zh_female_vv_uranus_bigtts"],
    }, { baseUrl: "https://api.apimart.ai" }) as Record<string, unknown>;
    expect(String(ok.prompt)).toContain("@音频1");
  });

  it("projects piOwnerMap text context windows, qwen3.8-max always-on reasoning, and gemini-4-hydrogen text-only modality", () => {
    expect(officialModelContextWindow("deepseek-v4.1-flash")).toBe(1_000_000);
    expect(officialModelContextWindow("qwen3.8-27b")).toBe(1_000_000);
    expect(officialModelContextWindow("qwen3.8-2.4t-a95b")).toBe(1_000_000);

    const qwenMaxFact = UPSTREAM_TEXT_MODEL_FACTS["qwen3.8-max"];
    expect(qwenMaxFact.declareReasoning).toBe(true);
    expect(qwenMaxFact.offToken).toBeNull();
    expect(qwenMaxFact.canTurnOffThinking).toBe(false);
    expect(qwenMaxFact.reasoningLevels).not.toContain("off");
    const qwenRow = APIMART_TEXT_MODELS.find((m) => m.modelKey === "qwen3.8-max")!;
    expect(readModelDeclaration(qwenRow.meta).reasoning).toBe(true);

    const hydrogenFact = UPSTREAM_TEXT_MODEL_FACTS["gemini-4-hydrogen"];
    expect(hydrogenFact.inputModalities).toEqual(["text"]);
    expect(hydrogenFact.capabilityFlags).not.toContain("input_image");
  });
});
