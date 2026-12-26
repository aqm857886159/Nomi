// Whole-catalog UI-control -> wire-payload sensitivity & reachability contract test (U018–U023).
// Proves structurally that:
//   1. Every non-plumbing UI parameter declared on any archetype mode is actually rendered by buildDynamicControls (U018).
//   2. Selecting any option / changing any UI-rendered control on any builtin HTTP model produces a real change
//      in the compiled outbound wire request (U019 Seedream, U020 GPT Image 2, U022 Kie Kling 3.0, U023 Fal Kling V3 Pro, A1 cfg_scale).
//   3. Default & cleared payloads never leak invalid vendor enums (U021 Fal Seedance "adaptive") or literal JSON null (A2).
import { describe, expect, it } from "vitest";
import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes";
import { MODEL_ARCHETYPES } from "../shared/modelArchetypes/builtInCatalog";
import { effectiveModeParams } from "../shared/modelArchetypes/modeParams";
import type { ModelArchetype } from "../shared/modelArchetypes/types";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import type { ModelParameterControl } from "../shared/videoCapabilities/types";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { buildProfileHttpRequest } from "../catalog/profileHttpRequest";
import { applyRequestTransform } from "../tasks/requestTransforms";
import { buildDynamicControls, type DynamicModelControl } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";
import type { CatalogState, HttpOperation, Mapping, Model, Vendor } from "../catalog/types";

const PLUMBING_RE = /^(?:webhook|callback|notify)(?:_?url|_?uri|_?endpoint)?$/i;
const REF_KEY_RE = /(?:^|_)(?:image|img|frame|video|audio|mask|markup|file)_?urls?$/i;

function seedFreshCatalog(): CatalogState {
  return applyBuiltinSeeds(
    { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    "2026-12-27T00:00:00.000Z",
  ).state;
}

type ParamDynamicControl = Extract<DynamicModelControl, { binding: "parameter" }>;

function defaultVal(control: ParamDynamicControl): string | number | boolean {
  if (control.defaultValue !== undefined) return control.defaultValue;
  if (control.options.length > 0) return control.options[0]!.value;
  if (control.type === "boolean") return false;
  if (control.type === "number") return typeof control.min === "number" ? control.min : 1;
  return "alpha";
}

function distinctValues(control: ParamDynamicControl): Array<string | number | boolean> {
  if (control.type === "image-url") return [];
  const base = defaultVal(control);
  if (control.options.length >= 2) {
    return [base, ...control.options.map((o) => o.value).filter((v) => v !== base)];
  }
  if (control.options.length === 1) return [];
  if (control.type === "boolean") return [base, !base];
  if (control.type === "number") {
    const numBase = Number(base);
    const step = typeof control.step === "number" && control.step > 0 ? control.step : 1;
    const max = typeof control.max === "number" ? control.max : numBase + step * 5;
    const min = typeof control.min === "number" ? control.min : Math.max(0, numBase - step);
    const alt = numBase + step <= max ? numBase + step : numBase - step >= min ? numBase - step : numBase + 1;
    return alt === numBase ? [] : [numBase, alt];
  }
  if (/voice/i.test(control.key)) return ["speaker://voice-a", "speaker://voice-b"];
  if (/task_?id/i.test(control.key)) return ["task-111", "task-222"];
  return [String(base), `${String(base)}-changed`];
}

function findMapping(mappings: Mapping[], model: Model, taskKind: string, modeId: string): Mapping | undefined {
  const byModel = mappings.filter((m) => m.vendorKey === model.vendorKey && m.modelKey === model.modelKey && m.taskKind === taskKind);
  return byModel.find((m) => m.modeId === modeId) ?? byModel.find((m) => !m.modeId);
}

function slotExtrasForMode(mode: ModelArchetype["modes"][number]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const slot of mode.slots) {
    const key = slot.inputKey;
    if (slot.kind === "first_frame") {
      out[key ?? "first_frame_url"] = "https://example.invalid/first.png";
      if (!key) out.first_frame_image = "https://example.invalid/first.png";
    } else if (slot.kind === "last_frame") {
      out[key ?? "last_frame_url"] = "https://example.invalid/last.png";
      if (!key) out.last_frame_image = "https://example.invalid/last.png";
    } else if (slot.kind === "image_ref") {
      const k = key ?? "image_urls";
      out[k] = slot.max === 1 && k === "image_url" ? "https://example.invalid/ref1.png" : ["https://example.invalid/ref1.png"];
      if (!key) out.image_url = "https://example.invalid/ref1.png";
    } else if (slot.kind === "video_ref" || slot.kind === "source_video") {
      const k = key ?? (slot.kind === "source_video" ? "source_video_url" : "reference_video_urls");
      out[k] = k.endsWith("s") ? ["https://example.invalid/vid1.mp4"] : "https://example.invalid/vid1.mp4";
    } else if (slot.kind === "audio_ref") {
      const k = key ?? "reference_audio_urls";
      out[k] = k.endsWith("s") ? ["https://example.invalid/aud1.mp3"] : "https://example.invalid/aud1.mp3";
    }
  }
  return out;
}

