import { describe, expect, it } from "vitest";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { createNomiModelDescriptor } from "../agentLane/laneModelProvider.mjs";
import { modelImageInputSupport } from "../ai/agentUserContent";
import { selectTextModelCandidates } from "../ai/textBrainResolver";
import { nomiModelConfigFor } from "../ai/vendorModelConnection";
import { UPSTREAM_TEXT_MODEL_FACTS, type UpstreamTextModelKey } from "../shared/modelFacts.generated";
import {
  declaredToolCallsSupport,
  modelSupportsToolCalls,
  resolveStrictToolCallingSupport,
} from "../shared/textModelCapabilities";
import { createCatalogAvailability } from "./catalogModelAvailability";
import ownerMapJson from "./piOwnerMap.json";
import { applyBuiltinSeeds } from "./seedBuiltins";
import type { CatalogState } from "./types";

type OwnerEntry = {
  declareReasoning: boolean;
  thinkingProbe?: { checkedAt: string; evidence: string; levels: string[] };
};

const OWNER_MODELS = ownerMapJson.models as Record<string, OwnerEntry>;

function resolveDefaultAssistant(isFreshCatalog: boolean) {
  const empty: CatalogState = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
  const seeded = applyBuiltinSeeds(empty, "2026-12-28T00:00:00.000Z", { isFreshCatalog }).state;
  const apimartOnly: CatalogState = {
    ...seeded,
    vendors: seeded.vendors.map((vendor) => ({
      ...vendor,
      enabled: vendor.key === "apimart",
      ...(vendor.key === "apimart" ? { authType: "none" as const } : {}),
    })),
  };
  const availability = createCatalogAvailability(apimartOnly, () => "ok");
  const top = selectTextModelCandidates(apimartOnly, undefined, false, availability)[0];
  expect(top, `expected default assistant for isFreshCatalog=${String(isFreshCatalog)}`).toBeDefined();
  return top!;
}

