// Automated APIMart official `.md` spec drift contract (R5.1 / P2).
// Compares every seeded APIMart image/video/audio model's specialized archetype against the machine-extracted
// official `docs.apimart.ai` contract snapshot (`tests/fixtures/apimart/official-doc-contracts.json`, refreshed
// via `pnpm run apimart:docs:sync`).
//
// Invariants enforced offline in CI:
//   1. 100% coverage: every seeded APIMart image/video/audio model must exist in `official-doc-contracts.json`.
//   2. Zero undocumented reference-image ceiling truncation:
//      - When the official `.md` declares `image_urls` without a fixed count cap (`maxImages: null`), Nomi must
//        not invent a finite `slot.max` unless explicitly frozen in `KNOWN_PRE_PR3_DOC_CEILING_GAPS`.
//      - When the official `.md` publishes a numeric ceiling `N`, Nomi's APIMart-specialized archetype must allow
//        at least `N` reference images (unless frozen in `KNOWN_PRE_PR3_DOC_CEILING_GAPS`).
//   3. Shrink-only debt ratchet: fixing a frozen gap requires deleting it from `KNOWN_PRE_PR3_DOC_CEILING_GAPS`,
//      so unlocked ceilings can never silently regress.

import { describe, expect, it } from "vitest";
import officialDocContracts from "../../tests/fixtures/apimart/official-doc-contracts.json";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { buildProfileHttpRequest, prepareGenerationRequest } from "../catalog/profileHttpRequest";
import { headlessReferenceOverlay } from "../catalog/taskParams";
import { selectTaskMapping } from "../catalog/types";
import { formatLaneModelIndex } from "../agentLane/laneModelContext";
import type { LaneComposerContext } from "../shared/agentLane/laneDesktopContracts";
import { agentModelEntry, modelSpecRow } from "../shared/agentCapabilities/modelSpecProjection";
import { agentModelEntrySchema } from "../shared/agentCapabilities/availableModelsSchema";
import { acceptsMultipleDeclaredImages } from "../shared/modelArchetypes/anchorPolicy";
import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes/entry";
import { referenceKeyCapacityDeclarationFor } from "../shared/modelArchetypes/referenceKeys";
import type { ModelArchetype } from "../shared/modelArchetypes/types";

type DocContractEntry = {
  modelKey: string;
  kind: "image" | "video" | "audio";
  docUrls: readonly string[];
  endpoint: string | null;
  requestFields: readonly string[];
  hasImageUrls: boolean;
  hasFirstFrameImage: boolean;
  hasLastFrameImage: boolean;
  maxImages: number | null;
  imageLimitEvidence: string | null;
};

type SeededMediaModel = {
  vendorKey: string;
  modelKey: string;
  modelAlias?: string | null;
  kind: "image" | "video" | "audio";
  meta?: Record<string, unknown>;
};

export type DocDriftViolation = {
  modelKey: string;
  reason: "missing-doc-contract" | "invented-finite-cap" | "truncated-numeric-cap" | "stale-known-gap";
  detail: string;
};

const IMAGE_SLOT_KINDS = new Set(["image_ref", "first_frame", "last_frame", "character_ref"]);

/**
 * Shrink-only ratchet of pre-existing APIMart ceiling gaps discovered by the 2026-12-30 live `.md` audit.
 * All 8 discovered gaps are now unlocked (empty set); never add new entries here — keep every APIMart model at its
 * official reference-image ceiling.
 */
const KNOWN_PRE_PR3_DOC_CEILING_GAPS: ReadonlySet<string> = new Set();

function archetypeImageCeiling(archetype: ModelArchetype | null | undefined): number | "unbounded" | 0 {
  if (!archetype) return 0;
  let best: number | "unbounded" | 0 = 0;
  for (const mode of archetype.modes) {
    const imgSlots = mode.slots.filter((slot) => IMAGE_SLOT_KINDS.has(slot.kind));
    if (imgSlots.length === 0) continue;
    if (imgSlots.some((slot) => slot.max === undefined)) return "unbounded";
    const modeTotal = imgSlots.reduce((sum, slot) => sum + (slot.max ?? 0), 0);
    if (modeTotal > best) best = modeTotal;
  }
  return best;
}

