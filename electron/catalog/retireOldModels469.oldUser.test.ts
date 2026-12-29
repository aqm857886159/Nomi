// v0.25.1 老项目与自定义中转回归套件（nomi-collab#469）：
// 逐一覆盖本次（2026-12-27）退役的全部 10 个内置模型：
//   1. v0.25.1 老目录升级：摘掉 10 条内置退役行与 seed- 路由，幂等；绝不碰用户自建路由、自定义中转与规则保留模型；
//   2. v0.25.1 老项目打开：每条退役模型节点无错打开、保留历史产物原模型名、芯片与后继解析给出新模型名与真实报价；
//   3. 读时档案 legacyIds 迁移（entry.ts）：5 个删除档案仍无缝迁到后继（含 Agnes 2.0 像素尺寸迁档位+比例）；
//   4. 全部 9 个媒体后继走真生产请求装配（dry-run）：产出无占位符、字段合法的出站请求；
//   5. 自定义中转：配着旧 modelKey 照样被档案识别，且 dry-run 原样发出旧 modelKey。
import { describe, expect, it } from "vitest";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { createCatalogAvailability } from "./catalogModelAvailability";
import { buildProfileHttpRequest } from "./profileHttpRequest";
import { applyHeadlessParamDefaults } from "./taskParams";
import { selectTextModelCandidates } from "../ai/textBrainResolver";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { RETIRED_MODELS, retiredModelFor } from "../shared/modelRetirement";
import {
  archetypeIdForModel,
  builtInHeadlessDefaults,
  builtInModeManifest,
  EVERY_VARIANT,
  resolveModelArchetype,
} from "../shared/modelArchetypes";
import { ensureArchetypeNodeMeta } from "../../src/workbench/generationCanvas/nodes/controls/archetypeMeta";
import { resolveUnavailableModelChip } from "../../src/workbench/generationCanvas/nodes/retiredModelChip";
import { pickRetiredSuccessor } from "../../src/workbench/generationCanvas/nodes/sameCapabilityAlternative";
import { normalizeStoreSnapshot } from "../../src/workbench/generationCanvas/store/canvasSnapshotNormalizer";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import type { ModelOption } from "../../src/config/models";
import type { CatalogState, HttpOperation, ProfileKind, Vendor } from "./types";

const NOW = "2026-12-27T00:00:00.000Z";
const emptyCatalog = (): CatalogState =>
  ({ version: 13, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }) as CatalogState;
const fresh = applyBuiltinSeeds(emptyCatalog(), NOW).state;

type RetiredExpectation = Readonly<{
  vendorKey: string;
  modelKey: string;
  label: string;
  kind: "text" | "image" | "audio";
  oldArchetypeId?: string;
  expectedArchetypeId?: string;
  successorKey: string;
  successorLabel: string;
  primaryTaskKind?: ProfileKind;
  expectedWireCheck?: (body: Record<string, unknown>) => void;
}>;