describe("default assistant model capability registry gate (#350)", () => {
  it.each([
    { label: "fresh-install", isFreshCatalog: true },
    { label: "existing-install", isFreshCatalog: false },
  ])("$label default assistant has explicit, non-empty capability metadata end-to-end", ({ isFreshCatalog }) => {
    const { vendor, model } = resolveDefaultAssistant(isFreshCatalog);
    const fact = UPSTREAM_TEXT_MODEL_FACTS[model.modelKey as UpstreamTextModelKey];
    const owner = OWNER_MODELS[model.modelKey];

    expect(fact, `${model.modelKey} must be registered in UPSTREAM_TEXT_MODEL_FACTS`).toBeDefined();
    expect(owner, `${model.modelKey} must be registered in piOwnerMap.json`).toBeDefined();

    // 1. Context window: registered positive int, propagated into runtime config and descriptor (never 128K fallback).
    expect(Number.isInteger(fact.contextWindow) && (fact.contextWindow ?? 0) > 0).toBe(true);
    const config = nomiModelConfigFor({ ...vendor, authType: "bearer" as const }, model, "sk-fixture");
    const descriptor = createNomiModelDescriptor(config);
    expect(config.contextWindow).toBe(fact.contextWindow);
    expect(descriptor.contextWindow).toBe(fact.contextWindow);

    // 2. Max output tokens: explicit positive int in upstream registry.
    expect(Number.isInteger(fact.maxOutputTokens) && (fact.maxOutputTokens ?? 0) > 0).toBe(true);

    // 3. Reasoning / thinking support: explicit booleans + measured thinkingProbe; declared rows match pi-ai descriptor.
    expect(typeof fact.reasoning).toBe("boolean");
    expect(typeof fact.declareReasoning).toBe("boolean");
    if (fact.reasoning) {
      expect(owner.thinkingProbe?.levels.length ?? 0).toBeGreaterThanOrEqual(2);
      const activeLevels = fact.reasoningLevels.filter((level) => level !== "off");
      for (const probedLevel of owner.thinkingProbe?.levels ?? []) {
        expect(activeLevels).toContain(probedLevel);
      }
    }
    if (fact.declareReasoning) {
      expect(descriptor.reasoning).toBe(true);
      expect(descriptor.thinkingLevelMap).toEqual(fact.thinkingLevelMap);
      expect(fact.offToken).not.toBeUndefined();
      expect(getSupportedThinkingLevels(descriptor).filter((level) => level !== "off").length).toBeGreaterThanOrEqual(2);
    } else {
      expect(descriptor.reasoning).toBe(false);
    }

    // 4. Vision support: explicit boolean on catalog row, never "unknown", consistent with upstream modalities.
    expect(fact.inputModalities).toContain("text");
    const declaredVision = (model.meta as Record<string, unknown> | undefined)?.supportsImageInput;
    expect(typeof declaredVision).toBe("boolean");
    const visionSupport = modelImageInputSupport(model, config.kind);
    expect(visionSupport).toBe(declaredVision ? "supported" : "unsupported");
    if (declaredVision) {
      expect(fact.inputModalities).toContain("image");
    }

    // 5. Strict tool-calling support: explicit supportsToolCalls: true + deterministic single-source resolution.
    expect(declaredToolCallsSupport(model.meta)).toBe(true);
    expect(modelSupportsToolCalls(model.meta)).toBe(true);
    const strict = resolveStrictToolCallingSupport(config);
    expect(typeof strict.supported).toBe("boolean");
    if (config.kind === "openai-compatible") {
      expect((descriptor.compat as Record<string, unknown> | undefined)?.supportsStrictMode).toBe(strict.supported);
    }
    if (config.kind === "google-generative-ai") {
      expect(strict).toEqual({ supported: true, source: "google-native-version" });
    }
  });

  it("single-source tool-calling and strict-mode helpers reject undeclared/false metadata and resolve all 4 protocols", () => {
    expect(declaredToolCallsSupport(undefined)).toBeUndefined();
    expect(declaredToolCallsSupport({})).toBeUndefined();
    expect(declaredToolCallsSupport({ supportsToolCalls: false })).toBe(false);
    expect(declaredToolCallsSupport({ supportsToolCalls: true })).toBe(true);

    expect(resolveStrictToolCallingSupport({ kind: "openai-compatible", modelId: "deepseek-v4-pro" }))
      .toEqual({ supported: false, source: "relay-safe-default" });
    expect(resolveStrictToolCallingSupport({ kind: "openai-compatible", modelId: "deepseek-v4-pro", compat: { supportsStrictMode: true } }))
      .toEqual({ supported: true, source: "explicit-compat" });
    expect(resolveStrictToolCallingSupport({ kind: "openai-responses", modelId: "gpt-6.1-terra" }))
      .toEqual({ supported: false, source: "relay-safe-default" });
    expect(resolveStrictToolCallingSupport({ kind: "openai-responses", modelId: "gpt-6.1-terra", compat: { supportsStrictMode: true } }))
      .toEqual({ supported: true, source: "explicit-compat" });
    expect(resolveStrictToolCallingSupport({ kind: "anthropic", modelId: "claude-sonnet-5-5" }))
      .toEqual({ supported: false, source: "relay-safe-default" });
    expect(resolveStrictToolCallingSupport({ kind: "anthropic", modelId: "claude-sonnet-5-5", compat: { supportsStrictTools: true } }))
      .toEqual({ supported: true, source: "explicit-compat" });
    expect(resolveStrictToolCallingSupport({ kind: "google-generative-ai", modelId: "gemini-4-neon" }))
      .toEqual({ supported: true, source: "google-native-version" });
    expect(resolveStrictToolCallingSupport({ kind: "google-generative-ai", modelId: "gemini-2.0-flash" }))
      .toEqual({ supported: false, source: "google-native-version" });
    expect(resolveStrictToolCallingSupport({ kind: "google-generative-ai", modelId: "gemini-4-neon", compat: { supportsStrictMode: false } }))
      .toEqual({ supported: false, source: "explicit-compat" });
  });
});