function evaluateApimartDocDrift(input: {
  seededModels: readonly SeededMediaModel[];
  contracts: Readonly<Record<string, DocContractEntry>>;
  resolveArchetype: (model: SeededMediaModel) => ModelArchetype | null | undefined;
  knownGaps: ReadonlySet<string>;
}): DocDriftViolation[] {
  const violations: DocDriftViolation[] = [];
  const seededKeys = new Set(input.seededModels.map((m) => m.modelKey));

  for (const gapKey of input.knownGaps) {
    if (!seededKeys.has(gapKey)) {
      violations.push({
        modelKey: gapKey,
        reason: "stale-known-gap",
        detail: `${gapKey} is no longer a seeded APIMart media model; remove it from KNOWN_PRE_PR3_DOC_CEILING_GAPS`,
      });
    }
  }

  for (const model of input.seededModels) {
    const contract = input.contracts[model.modelKey];
    if (!contract) {
      violations.push({
        modelKey: model.modelKey,
        reason: "missing-doc-contract",
        detail: `apimart/${model.modelKey} has no entry in tests/fixtures/apimart/official-doc-contracts.json (run pnpm run apimart:docs:sync)`,
      });
      continue;
    }

    const archMax = archetypeImageCeiling(input.resolveArchetype(model));
    let rawGap: DocDriftViolation | null = null;

    if (contract.hasImageUrls && contract.maxImages === null) {
      if (archMax !== "unbounded") {
        rawGap = {
          modelKey: model.modelKey,
          reason: "invented-finite-cap",
          detail: `official doc (${contract.docUrls[0]}) leaves image_urls unbounded, but archetype caps images at ${archMax}`,
        };
      }
    } else if (typeof contract.maxImages === "number" && contract.maxImages > 0) {
      if (archMax !== "unbounded" && archMax < contract.maxImages) {
        rawGap = {
          modelKey: model.modelKey,
          reason: "truncated-numeric-cap",
          detail: `official doc (${contract.docUrls[0]}: "${contract.imageLimitEvidence ?? contract.maxImages}") allows ${contract.maxImages} images, but archetype only allows ${archMax}`,
        };
      }
    }

    if (rawGap) {
      if (!input.knownGaps.has(model.modelKey)) violations.push(rawGap);
    } else if (input.knownGaps.has(model.modelKey)) {
      violations.push({
        modelKey: model.modelKey,
        reason: "stale-known-gap",
        detail: `apimart/${model.modelKey} now meets official doc ceiling (${contract.maxImages ?? "unbounded"}); remove it from KNOWN_PRE_PR3_DOC_CEILING_GAPS`,
      });
    }
  }

  return violations;
}