const RETIRED_469: readonly RetiredExpectation[] = [
  {
    vendorKey: "agnes",
    modelKey: "agnes-image-2.0-flash",
    label: "Agnes Image 2.0",
    kind: "image",
    oldArchetypeId: "agnes-image",
    expectedArchetypeId: "agnes-image-2.1",
    successorKey: "agnes-image-2.1-flash",
    successorLabel: "Agnes Image 2.1",
    primaryTaskKind: "text_to_image",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("agnes-image-2.1-flash");
      expect(body.size).toBe("1K");
      expect(body.ratio).toBe("1:1");
    },
  },
  {
    vendorKey: "agnes",
    modelKey: "agnes-2.0-flash",
    label: "Agnes 2.0 Flash",
    kind: "text",
    successorKey: "agnes-2.5-flash",
    successorLabel: "Agnes 2.5 Flash",
  },
  {
    vendorKey: "apimart",
    modelKey: "suno-v6",
    label: "Suno V6",
    kind: "audio",
    oldArchetypeId: "suno-v6",
    expectedArchetypeId: "suno-v6.1",
    successorKey: "suno-v6.1",
    successorLabel: "Suno V6.1",
    primaryTaskKind: "text_to_audio",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("suno");
      expect(body.version).toBe("v6.1");
    },
  },
  {
    vendorKey: "apimart",
    modelKey: "suno-v6-wild",
    label: "Suno V6 WILD",
    kind: "audio",
    oldArchetypeId: "suno-v6-wild",
    expectedArchetypeId: "suno-v6.1-wild",
    successorKey: "suno-v6.1-wild",
    successorLabel: "Suno V6.1 WILD",
    primaryTaskKind: "text_to_audio",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("suno");
      expect(body.version).toBe("v6.1-wild");
    },
  },
  {
    vendorKey: "apimart",
    modelKey: "suno-sounds-v6",
    label: "Suno Sounds V6",
    kind: "audio",
    oldArchetypeId: "suno-sfx-v6",
    expectedArchetypeId: "suno-sfx-v6.1",
    successorKey: "suno-sounds-v6.1",
    successorLabel: "Suno Sounds V6.1",
    primaryTaskKind: "text_to_audio",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("suno");
      expect(body.version).toBe("v6.1");
    },
  },
  {
    vendorKey: "apimart",
    modelKey: "suno-sounds-v6-wild",
    label: "Suno Sounds V6 WILD",
    kind: "audio",
    oldArchetypeId: "suno-sfx-v6-wild",
    expectedArchetypeId: "suno-sfx-v6.1-wild",
    successorKey: "suno-sounds-v6.1-wild",
    successorLabel: "Suno Sounds V6.1 WILD",
    primaryTaskKind: "text_to_audio",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("suno");
      expect(body.version).toBe("v6.1-wild");
    },
  },
  {
    vendorKey: "apimart",
    modelKey: "gemini-3.1-flash-image-preview",
    label: "Nano Banana 2",
    kind: "image",
    oldArchetypeId: "nano-banana-2",
    expectedArchetypeId: "nano-banana-2",
    successorKey: "gemini-nano-banana-2.1-ext",
    successorLabel: "Nano Banana 2.1 Ext",
    primaryTaskKind: "text_to_image",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("gemini-nano-banana-2.1-ext");
      expect(body.resolution).toBe("1K");
    },
  },
  {
    vendorKey: "kie",
    modelKey: "nano-banana",
    label: "Nano Banana",
    kind: "image",
    oldArchetypeId: "nano-banana",
    expectedArchetypeId: "nano-banana",
    successorKey: "nano-banana-2",
    successorLabel: "Nano Banana 2",
    primaryTaskKind: "text_to_image",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("nano-banana-2");
    },
  },
  {
    vendorKey: "runway",
    modelKey: "gemini_2.5_flash",
    label: "Runway Gemini 2.5 Flash Image",
    kind: "image",
    oldArchetypeId: "nano-banana",
    expectedArchetypeId: "nano-banana",
    successorKey: "gemini_image3.1_flash",
    successorLabel: "Runway Gemini Image 3.1 Flash",
    primaryTaskKind: "text_to_image",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("gemini_image3.1_flash");
    },
  },
  {
    vendorKey: "volcengine",
    modelKey: "doubao-seedream-4-0-250828",
    label: "Seedream 4.0",
    kind: "image",
    oldArchetypeId: "volcengine-seedream",
    expectedArchetypeId: "volcengine-seedream",
    successorKey: "doubao-seedream-5-0-260128",
    successorLabel: "Seedream 5.0 lite",
    primaryTaskKind: "text_to_image",
    expectedWireCheck: (body) => {
      expect(body.model).toBe("doubao-seedream-5-0-260128");
    },
  },
];

const CUSTOM_VENDOR: Vendor = {
  key: "my-custom-relay",
  name: "My Custom Relay",
  enabled: true,
  baseUrlHint: "https://relay.example.invalid",
  authType: "bearer",
  authHeader: "Authorization",
  createdAt: NOW,
  updatedAt: NOW,
};

