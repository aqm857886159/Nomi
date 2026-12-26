import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWorld, seedOldUserData } from "../../tests/world";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { modelImageInputSupport } from "../ai/agentUserContent";
import { chooseTextModel, selectTextModelCandidates } from "../ai/textBrainResolver";
import { SEEDED_CONFIG_FILES } from "../settings/sideBySideInstallSeed";
import { createCatalogAvailability } from "./catalogModelAvailability";
import { ensureBuiltinModelSeeds, mutateCatalog, readCatalog } from "./catalogStore";
import { applyBuiltinSeeds } from "./seedBuiltins";
import type { CatalogState } from "./types";

const NOW = "2026-12-23T20:00:00.000Z";
const LATER = "2026-12-24T00:00:00.000Z";

function withApimartOnly(state: CatalogState): CatalogState {
  return {
    ...state,
    vendors: state.vendors.map((vendor) => ({
      ...vendor,
      enabled: vendor.key === "apimart",
      ...(vendor.key === "apimart" ? { authType: "none" as const } : {}),
    })),
  };
}

function topAutomaticModels(state: CatalogState, count = 3): string[] {
  const onlyApimart = withApimartOnly(state);
  const availability = createCatalogAvailability(onlyApimart, () => "ok");
  return selectTextModelCandidates(onlyApimart, undefined, false, availability)
    .slice(0, count)
    .map((candidate) => candidate.model.modelKey);
}

function priorityOf(state: CatalogState, modelKey: string): unknown {
  const row = state.models.find((model) => model.vendorKey === "apimart" && model.modelKey === modelKey);
  return (row?.meta as Record<string, unknown> | undefined)?.autoTextPriority;
}