const seededState = applyBuiltinSeeds(
  { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
  "2026-12-30T00:00:00.000Z",
).state;

const seededApimartMedia: SeededMediaModel[] = seededState.models
  .filter((model): model is typeof model & { kind: "image" | "video" | "audio" } =>
    model.vendorKey === "apimart" && (model.kind === "image" || model.kind === "video" || model.kind === "audio"),
  )
  .map((model) => ({
    vendorKey: model.vendorKey,
    modelKey: model.modelKey,
    modelAlias: model.modelAlias,
    kind: model.kind,
    meta: model.meta as Record<string, unknown> | undefined,
  }))
  .sort((a, b) => a.modelKey.localeCompare(b.modelKey));

const contractsByModel = officialDocContracts.models as unknown as Readonly<Record<string, DocContractEntry>>;

const resolveLiveArchetype = (model: SeededMediaModel) =>
  resolveModelArchetype(
    { vendorKey: model.vendorKey, modelKey: model.modelKey, modelAlias: model.modelAlias, meta: model.meta },
    { variant: EVERY_VARIANT },
  );

describe("APIMart official .md spec drift contract", () => {
  it("covers 100% of seeded APIMart image/video/audio models with zero undocumented reference-image ceiling cuts", () => {
    expect(seededApimartMedia.length).toBeGreaterThanOrEqual(70);
    const violations = evaluateApimartDocDrift({
      seededModels: seededApimartMedia,
      contracts: contractsByModel,
      resolveArchetype: resolveLiveArchetype,
      knownGaps: KNOWN_PRE_PR3_DOC_CEILING_GAPS,
    });
    expect(violations).toEqual([]);
  });

  it("R17 mutation proof: fails immediately on invented cap, truncated numeric cap, upstream cap raise, missing doc contract, or stale gap debt", () => {
    const nb21 = seededApimartMedia.find((m) => m.modelKey === "gemini-nano-banana-2.1")!;
    const nb3 = seededApimartMedia.find((m) => m.modelKey === "gemini-nano-banana-3")!;
    const nb21Arch = resolveLiveArchetype(nb21)!;
    const nb3Arch = resolveLiveArchetype(nb3)!;

    // 1) Inventing a finite max (4) on an unbounded official doc (`maxImages: null`) -> red
    const cappedNb21: ModelArchetype = {
      ...nb21Arch,
      modes: nb21Arch.modes.map((mode) => ({
        ...mode,
        slots: mode.slots.map((slot) => (IMAGE_SLOT_KINDS.has(slot.kind) ? { ...slot, max: 4 } : slot)),
      })),
    };
    expect(
      evaluateApimartDocDrift({
        seededModels: [nb21],
        contracts: contractsByModel,
        resolveArchetype: () => cappedNb21,
        knownGaps: new Set(),
      }),
    ).toEqual([expect.objectContaining({ modelKey: "gemini-nano-banana-2.1", reason: "invented-finite-cap" })]);

    // 2) Truncating an explicit numeric cap (`14 -> 10`) -> red
    const cutNb3: ModelArchetype = {
      ...nb3Arch,
      modes: nb3Arch.modes.map((mode) => ({
        ...mode,
        slots: mode.slots.map((slot) => (IMAGE_SLOT_KINDS.has(slot.kind) ? { ...slot, max: 10 } : slot)),
      })),
    };
    expect(
      evaluateApimartDocDrift({
        seededModels: [nb3],
        contracts: contractsByModel,
        resolveArchetype: () => cutNb3,
        knownGaps: new Set(),
      }),
    ).toEqual([expect.objectContaining({ modelKey: "gemini-nano-banana-3", reason: "truncated-numeric-cap" })]);

    // 3) Upstream official doc raises cap (`14 -> 20`) while archetype stays at 14 -> red
    const raisedContracts: Record<string, DocContractEntry> = {
      "gemini-nano-banana-3": { ...contractsByModel["gemini-nano-banana-3"], maxImages: 20, imageLimitEvidence: "up to 20 images" },
    };
    expect(
      evaluateApimartDocDrift({
        seededModels: [nb3],
        contracts: raisedContracts,
        resolveArchetype: () => nb3Arch,
        knownGaps: new Set(),
      }),
    ).toEqual([expect.objectContaining({ modelKey: "gemini-nano-banana-3", reason: "truncated-numeric-cap" })]);

    // 4) Adding a new APIMart model without syncing official-doc-contracts.json -> red
    expect(
      evaluateApimartDocDrift({
        seededModels: [{ vendorKey: "apimart", modelKey: "future-apimart-image-9", kind: "image" }],
        contracts: contractsByModel,
        resolveArchetype: () => nb3Arch,
        knownGaps: new Set(),
      }),
    ).toEqual([expect.objectContaining({ modelKey: "future-apimart-image-9", reason: "missing-doc-contract" })]);

    // 5) Leaving an already-compliant model in knownGaps -> red (shrink-only ratchet)
    expect(
      evaluateApimartDocDrift({
        seededModels: [nb3],
        contracts: contractsByModel,
        resolveArchetype: () => nb3Arch,
        knownGaps: new Set(["gemini-nano-banana-3"]),
      }),
    ).toEqual([expect.objectContaining({ modelKey: "gemini-nano-banana-3", reason: "stale-known-gap" })]);
  });

  it("unbounded array slots (slot.max === undefined) preserve multi-image array shape/order on Agent headless & HTTP wire paths, while keeping explicit scalar slots scalar", () => {
    const apimartVendor = seededState.vendors.find((v) => v.key === "apimart")!;
    const cases = [
      { modelKey: "qwen-image-2.0", taskKind: "image_edit" as const, modeId: "edit", label: "Qwen-Image 2.0", kind: "image" as const },
      { modelKey: "grok-imagine-video-1.5", taskKind: "image_to_video" as const, modeId: "i2v", label: "Grok Imagine Video 1.5 官方", kind: "video" as const },
    ];

    for (const tc of cases) {
      const model = seededState.models.find((m) => m.vendorKey === "apimart" && m.modelKey === tc.modelKey)!;
      const mapping = selectTaskMapping(seededState.mappings, "apimart", tc.taskKind, tc.modelKey, tc.modeId)!;
      const context = { vendorKey: "apimart", modelKey: tc.modelKey, modelAlias: model.modelAlias, modelMeta: model.meta, taskKind: tc.taskKind };

      const decl = referenceKeyCapacityDeclarationFor("image_urls", context);
      expect(decl, tc.modelKey).toMatchObject({ family: "image", multiImage: true, source: "model-declaration" });
      expect(decl?.max, tc.modelKey).toBeUndefined();

      const archId = resolveLiveArchetype({
        vendorKey: "apimart",
        modelKey: tc.modelKey,
        modelAlias: model.modelAlias,
        kind: tc.kind,
        meta: model.meta as Record<string, unknown> | undefined,
      })!.id;

      for (const count of [1, 2, 5]) {
        const refs = Array.from({ length: count }, (_, i) => `https://assets.example.com/${tc.modelKey}/img-${i + 1}.png`);
        const overlay = headlessReferenceOverlay({ referenceImages: refs }, mapping.create.body, context);
        expect(overlay.image_urls, `${tc.modelKey} overlay (${count})`).toEqual(refs);

        const prepared = prepareGenerationRequest({
          vendor: apimartVendor,
          model,
          mapping,
          modeId: tc.modeId,
          request: {
            kind: tc.taskKind,
            prompt: "retain exact reference order",
            extras: { modelKey: tc.modelKey, archetype: { id: archId, modeId: tc.modeId }, referenceImages: refs },
          },
        });
        const built = buildProfileHttpRequest({
          vendor: apimartVendor,
          model,
          apiKey: "test-key",
          operation: mapping.create,
          request: prepared.request,
        });
        expect((built.body as Record<string, unknown>).image_urls, `${tc.modelKey} wire body (${count})`).toEqual(refs);
      }

      const entry = agentModelEntry({ vendor: "apimart", modelKey: tc.modelKey, modelAlias: model.modelAlias, label: tc.label, kind: tc.kind, meta: model.meta })!;
      expect(() => agentModelEntrySchema.parse(entry)).not.toThrow();
      expect(modelSpecRow(entry).accepts.multiImage, `${tc.modelKey} modelSpecRow.accepts.multiImage`).toBe(true);
      const laneText = formatLaneModelIndex(
        { model: { vendorKey: "apimart", modelKey: "text" }, availableModels: [entry] } as unknown as LaneComposerContext,
        { [tc.taskKind]: { vendor: "apimart", modelId: tc.modelKey } },
      );
      expect(laneText, `${tc.modelKey} laneModelContext`).toContain("图多张");
    }

    const grok2 = seededState.models.find((m) => m.vendorKey === "apimart" && m.modelKey === "grok-imagine-2.0-ext")!;
    const grok2Entry = agentModelEntry({ vendor: "apimart", modelKey: "grok-imagine-2.0-ext", modelAlias: grok2.modelAlias, label: "Grok Imagine 2.0", kind: "image", meta: grok2.meta })!;
    expect(() => agentModelEntrySchema.parse(grok2Entry)).not.toThrow();

    // Positive control: explicit scalar slot (asArray: false) without max remains single-image scalar and schema-clean.
    expect(acceptsMultipleDeclaredImages([{ kind: "image_ref", asArray: false }])).toBe(false);
    expect(acceptsMultipleDeclaredImages([{ kind: "first_frame" }])).toBe(false);
    expect(acceptsMultipleDeclaredImages([{ kind: "image_ref" }])).toBe(true);
    const scalarEntry = {
      modelId: "scalar-custom", modelAlias: null, vendor: "custom", label: "Scalar Custom", kind: "image" as const, defaultModeId: "edit",
      modes: [{ modeId: "edit", vendorTerm: "edit", intent: "edit", hint: "", params: [], slots: [{ kind: "image_ref" as const, label: "图", max: 1 }] }],
    };
    expect(() => agentModelEntrySchema.parse(scalarEntry)).not.toThrow();
    expect(modelSpecRow(scalarEntry).accepts.multiImage).toBe(false);
    const scalarOverlay = headlessReferenceOverlay(
      { referenceImages: ["https://assets.example.com/only-one.png"] },
      { first_frame_image: "{{request.params.first_frame_image}}" },
    );
    expect(scalarOverlay).toEqual({ first_frame_image: "https://assets.example.com/only-one.png" });
  });
});