describe("nomi-collab#469：v0.25.1 老项目与自定义中转回归", () => {
  it("本次退役批次完整登记在 RETIRED_MODELS，且显式保留项全部健在", () => {
    const batch = RETIRED_MODELS.filter((row) => row.since === "2026-12-27");
    expect(batch.map((row) => `${row.vendorKey}:${row.modelKey}`).sort()).toEqual(
      [...RETIRED_469.map((row) => `${row.vendorKey}:${row.modelKey}`), "apimart:nomi-audio"].sort(),
    );
    expect(retiredModelFor("apimart", "nomi-audio")).toMatchObject({
      disposition: "prune",
      successor: { vendorKey: "apimart", modelKey: "seed-audio-1.5" },
      movedModes: {
        transcribe: { vendorKey: "apimart", modelKey: "whisper-1" },
      },
    });
    // 明确按 #469 规则保留的模型不得被误删：
    const mustKeep: ReadonlyArray<[string, string]> = [
      ["apimart", "doubao-seedance-2.5-sample"],
      ["apimart", "gpt-image-2"],
      ["apimart", "kling-3.0-turbo"],
      ["apimart", "kling-v3"],
      ["apimart", "doubao-seedream-4.5"],
      ["apimart", "seed-audio-1.5"],
      ["apimart", "whisper-1"],
      ["apimart", "suno-v6.1"],
      ["apimart", "suno-v6.1-wild"],
      ["apimart", "suno-v6-mini"],
      ["apimart", "suno-sounds-v6.1"],
      ["apimart", "suno-sounds-v6.1-wild"],
      ["apimart", "suno-sounds-v6-mini"],
      ["kie", "happyhorse"],
      ["runway", "happyhorse_1_0"],
      ["metaso", "seedance-2.0-mini"],
      ["metaso", "seedance-2.0-fast"],
      ["dreamina", "dreamina-seedance-2.0"],
    ];
    for (const [vendorKey, modelKey] of mustKeep) {
      expect(
        fresh.models.some((model) => model.vendorKey === vendorKey && model.modelKey === modelKey),
        `${vendorKey}:${modelKey} must stay in catalog`,
      ).toBe(true);
    }
  });

  it("v0.25.1 老目录升级：摘掉 10 条内置退役行与 seed- 路由、幂等，绝不碰用户自建路由与自定义中转", () => {
    const v0251 = structuredClone(fresh);
    v0251.vendors.push(structuredClone(CUSTOM_VENDOR));

    for (const row of RETIRED_469) {
      // 老装机遗留的内置行 + seed- 路由
      v0251.models.push({
        vendorKey: row.vendorKey,
        modelKey: row.modelKey,
        labelZh: row.label,
        kind: row.kind,
        enabled: true,
        ...(row.oldArchetypeId ? { meta: { archetypeId: row.oldArchetypeId } } : {}),
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      });
      if (row.primaryTaskKind) {
        v0251.mappings.push({
          id: `seed-${row.vendorKey}-${row.modelKey.replace(/[^a-z0-9]+/gi, "-")}-${row.primaryTaskKind}`,
          vendorKey: row.vendorKey,
          taskKind: row.primaryTaskKind,
          modelKey: row.modelKey,
          name: `${row.label} · legacy seed`,
          enabled: true,
          create: { method: "POST", path: "/v1/legacy" },
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
        });
      }
      // 自定义中转站里配着同名旧 modelKey：绝对不能被内置下架表清掉
      v0251.models.push({
        vendorKey: CUSTOM_VENDOR.key,
        modelKey: row.modelKey,
        labelZh: `Relay ${row.label}`,
        kind: row.kind,
        enabled: true,
        ...(row.oldArchetypeId ? { meta: { archetypeId: row.oldArchetypeId } } : {}),
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      });
      if (row.primaryTaskKind) {
        v0251.mappings.push({
          id: `user-relay-${row.modelKey}`,
          vendorKey: CUSTOM_VENDOR.key,
          taskKind: row.primaryTaskKind,
          modelKey: row.modelKey,
          name: `Relay ${row.label}`,
          enabled: true,
          create: { method: "POST", path: "/v1/custom" },
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
        });
      }
    }
    // 用户在内置 vendor 上自建的非 seed- 路由也必须保留
    v0251.mappings.push({
      id: "user-apimart-custom-nb2",
      vendorKey: "apimart",
      taskKind: "text_to_image",
      modelKey: "gemini-3.1-flash-image-preview",
      name: "My custom NB2 route",
      enabled: true,
      create: { method: "POST", path: "/v1/images/generations" },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });

    const upgraded = applyBuiltinSeeds(v0251, NOW);
    expect(upgraded.changed).toBe(true);
    for (const row of RETIRED_469) {
      expect(
        upgraded.state.models.find((m) => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey),
        `builtin ${row.vendorKey}:${row.modelKey} should be pruned`,
      ).toBeUndefined();
      expect(
        upgraded.state.mappings.find(
          (mp) => mp.id.startsWith("seed-") && mp.vendorKey === row.vendorKey && mp.modelKey === row.modelKey,
        ),
        `seed mapping for ${row.vendorKey}:${row.modelKey} should be pruned`,
      ).toBeUndefined();
      expect(
        upgraded.state.models.find((m) => m.vendorKey === CUSTOM_VENDOR.key && m.modelKey === row.modelKey),
        `custom relay model ${row.modelKey} must survive`,
      ).toBeTruthy();
      if (row.primaryTaskKind) {
        expect(
          upgraded.state.mappings.find((mp) => mp.id === `user-relay-${row.modelKey}`),
          `custom relay mapping ${row.modelKey} must survive`,
        ).toBeTruthy();
      }
    }
    expect(upgraded.state.mappings.find((mp) => mp.id === "user-apimart-custom-nb2")).toBeTruthy();
    expect(applyBuiltinSeeds(upgraded.state, NOW).changed).toBe(false);
  });

  it("v0.25.1 老项目打开：全部 10 个退役模型节点正常加载，保留历史生成模型名，并解析后继显示名与真实价目", () => {
    const nodes: GenerationCanvasNode[] = RETIRED_469.map((row, idx) => ({
      id: `v0251-node-${idx}`,
      kind: row.kind === "text" ? "text" : row.kind === "audio" ? "audio" : "image",
      categoryId: "shots",
      title: `Shot ${idx + 1} (${row.label})`,
      prompt: `prompt for ${row.modelKey}`,
      position: { x: idx * 360, y: 0 },
      status: "success",
      meta: {
        modelKey: row.modelKey,
        modelVendor: row.vendorKey,
        modelLabel: row.label,
        ...(row.oldArchetypeId ? { archetype: { id: row.oldArchetypeId, modeId: row.kind === "audio" ? (row.modelKey.includes("sounds") ? "sfx" : "music") : "t2i" } } : {}),
      },
      result: {
        id: `res-${idx}`,
        type: row.kind === "text" ? "text" : row.kind === "audio" ? "audio" : "image",
        url: row.kind === "text" ? undefined : `nomi-local://asset/v0251-${idx}.${row.kind === "audio" ? "mp3" : "png"}`,
        text: row.kind === "text" ? "Historical script output" : undefined,
        model: row.label,
        createdAt: 1765000000000 + idx,
      },
      history: [
        {
          id: `hist-${idx}`,
          type: row.kind === "text" ? "text" : row.kind === "audio" ? "audio" : "image",
          url: row.kind === "text" ? undefined : `nomi-local://asset/v0251-${idx}.${row.kind === "audio" ? "mp3" : "png"}`,
          text: row.kind === "text" ? "Historical script output" : undefined,
          model: row.label,
          createdAt: 1765000000000 + idx,
        },
      ],
    })) as unknown as GenerationCanvasNode[];

    const snapshot = { nodes, edges: [], groups: [] };
    const normalized = normalizeStoreSnapshot(structuredClone(snapshot) as never).nodes as GenerationCanvasNode[];
    useGenerationCanvasStore.getState().restoreSnapshot(structuredClone(snapshot) as never, "v0.25.1-retired-469");
    const restored = useGenerationCanvasStore.getState().nodes;

    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull();
    expect(restored).toHaveLength(RETIRED_469.length);

    // 现役目录构造的可选模型列表（用于验证失败卡 / 设置「换成 〈后继〉」解析到现役后继行）
    const activeOptions: ModelOption[] = fresh.models
      .filter((model) => model.kind === "image" || model.kind === "audio")
      .map((model) => ({
        value: model.modelKey,
        label: model.labelZh ?? model.modelKey,
        vendor: model.vendorKey,
        modelKey: model.modelKey,
        kind: model.kind,
      }));

    for (const [idx, row] of RETIRED_469.entries()) {
      const nodeId = `v0251-node-${idx}`;
      for (const list of [normalized, restored]) {
        const opened = list.find((candidate) => candidate.id === nodeId)!;
        const meta = (opened.meta ?? {}) as Record<string, unknown>;
        // 1) 打开不静默改写节点配置，历史产出保留历史生成模型名
        expect(meta.modelKey, nodeId).toBe(row.modelKey);
        expect(meta.modelVendor, nodeId).toBe(row.vendorKey);
        expect(opened.result?.model, `${nodeId} result.model`).toBe(row.label);
        expect(opened.history?.[0]?.model, `${nodeId} history.model`).toBe(row.label);
      }

      // 2) 下架表精确指向同家同类现役后继
      const retired = retiredModelFor(row.vendorKey, row.modelKey);
      expect(retired, `${row.vendorKey}:${row.modelKey}`).toMatchObject({
        label: row.label,
        kind: row.kind,
        disposition: "prune",
        successor: { vendorKey: row.vendorKey, modelKey: row.successorKey },
      });

      const successorRow = fresh.models.find(
        (m) => m.vendorKey === row.vendorKey && m.modelKey === row.successorKey,
      )!;
      expect(successorRow, `successor ${row.vendorKey}:${row.successorKey}`).toBeTruthy();
      expect(successorRow.labelZh).toBe(row.successorLabel);

      if (row.kind === "text") {
        // 3a) 文本模型（agnes:agnes-2.0-flash → agnes:agnes-2.5-flash）：主进程自动落到同价后继
        const authed = structuredClone(fresh);
        authed.apiKeysByVendor.agnes = {
          vendorKey: "agnes",
          apiKey: "fixture-secret",
          enc: "safeStorage",
          enabled: true,
          createdAt: NOW,
          updatedAt: NOW,
        };
        const availability = createCatalogAvailability(authed, () => "ok");
        const candidates = selectTextModelCandidates(
          authed,
          { vendorKey: row.vendorKey, modelKey: row.modelKey },
          false,
          availability,
        );
        expect(candidates[0]?.vendor.key).toBe("agnes");
        expect(candidates[0]?.model.modelKey).toBe("agnes-2.5-flash");
        expect(candidates[0]?.model.labelZh).toBe("Agnes 2.5 Flash");
        expect(candidates[0]?.model.tokenPricing).toMatchObject({
          inputPerMTokUsd: 0.03,
          outputPerMTokUsd: 0.15,
        });
      } else {
        // 3b) 媒体模型：老节点胶囊展示原名+已下线，后继拾取命中带显示名的现役后继
        const chip = resolveUnavailableModelChip({
          selectedOption: null,
          vendorKey: row.vendorKey,
          modelKey: row.modelKey,
          candidateCount: activeOptions.length,
        });
        expect(chip).toEqual({ label: row.label, retired: true });
        const picked = pickRetiredSuccessor(activeOptions, {
          vendorKey: row.vendorKey,
          modelKey: row.modelKey,
        });
        expect(picked).toMatchObject({
          vendor: row.vendorKey,
          modelKey: row.successorKey,
          label: row.successorLabel,
        });
      }
    }

    // 4) 验证 APIMart Nano Banana 2 后继（2.1 Ext）报价精确等于旧款 $0.012 / $0.014 / $0.018（绝不是 $0.02688 官方价）
    for (const [resolution, expectedUsd] of [
      ["1K", 0.012],
      ["2K", 0.014],
      ["4K", 0.018],
    ] as const) {
      const quote = quoteFinalRequest(
        {
          vendorKey: "apimart",
          request: {
            kind: "text_to_image",
            prompt: "a red lantern in rain",
            extras: {
              modelKey: "gemini-nano-banana-2.1-ext",
              archetype: { id: "gemini-nano-banana-2.1-ext", modeId: "t2i" },
              archetypeInput: { size: "16:9", resolution },
            },
          },
        },
        fresh,
      );
      expect(quote, `NB 2.1 Ext ${resolution}`).toMatchObject({
        kind: "estimate",
        unit: "usd",
        usd: expectedUsd,
      });
    }
  });

  it("读时档案 legacyIds 迁移（entry.ts）：5 个删除档案无缝解析到后继，且 Agnes 2.0 像素尺寸自动迁到 1K + 比例", () => {
    const deletedArchetypeCases: ReadonlyArray<[string, string, string, string]> = [
      ["agnes-image", "agnes-image-2.1", "agnes-image-2.0-flash", "agnes"],
      ["suno-v6", "suno-v6.1", "suno-v6", "apimart"],
      ["suno-v6-wild", "suno-v6.1-wild", "suno-v6-wild", "apimart"],
      ["suno-sfx-v6", "suno-sfx-v6.1", "suno-sounds-v6", "apimart"],
      ["suno-sfx-v6-wild", "suno-sfx-v6.1-wild", "suno-sounds-v6-wild", "apimart"],
    ];

    for (const [oldId, nextId, oldModelKey, vendorKey] of deletedArchetypeCases) {
      // 显式 meta.archetypeId / meta.archetype.id / 仅 modelKey 三路都落同一个后继档案
      expect(
        resolveModelArchetype(
          { vendorKey, modelKey: oldModelKey, meta: { archetypeId: oldId } },
          { variant: EVERY_VARIANT },
        )?.id,
        `${oldId} via meta.archetypeId`,
      ).toBe(nextId);
      expect(
        resolveModelArchetype(
          { vendorKey, modelKey: oldModelKey, meta: { archetype: { id: oldId } } },
          { variant: EVERY_VARIANT },
        )?.id,
        `${oldId} via meta.archetype.id`,
      ).toBe(nextId);
      expect(
        resolveModelArchetype({ vendorKey, modelKey: oldModelKey, meta: {} }, { variant: EVERY_VARIANT })?.id,
        `${oldModelKey} by identifier`,
      ).toBe(nextId);
      expect(archetypeIdForModel(oldModelKey), `archetypeIdForModel(${oldModelKey})`).toBe(nextId);
      expect(builtInModeManifest(oldId), `builtInModeManifest(${oldId})`).toEqual(builtInModeManifest(nextId));
      expect(
        builtInHeadlessDefaults(oldId, oldId === "agnes-image" ? "text_to_image" : "text_to_audio", vendorKey),
        `builtInHeadlessDefaults(${oldId})`,
      ).toEqual(
        builtInHeadlessDefaults(nextId, oldId === "agnes-image" ? "text_to_image" : "text_to_audio", vendorKey),
      );
    }

    // Agnes 2.0 老节点像素尺寸 1024x768 → 自动迁到 1K + 4:3，保留改图模式与参考图
    const agnesOldMeta = {
      modelKey: "agnes-image-2.0-flash",
      archetype: { id: "agnes-image", modeId: "edit" },
      size: "1024x768",
      referenceImageUrls: ["https://example.invalid/ref.png"],
    };
    const migratedArchetype = resolveModelArchetype(
      { vendorKey: "agnes", modelKey: agnesOldMeta.modelKey, meta: agnesOldMeta },
      { variant: EVERY_VARIANT },
    )!;
    expect(migratedArchetype.id).toBe("agnes-image-2.1");
    expect(ensureArchetypeNodeMeta(agnesOldMeta, migratedArchetype)).toMatchObject({
      archetype: { id: "agnes-image-2.1", modeId: "edit" },
      size: "1K",
      ratio: "4:3",
      referenceImageUrls: agnesOldMeta.referenceImageUrls,
    });

    // 反例：未知档案 id 绝不瞎兜底
    expect(builtInModeManifest("nonexistent-archetype-xyz")).toBeUndefined();
    expect(resolveModelArchetype({ vendorKey: "custom", modelKey: "unknown-xyz", meta: { archetypeId: "nonexistent-archetype-xyz" } }, { variant: EVERY_VARIANT })).toBeNull();
  });

  it("全部 9 个媒体后继的 dry-run 请求按生产管线完整渲染，零未解析占位符且字段合法", () => {
    for (const row of RETIRED_469.filter((item) => item.kind !== "text")) {
      const vendor = fresh.vendors.find((candidate) => candidate.key === row.vendorKey)!;
      const successor = fresh.models.find(
        (candidate) => candidate.vendorKey === row.vendorKey && candidate.modelKey === row.successorKey,
      )!;
      const mapping = fresh.mappings.find(
        (candidate) =>
          candidate.vendorKey === row.vendorKey &&
          candidate.modelKey === row.successorKey &&
          candidate.taskKind === row.primaryTaskKind,
      )!;
      expect(mapping, `missing primary mapping for ${row.vendorKey}:${row.successorKey}`).toBeTruthy();

      const archetypeId = (successor.meta as { archetypeId?: string } | undefined)?.archetypeId;
      const selection = {
        vendorKey: row.vendorKey,
        modelKey: row.successorKey,
        modelMeta: successor.meta,
        archetypeId,
        taskKind: row.primaryTaskKind!,
        operation: mapping.create,
      };
      const rawRequest = {
        kind: row.primaryTaskKind!,
        prompt: "A quiet lantern by the canal",
        extras: applyHeadlessParamDefaults({}, selection, mapping.create.defaultParams, mapping.create.body),
      };
      const built = buildProfileHttpRequest({
        vendor,
        model: successor,
        apiKey: "sk-dry-run-fixture",
        request: rawRequest,
        operation: mapping.create,
      });

      expect(built.method).toBe("POST");
      expect(built.url).toMatch(/^https?:\/\//);
      expect(built.body && typeof built.body === "object").toBe(true);
      expect(JSON.stringify(built.body)).not.toContain("{{");
      row.expectedWireCheck?.(built.body as Record<string, unknown>);
    }
  });

  it("自定义中转配置任意旧 modelKey：仍识别能力档案并原样发出旧 key", () => {
    const relayOp: HttpOperation = {
      method: "POST",
      path: "/v1/generations",
      headers: { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" },
      body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" },
    };

    for (const row of RETIRED_469.filter((item) => item.kind !== "text")) {
      const relayModel = {
        vendorKey: CUSTOM_VENDOR.key,
        modelKey: row.modelKey,
        labelZh: `Custom ${row.label}`,
        kind: row.kind,
        enabled: true,
        createdAt: NOW,
        updatedAt: NOW,
      };
      // 1) 仅凭 modelKey（无 meta.archetypeId）也能认出能力档案
      expect(archetypeIdForModel(row.modelKey), `archetypeIdForModel(${row.modelKey})`).toBe(
        row.expectedArchetypeId,
      );
      expect(
        resolveModelArchetype(
          { vendorKey: CUSTOM_VENDOR.key, modelKey: row.modelKey, meta: {} },
          { variant: EVERY_VARIANT },
        )?.id,
        `resolveModelArchetype(${row.modelKey})`,
      ).toBe(row.expectedArchetypeId);

      // 2) dry-run 渲染原样发送用户配的旧 modelKey
      const built = buildProfileHttpRequest({
        vendor: CUSTOM_VENDOR,
        model: relayModel,
        apiKey: "sk-relay-fixture",
        request: { kind: row.primaryTaskKind!, prompt: "rain over tiled rooftops" },
        operation: relayOp,
      });
      expect(built.url).toBe("https://relay.example.invalid/v1/generations");
      expect(built.body).toEqual({ model: row.modelKey, prompt: "rain over tiled rooftops" });
      expect(JSON.stringify(built.body)).not.toContain("{{");
    }
  });
});