describe("gemini-4-neon default text model is fresh-install-only", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    while (cleanups.length > 0) cleanups.pop()!();
  });

  function freshSettingsEnv() {
    const rootDir = makeTempDir("nomi-fresh-default-model-");
    const settingsDir = path.join(rootDir, "settings");
    const projectsDir = path.join(rootDir, "projects");
    fs.mkdirSync(settingsDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });
    vi.stubEnv("NOMI_SETTINGS_DIR", settingsDir);
    vi.stubEnv("NOMI_PROJECTS_DIR", projectsDir);
    cleanups.push(() => {
      fs.rmSync(rootDir, { recursive: true, force: true });
    });
    return { rootDir, settingsDir, projectsDir };
  }

  function existingWorldWith(transform?: (state: CatalogState) => void) {
    const world = buildWorld({ builtinSeeds: false, projects: [] });
    const restore = world.activate();
    cleanups.push(() => {
      restore();
      world.cleanup();
    });
    // Seed as a non-fresh (pre-existing) catalog so gemini-4-neon starts without autoTextPriority.
    mutateCatalog((tx, state) => {
      const seeded = applyBuiltinSeeds(state, NOW, { isFreshCatalog: false }).state;
      if (transform) transform(seeded);
      Object.assign(state, seeded);
      for (const vendor of state.vendors) {
        if (vendor.key === "apimart") {
          tx.upsertVendor({ key: vendor.key, enabled: true, authType: "none" });
        }
      }
    });
    return world;
  }

  it("1 & 2. brand-new install selects gemini-4-neon on boot 1 and keeps priority 3 on boot 2+ (even after unrelated drift)", () => {
    freshSettingsEnv();
    // Boot 1: model-catalog.json does not exist -> isFreshCatalog: true
    ensureBuiltinModelSeeds();
    const boot1 = readCatalog();
    expect(priorityOf(boot1, "gemini-4-neon")).toBe(3);
    expect(priorityOf(boot1, "deepseek-v4-pro")).toBe(2);
    expect(priorityOf(boot1, "deepseek-v4.1-flash")).toBe(1);
    expect(topAutomaticModels(boot1)).toEqual(["gemini-4-neon", "deepseek-v4-pro", "deepseek-v4.1-flash"]);

    // Enable apimart with authType: none so chooseTextModel runs end-to-end against disk catalog.
    mutateCatalog((tx, state) => {
      const apimart = state.vendors.find((vendor) => vendor.key === "apimart")!;
      tx.upsertVendor({ key: apimart.key, enabled: true, authType: "none" });
      for (const vendor of state.vendors) {
        if (vendor.key !== "apimart") tx.upsertVendor({ key: vendor.key, enabled: false });
      }
    });
    expect(chooseTextModel().model.modelKey).toBe("gemini-4-neon");

    // Boot 2: model-catalog.json now exists -> isFreshCatalog: false, keeps priority 3
    ensureBuiltinModelSeeds();
    const boot2 = readCatalog();
    expect(priorityOf(boot2, "gemini-4-neon")).toBe(3);
    expect(chooseTextModel().model.modelKey).toBe("gemini-4-neon");

    // Boot 3 with unrelated meta/pricing drift on gemini-4-neon -> reconciles drift without wiping autoTextPriority: 3
    mutateCatalog((tx, state) => {
      const neon = state.models.find((model) => model.vendorKey === "apimart" && model.modelKey === "gemini-4-neon")!;
      tx.upsertModel({ ...neon, meta: { ...(neon.meta as Record<string, unknown>), supportsImageInput: false } });
    });
    ensureBuiltinModelSeeds();
    const boot3 = readCatalog();
    const neonAfterDrift = boot3.models.find((model) => model.vendorKey === "apimart" && model.modelKey === "gemini-4-neon")!;
    expect((neonAfterDrift.meta as Record<string, unknown>).supportsImageInput).toBe(true);
    expect((neonAfterDrift.meta as Record<string, unknown>).autoTextPriority).toBe(3);
    expect(chooseTextModel().model.modelKey).toBe("gemini-4-neon");
  });

  it("3. existing install upgrading directly (no gemini-4-neon yet) stays on deepseek-v4-pro", () => {
    existingWorldWith((state) => {
      state.models = state.models.filter((model) => !(model.vendorKey === "apimart" && model.modelKey === "gemini-4-neon"));
    });
    expect(readCatalog().models.find((model) => model.vendorKey === "apimart" && model.modelKey === "gemini-4-neon")).toBeUndefined();

    ensureBuiltinModelSeeds();
    const upgraded = readCatalog();
    expect(priorityOf(upgraded, "gemini-4-neon")).toBeUndefined();
    expect(priorityOf(upgraded, "deepseek-v4-pro")).toBe(2);
    expect(priorityOf(upgraded, "deepseek-v4.1-flash")).toBe(1);
    expect(topAutomaticModels(upgraded, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });

  it("4. existing install that already has gemini-4-neon without autoTextPriority (#2263 catalog first) stays on deepseek-v4-pro", () => {
    existingWorldWith();
    ensureBuiltinModelSeeds();
    const upgraded = readCatalog();
    expect(priorityOf(upgraded, "gemini-4-neon")).toBeUndefined();
    expect(priorityOf(upgraded, "deepseek-v4-pro")).toBe(2);
    expect(topAutomaticModels(upgraded, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });

  it("5. side-by-side Preview install seeded from Stable stays on deepseek-v4-pro", () => {
    // Boot wiring invariant: Stable config copy must run before ensureBuiltinModelSeeds sees current === null.
    const mainSource = fs.readFileSync(new URL("../main.ts", import.meta.url), "utf8");
    const copyAt = mainSource.indexOf("seedFromStableInstallAtBoot()");
    const seedAt = mainSource.indexOf("ensureBuiltinModelSeeds()");
    expect(SEEDED_CONFIG_FILES).toContain("model-catalog.json");
    expect(copyAt).toBeGreaterThan(-1);
    expect(seedAt).toBeGreaterThan(copyAt);

    // Simulate Preview first boot immediately after Stable's model-catalog.json was copied in.
    const previewWorld = seedOldUserData("v0.24.1-apimart");
    const restore = previewWorld.activate();
    cleanups.push(() => {
      restore();
      previewWorld.cleanup();
    });

    ensureBuiltinModelSeeds();

    const previewCatalog = readCatalog();
    expect(priorityOf(previewCatalog, "gemini-4-neon")).toBeUndefined();
    expect(priorityOf(previewCatalog, "deepseek-v4-pro")).toBe(2);
    expect(topAutomaticModels(previewCatalog, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });

  it("6. legacy existing install missing autoTextPriority on deepseek-v4-pro backfills 2 and stays on deepseek-v4-pro", () => {
    existingWorldWith((state) => {
      state.models = state.models
        .filter((model) => !(model.vendorKey === "apimart" && model.modelKey === "gemini-4-neon"))
        .map((model) => {
          if (model.vendorKey !== "apimart") return model;
          if (model.modelKey === "deepseek-v4-pro" || model.modelKey === "deepseek-v4.1-flash") {
            const { autoTextPriority: _drop, ...restMeta } = (model.meta || {}) as Record<string, unknown>;
            return { ...model, meta: restMeta };
          }
          return model;
        });
    });

    ensureBuiltinModelSeeds();
    const migrated = readCatalog();
    expect(priorityOf(migrated, "deepseek-v4-pro")).toBe(2);
    expect(priorityOf(migrated, "deepseek-v4.1-flash")).toBe(1);
    expect(priorityOf(migrated, "gemini-4-neon")).toBeUndefined();
    expect(topAutomaticModels(migrated, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });

  it("7. explicit user selection (nomi.assistantModel) is never overridden by fresh/non-fresh boots or re-seeds", () => {
    freshSettingsEnv();
    ensureBuiltinModelSeeds(); // fresh boot 1 -> gemini-4-neon: 3
    mutateCatalog((tx, state) => {
      const apimart = state.vendors.find((vendor) => vendor.key === "apimart")!;
      tx.upsertVendor({ key: apimart.key, enabled: true, authType: "none" });
      for (const vendor of state.vendors) {
        if (vendor.key !== "apimart") tx.upsertVendor({ key: vendor.key, enabled: false });
      }
    });

    const userPicks = ["gpt-6-luna", "deepseek-v4-pro", "gemini-4-neon"] as const;
    // Assert immutability across fresh boot, subsequent boots, and explicit re-seeds.
    for (const pick of userPicks) {
      expect(chooseTextModel(pick, false, "apimart").model.modelKey).toBe(pick);
      expect(chooseTextModel(pick, true, "apimart").model.modelKey).toBe(pick);
    }

    ensureBuiltinModelSeeds(); // boot 2 (non-fresh)
    for (const pick of userPicks) {
      expect(chooseTextModel(pick, false, "apimart").model.modelKey).toBe(pick);
      expect(chooseTextModel(pick, true, "apimart").model.modelKey).toBe(pick);
    }

    const empty: CatalogState = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
    const variants = [
      withApimartOnly(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: true }).state),
      withApimartOnly(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: false }).state),
      withApimartOnly(applyBuiltinSeeds(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: false }).state, LATER, { isFreshCatalog: true }).state),
    ];

    for (const state of variants) {
      const availability = createCatalogAvailability(state, () => "ok");
      for (const pick of userPicks) {
        expect(selectTextModelCandidates(state, { vendorKey: "apimart", modelKey: pick }, false, availability).map((c) => c.model.modelKey))
          .toEqual([pick]);
        expect(selectTextModelCandidates(state, { vendorKey: "apimart", modelKey: pick }, true, availability).map((c) => c.model.modelKey))
          .toEqual([pick]);
      }
    }
  });

  it("8. retired/removed/suppressed default cleanly falls back for both text-only and image conversations", () => {
    const empty: CatalogState = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };

    // Existing install: deepseek-v4-pro disabled, removed, or suppressed -> falls back to deepseek-v4.1-flash (text) & vision model (image).
    const existing = withApimartOnly(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: false }).state);
    const existingVariants: CatalogState[] = [
      {
        ...existing,
        models: existing.models.map((m) => (m.vendorKey === "apimart" && m.modelKey === "deepseek-v4-pro" ? { ...m, enabled: false } : m)),
      },
      {
        ...existing,
        models: existing.models.filter((m) => !(m.vendorKey === "apimart" && m.modelKey === "deepseek-v4-pro")),
      },
      applyBuiltinSeeds(
        {
          ...existing,
          models: existing.models.filter((m) => !(m.vendorKey === "apimart" && m.modelKey === "deepseek-v4-pro")),
          suppressedBuiltinModels: [{ vendorKey: "apimart", modelKey: "deepseek-v4-pro" }],
        },
        LATER,
      ).state,
    ];

    for (const state of existingVariants) {
      const availability = createCatalogAvailability(state, () => "ok");
      const textTop = selectTextModelCandidates(state, undefined, false, availability)[0]!.model;
      expect(textTop.modelKey).toBe("deepseek-v4.1-flash");

      const imageTop = selectTextModelCandidates(state, undefined, true, availability)[0]!.model;
      expect(imageTop.modelKey).toBe("gemini-3.8-flash");
      expect(modelImageInputSupport(imageTop)).toBe("supported");
    }

    // Both deepseek-v4-pro & deepseek-v4.1-flash gone, and gemini-3.8-flash gone -> still lands on working text & vision models.
    const heavilyPruned: CatalogState = {
      ...existing,
      models: existing.models.filter(
        (m) => !(m.vendorKey === "apimart" && ["deepseek-v4-pro", "deepseek-v4.1-flash", "gemini-3.8-flash"].includes(m.modelKey)),
      ),
    };
    const prunedAvailability = createCatalogAvailability(heavilyPruned, () => "ok");
    const prunedTextTop = selectTextModelCandidates(heavilyPruned, undefined, false, prunedAvailability)[0]!.model;
    expect(prunedTextTop.modelKey).not.toBe("deepseek-v4-pro");
    expect(prunedTextTop.modelKey).not.toBe("deepseek-v4.1-flash");
    const prunedImageTop = selectTextModelCandidates(heavilyPruned, undefined, true, prunedAvailability)[0]!.model;
    expect(prunedImageTop.modelKey).not.toBe("gemini-3.8-flash");
    expect(modelImageInputSupport(prunedImageTop)).toBe("supported");

    // Fresh install default (gemini-4-neon) disabled/removed -> falls back to deepseek-v4-pro (text) & gemini-3.8-flash (image).
    const fresh = withApimartOnly(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: true }).state);
    const freshWithoutNeon: CatalogState = {
      ...fresh,
      models: fresh.models.map((m) => (m.vendorKey === "apimart" && m.modelKey === "gemini-4-neon" ? { ...m, enabled: false } : m)),
    };
    const freshAvailability = createCatalogAvailability(freshWithoutNeon, () => "ok");
    expect(selectTextModelCandidates(freshWithoutNeon, undefined, false, freshAvailability)[0]!.model.modelKey).toBe("deepseek-v4-pro");
    const freshImageTop = selectTextModelCandidates(freshWithoutNeon, undefined, true, freshAvailability)[0]!.model;
    expect(freshImageTop.modelKey).toBe("gemini-3.8-flash");
    expect(modelImageInputSupport(freshImageTop)).toBe("supported");

    // Explicit preference on retired models lands on registered vision-capable successors.
    for (const [retired, successor] of [
      ["deepseek-v4-flash", "deepseek-v4.1-flash"],
      ["gemini-4-argon", "gemini-4-neon"],
    ] as const) {
      const resolved = selectTextModelCandidates(existing, { vendorKey: "apimart", modelKey: retired }, true, createCatalogAvailability(existing, () => "ok"))[0]!.model;
      expect(resolved.modelKey).toBe(successor);
      expect(modelImageInputSupport(resolved)).toBe("supported");
    }
  });

  it("non-fresh re-seed (e.g. default applyBuiltinSeeds on whole-vendor restore) never sets gemini-4-neon priority", () => {
    const empty: CatalogState = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
    const existing = applyBuiltinSeeds(empty, NOW).state;
    const withoutApimart = {
      ...existing,
      models: existing.models.filter((model) => model.vendorKey !== "apimart"),
    };
    const reseeded = applyBuiltinSeeds(withoutApimart, LATER).state;
    expect(priorityOf(reseeded, "gemini-4-neon")).toBeUndefined();
    expect(priorityOf(reseeded, "deepseek-v4-pro")).toBe(2);
    expect(topAutomaticModels(reseeded, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });
});
