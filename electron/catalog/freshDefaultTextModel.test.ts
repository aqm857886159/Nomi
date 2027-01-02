import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWorld, seedOldUserData } from "../../tests/world";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { modelImageInputSupport } from "../ai/agentUserContent";
import { APIMART_FRESH_DEFAULT_TEXT_MODEL as DEFAULT } from "./apimartTexts";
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

describe("the fresh-install default text model", () => {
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

  function onlyApimartOnDisk() {
    mutateCatalog((tx, state) => {
      for (const vendor of state.vendors) {
        tx.upsertVendor(vendor.key === "apimart"
          ? { key: vendor.key, enabled: true, authType: "none" }
          : { key: vendor.key, enabled: false });
      }
    });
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

  it("1 & 2. brand-new install selects the default on boot 1 and keeps it on boot 2+", () => {
    freshSettingsEnv();
    ensureBuiltinModelSeeds();
    onlyApimartOnDisk();
    expect(priorityOf(readCatalog(), DEFAULT)).toBe(3);
    expect(chooseTextModel().model.modelKey).toBe(DEFAULT);

    ensureBuiltinModelSeeds();
    expect(priorityOf(readCatalog(), "gemini-4-neon")).toBeUndefined();
    expect(chooseTextModel().model.modelKey).toBe(DEFAULT);
  });

  /** 发布版代码落下的目录（tests/fixtures/old-user-data/default-assistant）。 */
  function releasedCatalog(version: "v0.25.1" | "v0.25.2") {
    const world = seedOldUserData(`default-assistant/${version}-fresh-apimart-text`);
    const restore = world.activate();
    cleanups.push(() => {
      restore();
      world.cleanup();
    });
    return path.join(world.settingsDir, "model-catalog.json");
  }

  const priorities = () => Object.fromEntries(readCatalog().models
    .filter((model) => model.vendorKey === "apimart" && model.kind === "text")
    .flatMap((model) => {
      const value = (model.meta as Record<string, unknown> | undefined)?.autoTextPriority;
      return value === undefined ? [] : [[model.modelKey, value]];
    }));

  function bootTwice(file: string) {
    ensureBuiltinModelSeeds();
    const first = fs.readFileSync(file, "utf8");
    ensureBuiltinModelSeeds();
    expect(fs.readFileSync(file, "utf8")).toBe(first);
    return JSON.parse(first) as CatalogState;
  }

  it("a real 0.25.2 fresh catalog moves its software-written 3 to the default, changing nothing else", () => {
    const file = releasedCatalog("v0.25.2");
    const released = JSON.parse(fs.readFileSync(file, "utf8")) as CatalogState;
    bootTwice(file);
    onlyApimartOnDisk();
    expect(chooseTextModel().model.modelKey).toBe(DEFAULT);

    // 同一份目录事先去掉那个 3 再对账：两份结果只差默认型号行上的这个值。
    const unmarkedInput = structuredClone(released);
    delete (unmarkedInput.models.find((model) => model.modelKey === "gemini-4-neon")!.meta as Record<string, unknown>).autoTextPriority;
    const marked = applyBuiltinSeeds(released, LATER).state;
    const unmarked = applyBuiltinSeeds(unmarkedInput, LATER).state;
    const target = unmarked.models.find((model) => model.vendorKey === "apimart" && model.modelKey === DEFAULT)!;
    (target.meta as Record<string, unknown>).autoTextPriority = 3;
    expect(marked).toEqual(unmarked);
  });

  it("a real 0.25.1 catalog (no 3 on disk) keeps every priority", () => {
    const file = releasedCatalog("v0.25.1");
    const before = priorities();
    bootTwice(file);
    expect(priorities()).toEqual(before);
    onlyApimartOnDisk();
    expect(chooseTextModel().model.modelKey).toBe("deepseek-v4-pro");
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

  it("7. a model the user picked survives the upgrade of a 0.25.2 catalog", () => {
    const file = releasedCatalog("v0.25.2");
    const userPicks = ["gpt-6-luna", "deepseek-v4-pro", "gemini-4-neon"] as const;
    const picked = () => userPicks.flatMap((pick) => [false, true].map((image) => chooseTextModel(pick, image, "apimart").model.modelKey));
    mutateCatalog((tx) => { tx.upsertVendor({ key: "apimart", enabled: true, authType: "none" }); });
    const before = picked();
    expect(before).toEqual(userPicks.flatMap((pick) => [pick, pick]));

    bootTwice(file);
    expect(picked()).toEqual(before);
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

    // Fresh install default disabled -> falls back to another working text model.
    const fresh = withApimartOnly(applyBuiltinSeeds(empty, NOW, { isFreshCatalog: true }).state);
    const freshWithoutDefault: CatalogState = {
      ...fresh,
      models: fresh.models.map((m) => (m.vendorKey === "apimart" && m.modelKey === DEFAULT ? { ...m, enabled: false } : m)),
    };
    const freshAvailability = createCatalogAvailability(freshWithoutDefault, () => "ok");
    expect(selectTextModelCandidates(freshWithoutDefault, undefined, false, freshAvailability)[0]!.model.modelKey)
      .toBe(DEFAULT === "deepseek-v4-pro" ? "deepseek-v4.1-flash" : "deepseek-v4-pro");
    const freshImageTop = selectTextModelCandidates(freshWithoutDefault, undefined, true, freshAvailability)[0]!.model;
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

  it("non-fresh re-seed (e.g. default applyBuiltinSeeds on whole-vendor restore) never writes the fresh-install 3", () => {
    const empty: CatalogState = { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
    const existing = applyBuiltinSeeds(empty, NOW).state;
    const withoutApimart = {
      ...existing,
      models: existing.models.filter((model) => model.vendorKey !== "apimart"),
    };
    const reseeded = applyBuiltinSeeds(withoutApimart, LATER).state;
    expect(priorityOf(reseeded, "gemini-4-neon")).toBeUndefined();
    expect(priorityOf(reseeded, "deepseek-v4-pro")).toBe(2);
    expect(priorityOf(reseeded, "deepseek-v4.1-flash")).toBe(1);
    expect(topAutomaticModels(reseeded, 2)).toEqual(["deepseek-v4-pro", "deepseek-v4.1-flash"]);
  });
});