async function compileWireBody(
  vendor: Vendor,
  model: Model,
  mapping: Mapping,
  archetype: ModelArchetype,
  mode: ModelArchetype["modes"][number],
  taskKind: string,
  rawParams: Record<string, unknown>,
): Promise<unknown> {
  const op = mapping.create as HttpOperation;
  const eff = effectiveModeParams({
    archetype,
    modeId: mode.id,
    stored: rawParams,
  });
  const extras: Record<string, unknown> = {
    ...slotExtrasForMode(mode),
    ...eff.params,
    archetype: { id: archetype.id, modeId: mode.id },
  };
  const request = {
    kind: taskKind as never,
    prompt: "commercial product shot on sunlit travertine plinth",
    extras,
  };
  const built = buildProfileHttpRequest({
    vendor,
    model,
    operation: op,
    apiKey: "sk-test-fixture",
    request,
  });
  const body = op.request_transform
    ? await applyRequestTransform(op.request_transform, structuredClone(built.body), {
      baseUrl: vendor.baseUrlHint ?? "",
      request,
    })
    : built.body;
  return { url: built.url, query: built.query, body };
}

describe("whole-catalog UI control reachability & wire sensitivity (U018–U023)", () => {
  it("U018: every non-plumbing control declared on every archetype mode & vendorParams is rendered by buildDynamicControls", () => {
    const missing: string[] = [];
    for (const archetype of MODEL_ARCHETYPES) {
      for (const mode of archetype.modes) {
        const variants: Array<[string, ModelParameterControl[]]> = [
          ["base", mode.params],
          ...Object.entries(mode.vendorParams ?? {}),
        ];
        for (const [scope, params] of variants) {
          const rendered = new Set(
            buildDynamicControls({
              parameterControls: params,
              imageCatalogConfig: null,
              videoCatalogConfig: null,
              isImageLike: false,
              isVideoLike: false,
            }).map((c) => c.key),
          );
          for (const param of params) {
            if (param.type === "image-url" || PLUMBING_RE.test(param.key) || REF_KEY_RE.test(param.key)) continue;
            if (!rendered.has(param.key)) {
              missing.push(`${archetype.id}/${mode.id}@${scope}.${param.key} (${param.type})`);
            }
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("U019–U023 + A1: mutating any UI control on any builtin HTTP model must change the compiled wire body", async () => {
    const state = seedFreshCatalog();
    const vendorByKey = new Map(state.vendors.map((v) => [v.key, v]));
    const deadControls: string[] = [];

    for (const model of state.models) {
      const vendor = vendorByKey.get(model.vendorKey);
      const modelMeta = model.meta as Record<string, unknown> | undefined;
      const archetypeId = typeof modelMeta?.archetypeId === "string" ? modelMeta.archetypeId : undefined;
      if (!vendor || !archetypeId) continue;
      const specialized = resolveModelArchetype({ vendorKey: model.vendorKey, modelKey: model.modelKey, meta: modelMeta }, { variant: EVERY_VARIANT });
      if (!specialized) continue;

      for (const mode of specialized.modes) {
        const taskKind = modeTransportFor(mode, specialized, model.vendorKey);
        const mapping = findMapping(state.mappings, model, taskKind, mode.id);
        if (!mapping || !mapping.create || !("body" in mapping.create)) continue;

        const rendered = buildDynamicControls({
          parameterControls: mode.params,
          imageCatalogConfig: null,
          videoCatalogConfig: null,
          isImageLike: false,
          isVideoLike: false,
        });

        for (const ctrl of rendered) {
          if (ctrl.binding !== "parameter") continue;
          const values = distinctValues(ctrl as ParamDynamicControl);
          if (values.length < 2) continue;

          // Build baseline params where any optionConstraint prerequisites remain valid.
          const baseParams: Record<string, unknown> = {};
          for (const p of mode.params) {
            if (p.defaultValue !== undefined) baseParams[p.key] = p.defaultValue;
            else if (p.options.length > 0) baseParams[p.key] = p.options[0]!.value;
          }
          // Ensure dependent ratio/resolution pairs use a concrete aspect ratio when probing resolution!
          if (ctrl.key === "resolution") {
            if ("aspect_ratio" in baseParams && baseParams.aspect_ratio === "auto") baseParams.aspect_ratio = "16:9";
            if ("size" in baseParams && baseParams.size === "auto") baseParams.size = "16:9";
          }

          let baseline: unknown;
          try {
            baseline = await compileWireBody(vendor, model, mapping, specialized, mode, taskKind, {
              ...baseParams,
              [ctrl.key]: values[0],
            });
          } catch {
            continue;
          }
          let changedCount = 0;
          for (const candidate of values.slice(1)) {
            try {
              const mutated = await compileWireBody(vendor, model, mapping, specialized, mode, taskKind, {
                ...baseParams,
                [ctrl.key]: candidate,
              });
              if (JSON.stringify(mutated) !== JSON.stringify(baseline)) {
                changedCount += 1;
              }
            } catch {
              // Option rejected by strict cross-field constraint for this base combination; try next option.
            }
          }
          if (changedCount === 0) {
            deadControls.push(`${model.vendorKey}/${model.modelKey}/${mode.id}.${ctrl.key} (tried ${JSON.stringify(values.slice(0, 4))})`);
          }
        }
      }
    }

    expect(deadControls).toEqual([]);
  });

  it("U021 + U023 + A2: Fal Seedance 2.5 never sends 'adaptive', Fal Kling V3 Pro explicitly controls generate_audio, and cleared numeric params never leak JSON null", async () => {
    const state = seedFreshCatalog();
    const vendorByKey = new Map(state.vendors.map((v) => [v.key, v]));

    // U021: Fal Seedance 2.5 default and legacy 'adaptive' must emit 'auto', never 'adaptive'
    const seedance = state.models.find((m) => m.vendorKey === "fal" && m.modelKey === "bytedance/seedance-2.5")!;
    const seedanceArch = resolveModelArchetype({ vendorKey: "fal", modelKey: seedance.modelKey, meta: seedance.meta as Record<string, unknown> | undefined }, { variant: EVERY_VARIANT })!;
    const seedanceMap = findMapping(state.mappings, seedance, "text_to_video", "t2v")!;
    const seedanceMode = seedanceArch.modes.find((m) => m.id === "t2v")!;
    const seedanceDefault = (await compileWireBody(vendorByKey.get("fal")!, seedance, seedanceMap, seedanceArch, seedanceMode, "text_to_video", {}) as { body: Record<string, unknown> }).body;
    const seedanceLegacy = (await compileWireBody(vendorByKey.get("fal")!, seedance, seedanceMap, seedanceArch, seedanceMode, "text_to_video", { aspect_ratio: "adaptive" }) as { body: Record<string, unknown> }).body;
    expect(seedanceDefault.aspect_ratio).toBe("auto");
    expect(seedanceLegacy.aspect_ratio).toBe("auto");

    // U023: Fal Kling V3 Pro explicit generate_audio false vs true (prevents 50% silent overcharge $0.168/s vs $0.112/s)
    const klingFal = state.models.find((m) => m.vendorKey === "fal" && m.modelKey === "fal-ai/kling-video/v3/pro")!;
    const klingFalArch = resolveModelArchetype({ vendorKey: "fal", modelKey: klingFal.modelKey, meta: klingFal.meta as Record<string, unknown> | undefined }, { variant: EVERY_VARIANT })!;
    const klingFalMode = klingFalArch.modes.find((m) => m.id === "t2v")!;
    const klingFalMap = findMapping(state.mappings, klingFal, "text_to_video", "t2v")!;
    const klingOff = (await compileWireBody(vendorByKey.get("fal")!, klingFal, klingFalMap, klingFalArch, klingFalMode, "text_to_video", { generate_audio: false }) as { body: Record<string, unknown> }).body;
    const klingOn = (await compileWireBody(vendorByKey.get("fal")!, klingFal, klingFalMap, klingFalArch, klingFalMode, "text_to_video", { generate_audio: true }) as { body: Record<string, unknown> }).body;
    expect(klingOff.generate_audio).toBe(false);
    expect(klingOn.generate_audio).toBe(true);

    // A2: Cleared optional numeric inputs (null) must be omitted, never sent as literal JSON null
    const lyria = state.models.find((m) => m.vendorKey === "apimart" && m.modelKey === "flowmusic-lyria-3.5")!;
    const lyriaArch = resolveModelArchetype({ vendorKey: "apimart", modelKey: lyria.modelKey, meta: lyria.meta as Record<string, unknown> | undefined }, { variant: EVERY_VARIANT })!;
    const lyriaMode = lyriaArch.modes.find((m) => m.id === "music")!;
    const lyriaMap = findMapping(state.mappings, lyria, "text_to_audio", "music")!;
    const lyriaCleared = (await compileWireBody(vendorByKey.get("apimart")!, lyria, lyriaMap, lyriaArch, lyriaMode, "text_to_audio", { bpm: null, length: 30 }) as { body: Record<string, unknown> }).body;
    expect(lyriaCleared).not.toHaveProperty("bpm");
    const lyriaSet = (await compileWireBody(vendorByKey.get("apimart")!, lyria, lyriaMap, lyriaArch, lyriaMode, "text_to_audio", { bpm: 120, length: 30 }) as { body: Record<string, unknown> }).body;
    expect(lyriaSet.bpm).toBe("120");
  });
});
