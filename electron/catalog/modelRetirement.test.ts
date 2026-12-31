// 下架表（electron/shared/modelRetirement.ts）的门岗 + 老装机摘行回放。
// 源头规矩：下架行不得还在 curated 清单里（否则启动对账插回来、prune 摘掉，来回抖）；
// 「换成谁」必须指向现役同类 curated 行（不许指向空气，也不许指向另一张下架行）。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RETIRED_MODELS, SCHEDULED_RETIREMENTS, currentModelAddress, retiredModelFor, type RetiredModel, type RetiredModelOfKind } from "../shared/modelRetirement";
import { applyBuiltinSeeds, builtinCatalogModelKeys } from "./seedBuiltins";
import { pruneRetiredBuiltins } from "./builtinOwnedFields";
import type { CatalogState } from "./types";
import { createCatalogAvailability } from "./catalogModelAvailability";
import { selectTextModelCandidates, TextModelUnavailableError } from "../ai/textBrainResolver";
import { reconcileAssistantModelPref } from "../../src/workbench/ai/assistantModelIdentity";

const NOW = "2026-12-05T00:00:00.000Z";
const emptyCatalog = (): CatalogState => ({ version: 1, vendors: [], models: [], mappings: [] }) as unknown as CatalogState;
const fresh = applyBuiltinSeeds(emptyCatalog(), NOW).state;

describe("下架表门岗", () => {
  it.each(["doubao-seedream-4-0-250828", "doubao-seedream-4-5-251128", "doubao-seedream-5-0-260128"])("清理火山 %s，不替用户换型号", (modelKey) => {
    expect(retiredModelFor("volcengine", modelKey)).toMatchObject({ disposition: "prune", successor: null });
    const pro = fresh.models.find((model) => model.modelKey === "doubao-seedream-5-0-pro-260628")!;
    const old = { ...pro, modelKey };
    const mapping = fresh.mappings.find((row) => row.modelKey === pro.modelKey)!;
    const replay = applyBuiltinSeeds({ ...fresh, models: [...fresh.models, old], mappings: [...fresh.mappings, { ...mapping, modelKey, id: "seed-old" }, { ...mapping, modelKey, id: "custom" }] }, NOW);
    expect(replay.state.models.some((model) => model.modelKey === modelKey)).toBe(false);
    expect(replay.state.mappings.filter((row) => row.modelKey === modelKey).map((row) => row.id)).toEqual(["custom"]);
    expect(applyBuiltinSeeds(replay.state, NOW).changed).toBe(false);
  });

  it.each(["suno-v5.5", "suno-sounds-v5-5"])("Kie %s 只清理，不发下架提示", (key) => {
    expect(RETIRED_MODELS.find((row) => row.vendorKey === "kie" && row.modelKey === key)?.disposition).toBe("prune");
    expect(retiredModelFor("kie", key)).toBeUndefined();
  });

  it.each(RETIRED_MODELS.map((row) => [`${row.vendorKey}:${row.modelKey}`, row] as const))("%s 不在 curated 清单里", (_id, row) => {
    expect(builtinCatalogModelKeys(row.vendorKey).has(row.modelKey)).toBe(false);
    expect(fresh.models.find((m) => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey)).toBeUndefined();
  });

  it.each(RETIRED_MODELS.filter((row) => row.successor).map((row) => [`${row.vendorKey}:${row.modelKey}`, row] as const))(
    "%s 的后继是现役同类 curated 行",
    (_id, row) => {
      const successor = fresh.models.find((m) => m.vendorKey === row.successor!.vendorKey && m.modelKey === row.successor!.modelKey);
      expect(successor, `后继 ${row.successor!.vendorKey}:${row.successor!.modelKey} 不在 curated 清单里`).toBeTruthy();
      expect(successor!.kind).toBe(row.kind);
      expect(retiredModelFor(row.successor!.vendorKey, row.successor!.modelKey)).toBeUndefined();
    },
  );

  it("同一 (vendorKey, modelKey) 只登记一次", () => {
    const ids = RETIRED_MODELS.map((row) => `${row.vendorKey}:${row.modelKey}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("2026-12-05 起下架的行带下架前的显示名（老节点模型格、失败卡要说出原来用的是谁，行已经没了）", () => {
    for (const row of RETIRED_MODELS.filter((r) => r.since >= "2026-12-05")) expect(row.label?.trim(), row.modelKey).toBeTruthy();
  });

  it("反例：curated 里还在的现役行不是下架行（门岗不误伤）", () => {
    expect(retiredModelFor("apimart", "gemini-3.8-flash")).toBeUndefined();
    expect(retiredModelFor("kie", "kling-3.0")).toBeUndefined();
    expect(retiredModelFor("apimart", "gpt-image-2.5-flare")).toBeUndefined();
  });
});

describe("2026-12-05 那一批：老装机摘行回放", () => {
  const BATCH = RETIRED_MODELS.filter((row) => row.since === "2026-12-05");

  /** 升级前的老装机：五行与它们的种子路由都已落盘，用户还改过其中一行的名字。 */
  function oldInstall(): CatalogState {
    const models = BATCH.map((row) => ({
      vendorKey: row.vendorKey, modelKey: row.modelKey, labelZh: `我改过的 ${row.modelKey}`, kind: row.kind, enabled: true,
      createdAt: NOW, updatedAt: NOW,
    }) as CatalogState["models"][number]);
    const mappings = BATCH.filter((row) => row.kind !== "text").map((row) => ({
      id: `seed-apimart-${row.modelKey.replace(/\./g, "-")}-x`, vendorKey: row.vendorKey, taskKind: row.kind === "image" ? "text_to_image" : "text_to_audio",
      modelKey: row.modelKey, name: row.modelKey, enabled: true, create: { method: "POST", path: "/v1/x" }, createdAt: NOW, updatedAt: NOW,
    }) as CatalogState["mappings"][number]);
    const userMapping = {
      id: "user-my-nano-banana", vendorKey: "apimart", taskKind: "text_to_image", modelKey: "gemini-2.5-flash-image-preview",
      name: "我自建的路由", enabled: true, create: { method: "POST", path: "/v1/mine" }, createdAt: NOW, updatedAt: NOW,
    } as CatalogState["mappings"][number];
    return { ...fresh, models: [...fresh.models, ...models], mappings: [...fresh.mappings, ...mappings, userMapping] };
  }

  it("五行与种子路由被摘、幂等；用户自建路由不碰；别家同名行不碰", () => {
    const first = applyBuiltinSeeds(oldInstall(), NOW);
    expect(first.changed).toBe(true);
    for (const row of BATCH) {
      expect(first.state.models.find((m) => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey)).toBeUndefined();
      expect(first.state.mappings.find((mp) => mp.id.startsWith("seed-") && mp.vendorKey === row.vendorKey && mp.modelKey === row.modelKey)).toBeUndefined();
    }
    expect(first.state.mappings.find((mp) => mp.id === "user-my-nano-banana")).toBeTruthy();
    expect(first.state.models.find((m) => m.vendorKey === "kie" && m.modelKey === "kling-3.0")).toBeTruthy();
    const again = applyBuiltinSeeds(first.state, NOW);
    expect(again.changed).toBe(false);
  });

  it("自动角色挪给后继：V4.1 Flash 是同家后备、3.8 Flash 是自动读图", () => {
    const meta = (key: string) => fresh.models.find((m) => m.vendorKey === "apimart" && m.modelKey === key)?.meta as Record<string, unknown>;
    expect(meta("deepseek-v4.1-flash").autoTextPriority).toBe(1);
    expect(meta("gemini-3.8-flash").autoImageReader).toBe(true);
    expect(fresh.models.filter((m) => (m.meta as Record<string, unknown> | undefined)?.autoImageReader === true).map((m) => `${m.vendorKey}:${m.modelKey}`))
      .toEqual(["apimart:gemini-3.8-flash"]);
  });

  it("盘上没有 id 的路由（老文件 / 手改）不让启动对账崩，也不被摘", () => {
    const state = oldInstall();
    const noId = { vendorKey: "apimart", taskKind: "text_to_image", modelKey: "gemini-2.5-flash-image-preview", enabled: true } as unknown as CatalogState["mappings"][number];
    const next = applyBuiltinSeeds({ ...state, mappings: [...state.mappings, noId] }, NOW).state;
    expect(next.mappings).toContain(noId);
  });

  it("反例：什么都不摘时（空表）老装机的五行原样留着——证明上面那条红得起来", () => {
    const state = oldInstall();
    const models = [...state.models];
    const mappings = [...state.mappings];
    expect(pruneRetiredBuiltins(models, mappings, [])).toBe(false);
    for (const row of BATCH) expect(models.find((m) => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey)).toBeTruthy();
  });

  it("老 Kie 装机里的停用 Suno V5.5（含 sounds）在启动对账时直接摘除，幂等且不碰用户自建路由", () => {
    const oldKieSunoModels = [
      { vendorKey: "kie", modelKey: "suno-v5.5", labelZh: "Suno V5.5", kind: "audio", enabled: true, createdAt: NOW, updatedAt: NOW },
      { vendorKey: "kie", modelKey: "suno-sounds-v5-5", labelZh: "Suno Sounds V5.5", kind: "audio", enabled: true, createdAt: NOW, updatedAt: NOW },
    ] as CatalogState["models"];
    const oldKieSunoMappings = [
      { id: "seed-kie-suno-v5-5-music", vendorKey: "kie", taskKind: "text_to_audio", modelKey: "suno-v5.5", modeId: "music", name: "music", enabled: true, create: { method: "POST", path: "/api/v1/generate", body: { model: "V5_5" } }, createdAt: NOW, updatedAt: NOW },
      { id: "seed-kie-suno-v5-5-extend", vendorKey: "kie", taskKind: "text_to_audio", modelKey: "suno-v5.5", modeId: "extend", name: "extend", enabled: true, create: { method: "POST", path: "/api/v1/generate/upload-extend", body: { model: "V5_5" } }, createdAt: NOW, updatedAt: NOW },
      { id: "seed-kie-suno-v5-5-cover", vendorKey: "kie", taskKind: "text_to_audio", modelKey: "suno-v5.5", modeId: "cover", name: "cover", enabled: true, create: { method: "POST", path: "/api/v1/generate/upload-cover", body: { model: "V5_5" } }, createdAt: NOW, updatedAt: NOW },
      { id: "seed-kie-suno-sounds-v5-5-text_to_audio", vendorKey: "kie", taskKind: "text_to_audio", modelKey: "suno-sounds-v5-5", modeId: "sfx", name: "sfx", enabled: true, create: { method: "POST", path: "/api/v1/generate/sounds", body: { model: "V5_5" } }, createdAt: NOW, updatedAt: NOW },
      { id: "user-kie-suno-custom", vendorKey: "kie", taskKind: "text_to_audio", modelKey: "suno-v5.5", name: "custom", enabled: true, create: { method: "POST", path: "/api/v1/custom" }, createdAt: NOW, updatedAt: NOW },
    ] as unknown as CatalogState["mappings"];
    const first = applyBuiltinSeeds({ ...fresh, models: [...fresh.models, ...oldKieSunoModels], mappings: [...fresh.mappings, ...oldKieSunoMappings] }, NOW);
    expect(first.changed).toBe(true);
    expect(first.state.models.filter((m) => m.vendorKey === "kie" && (m.modelKey === "suno-v5.5" || m.modelKey === "suno-sounds-v5-5"))).toEqual([]);
    expect(first.state.mappings.filter((mp) => mp.id.startsWith("seed-kie-suno-"))).toEqual([]);
    expect(JSON.stringify(first.state.mappings.filter((mp) => mp.id.startsWith("seed-")))).not.toContain("V5_5");
    expect(first.state.mappings.find((mp) => mp.id === "user-kie-suno-custom")).toBeTruthy();
    expect(applyBuiltinSeeds(first.state, NOW).changed).toBe(false);
  });
});

describe("自带的配音「声音」（apimart/nomi-audio，上游 2027-01-06 停用）", () => {
  const row = retiredModelFor("apimart", "nomi-audio")!;
  /** 0.24.0 自己落盘的目录：里面真有「声音」这一行和它的配音、转写两条路由。 */
  const oldCatalog = () => JSON.parse(readFileSync(new URL("../../tests/fixtures/old-user-data/builtin-connection/v0.24.0-builtin-plain/model-catalog.json", import.meta.url), "utf8")) as CatalogState;
  const mine = { id: "user-my-voice", vendorKey: "apimart", taskKind: "text_to_audio", modelKey: "nomi-audio", name: "我自建的", enabled: true, create: { method: "POST", path: "/v1/mine" }, createdAt: NOW, updatedAt: NOW } as CatalogState["mappings"][number];

  it("老装机升级：配音那一行和它的两条路由摘掉，转写单独成一行；用户自建的路由不碰；再开一次不再改", () => {
    const old = oldCatalog();
    expect(old.models.some((m) => m.modelKey === "nomi-audio")).toBe(true);
    const { state } = applyBuiltinSeeds({ ...old, mappings: [...old.mappings, mine] }, NOW);
    expect(state.models.some((m) => m.vendorKey === "apimart" && m.modelKey === "nomi-audio")).toBe(false);
    expect(state.mappings.filter((m) => m.modelKey === "nomi-audio" || row.legacyMappingIds!.includes(m.id)).map((m) => m.id)).toEqual(["user-my-voice"]);
    expect(state.models.find((m) => m.vendorKey === "apimart" && m.modelKey === "whisper-1")).toMatchObject({ kind: "audio", enabled: true });
    expect(state.mappings.filter((m) => m.vendorKey === "apimart" && m.modelKey === "whisper-1").map((m) => m.taskKind)).toEqual(["transcribe"]);
    expect(applyBuiltinSeeds(state, NOW).changed).toBe(false);
  });

  it("搬了家的用法指向现役同类行；没搬家的原样", () => {
    for (const retired of RETIRED_MODELS) {
      for (const [modeId, home] of Object.entries(retired.movedModes ?? {})) {
        const target = fresh.models.find((m) => m.vendorKey === home.vendorKey && m.modelKey === home.modelKey);
        expect(target?.kind, `${home.modelKey} 是现役行`).toBe(retired.kind);
        expect(fresh.mappings.some((m) => m.vendorKey === home.vendorKey && m.modelKey === home.modelKey && m.taskKind === modeId), `${home.modelKey} 真有「${modeId}」这条路由`).toBe(true);
      }
    }
    const old = { vendorKey: "apimart", modelKey: "nomi-audio" };
    expect(currentModelAddress(old, "transcribe")).toEqual({ vendorKey: "apimart", modelKey: "whisper-1" });
    expect(currentModelAddress(old, "speech"), "配音那种用法不许悄悄换，要创作者点").toBe(old);
    expect(currentModelAddress(old, undefined)).toBe(old);
    expect(currentModelAddress({ vendorKey: "openai", modelKey: "nomi-audio" }, "transcribe"), "别家同名行不碰").toEqual({ vendorKey: "openai", modelKey: "nomi-audio" });
  });

  it("旧的六个音色每个都有去处", () => {
    expect(Object.keys(row.voiceSuccessors!).sort()).toEqual(["alloy", "echo", "fable", "nova", "onyx", "shimmer"]);
  });

  it("排了停用日、今天还在用的行：两头都是现役行，到期提醒在停用日之前", () => {
    const owner = JSON.parse(readFileSync(new URL("../../docs/engineering/concept-owners/catalog.model-retirement.json", import.meta.url), "utf8")) as { exception_deadlines: Array<{ id: string; due: string }> };
    expect(owner.exception_deadlines.map((entry) => entry.id).sort()).toEqual(SCHEDULED_RETIREMENTS.map((entry) => `${entry.modelKey}-shutdown`).sort());
    for (const entry of SCHEDULED_RETIREMENTS) {
      expect(retiredModelFor(entry.vendorKey, entry.modelKey), `${entry.modelKey} 今天还没下架`).toBeUndefined();
      for (const ref of [entry, entry.successor]) expect(fresh.models.find((m) => m.vendorKey === ref.vendorKey && m.modelKey === ref.modelKey)?.kind).toBe(entry.kind);
      const { due } = owner.exception_deadlines.find((candidate) => candidate.id === `${entry.modelKey}-shutdown`)!;
      expect(due < entry.shutdownOn, `${entry.modelKey} 的提醒 ${due} 要早于停用日 ${entry.shutdownOn}`).toBe(true);
    }
  });
});

describe("单一退役表收口与编译期后继闭环（Arch Wave W0-B）", () => {
  it("seedBuiltins.ts 不再自留第二份 RETIRED_APIMART_TEXT_MODEL_KEYS，keep_unlisted 行由统一退役表驱动且不被 prune 摘掉", () => {
    const seedSource = readFileSync(new URL("./seedBuiltins.ts", import.meta.url), "utf8");
    expect(seedSource).not.toContain("RETIRED_APIMART_TEXT_MODEL_KEYS");

    const keepUnlisted = RETIRED_MODELS.filter((row) => row.disposition === "keep_unlisted");
    expect(keepUnlisted.length).toBeGreaterThanOrEqual(3);

    const legacyModels = keepUnlisted.map((row) => ({
      vendorKey: row.vendorKey,
      modelKey: row.modelKey,
      labelZh: row.label ?? row.modelKey,
      kind: row.kind,
      enabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    }) as CatalogState["models"][number]);
    const modelsCopy = [...legacyModels];
    expect(pruneRetiredBuiltins(modelsCopy, [], RETIRED_MODELS)).toBe(false);
    expect(modelsCopy).toHaveLength(legacyModels.length);

    const seeded = applyBuiltinSeeds({ ...fresh, models: [...fresh.models, ...legacyModels] }, NOW).state;
    for (const row of keepUnlisted) {
      expect(seeded.models.find((m) => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey))
        .toMatchObject({ enabled: true, unlisted: true, meta: { catalogLifecycle: "legacy" } });
    }
  });

  it("编译期类型守卫：successor 只能指向现役同类内置行或显式 null（反例靠 @ts-expect-error 钉死）", () => {
    const validWithSuccessor: RetiredModel = {
      vendorKey: "apimart",
      modelKey: "legacy-text",
      kind: "text",
      since: "2026-12-13",
      disposition: "prune",
      successor: { vendorKey: "apimart", modelKey: "gemini-3.8-flash" },
    };
    const validWithoutSuccessor: RetiredModel = {
      vendorKey: "apimart",
      modelKey: "legacy-image",
      kind: "image",
      since: "2026-12-13",
      disposition: "prune",
      successor: null,
    };
    // 反例 1：指向不存在的 modelKey
    const badModelKey: RetiredModelOfKind<"text"> = {
      vendorKey: "apimart",
      modelKey: "legacy-text",
      kind: "text",
      since: "2026-12-13",
      disposition: "prune",
      // @ts-expect-error successor must point to an active builtin model in modelFacts.generated.ts
      successor: { vendorKey: "apimart", modelKey: "non-existent-text-model" },
    };
    // 反例 2：指向另一条已下架行（不再在现役清单里）
    const retiredAsSuccessor: RetiredModelOfKind<"text"> = {
      vendorKey: "apimart",
      modelKey: "legacy-text-2",
      kind: "text",
      since: "2026-12-13",
      disposition: "prune",
      // @ts-expect-error retired model cannot be a successor
      successor: { vendorKey: "apimart", modelKey: "deepseek-v4-flash" },
    };
    // 反例 3：跨类后继（图片下架行不能指向文本后继）
    const crossKindSuccessor: RetiredModelOfKind<"image"> = {
      vendorKey: "apimart",
      modelKey: "legacy-image-2",
      kind: "image",
      since: "2026-12-13",
      disposition: "prune",
      // @ts-expect-error image retired model cannot point to a text successor
      successor: { vendorKey: "apimart", modelKey: "gemini-3.8-flash" },
    };
    // 反例 4：漏写 successor 字段（无后继必须显式写 null）
    // @ts-expect-error successor is required (active same-kind ref or explicit null)
    const missingSuccessor: RetiredModelOfKind<"video"> = {
      vendorKey: "apimart",
      modelKey: "legacy-video",
      kind: "video",
      since: "2026-12-13",
      disposition: "prune",
    };
    expect([validWithSuccessor, validWithoutSuccessor, badModelKey, retiredAsSuccessor, crossKindSuccessor, missingSuccessor]).toHaveLength(6);
  });

  describe("文本模态全量迁移矩阵（覆盖退役表内每一条 text 行的三态：后继可用 / 后继停用或无钥匙 / 无后继）", () => {
    const RETIRED_TEXT_MODELS = RETIRED_MODELS.filter((row): row is RetiredModelOfKind<"text"> => row.kind === "text");

    function freshWithAuth(vendorKey: string, hasKey: boolean): CatalogState {
      const state = structuredClone(fresh);
      state.apiKeysByVendor = hasKey
        ? { [vendorKey]: { vendorKey, apiKey: "fixture-secret", enc: "safeStorage", enabled: true, createdAt: NOW, updatedAt: NOW } }
        : {};
      return state;
    }

    it.each(RETIRED_TEXT_MODELS.filter((r) => r.successor !== null).map((r) => [`${r.vendorKey}:${r.modelKey}`, r] as const))(
      "%s：后继可用 → 主进程与助手偏好同步落到后继；后继停用 / 无钥匙 → 拒落并报真实不可用原因",
      (_id, row) => {
        const successor = row.successor!;

        // 1. 后继可用
        const usableState = freshWithAuth(successor.vendorKey, true);
        const usableAvailability = createCatalogAvailability(usableState, () => "ok");
        const candidates = selectTextModelCandidates(usableState, { vendorKey: row.vendorKey, modelKey: row.modelKey }, false, usableAvailability);
        expect(candidates[0]?.vendor.key).toBe(successor.vendorKey);
        expect(candidates[0]?.model.modelKey).toBe(successor.modelKey);
        const usableList = usableState.models
          .filter((m) => m.kind === "text" && usableAvailability.of(m).usable)
          .map((m) => ({ vendorKey: m.vendorKey, modelKey: m.modelKey }));
        expect(reconcileAssistantModelPref({ vendorKey: row.vendorKey, modelKey: row.modelKey }, usableList, []))
          .toEqual({ kind: "rewrite", model: { vendorKey: successor.vendorKey, modelKey: successor.modelKey } });

        // 2. 后继被停用 → 主进程报 model_disabled（不得误报 vendor_disabled），助手偏好清掉不留死名
        const disabledState = freshWithAuth(successor.vendorKey, true);
        disabledState.models.find((m) => m.vendorKey === successor.vendorKey && m.modelKey === successor.modelKey)!.enabled = false;
        const disabledAvailability = createCatalogAvailability(disabledState, () => "ok");
        let disabledErr: unknown;
        try {
          selectTextModelCandidates(disabledState, { vendorKey: row.vendorKey, modelKey: row.modelKey }, false, disabledAvailability);
        } catch (err) {
          disabledErr = err;
        }
        expect(disabledErr).toBeInstanceOf(TextModelUnavailableError);
        expect(disabledErr).toMatchObject({ reason: "model_disabled", vendorKey: row.vendorKey, modelKey: row.modelKey });
        const disabledUsableList = disabledState.models
          .filter((m) => m.kind === "text" && disabledAvailability.of(m).usable)
          .map((m) => ({ vendorKey: m.vendorKey, modelKey: m.modelKey }));
        expect(reconcileAssistantModelPref({ vendorKey: row.vendorKey, modelKey: row.modelKey }, disabledUsableList, []))
          .toEqual({ kind: "clear" });

        // 3. 后继所在供应商缺钥匙 → 主进程报 credential_missing，助手偏好清掉
        const noKeyState = freshWithAuth(successor.vendorKey, false);
        const noKeyAvailability = createCatalogAvailability(noKeyState, () => "ok");
        let noKeyErr: unknown;
        try {
          selectTextModelCandidates(noKeyState, { vendorKey: row.vendorKey, modelKey: row.modelKey }, false, noKeyAvailability);
        } catch (err) {
          noKeyErr = err;
        }
        expect(noKeyErr).toBeInstanceOf(TextModelUnavailableError);
        expect(noKeyErr).toMatchObject({ reason: "credential_missing", vendorKey: row.vendorKey, modelKey: row.modelKey });
        expect(reconcileAssistantModelPref({ vendorKey: row.vendorKey, modelKey: row.modelKey }, [], []))
          .toEqual({ kind: "clear" });
      },
    );

    it.each(RETIRED_TEXT_MODELS.filter((r) => r.successor === null).map((r) => [`${r.vendorKey}:${r.modelKey}`, r] as const))(
      "%s（无后继）：不在目录里时主进程报 model_missing（非 vendor_disabled），助手偏好清掉",
      (_id, row) => {
        const state = freshWithAuth(row.vendorKey, true);
        const availability = createCatalogAvailability(state, () => "ok");
        let missingErr: unknown;
        try {
          selectTextModelCandidates(state, { vendorKey: row.vendorKey, modelKey: row.modelKey }, false, availability);
        } catch (err) {
          missingErr = err;
        }
        expect(missingErr).toBeInstanceOf(TextModelUnavailableError);
        expect(missingErr).toMatchObject({ reason: "model_missing", vendorKey: row.vendorKey, modelKey: row.modelKey });
        const usableList = state.models
          .filter((m) => m.kind === "text" && availability.of(m).usable)
          .map((m) => ({ vendorKey: m.vendorKey, modelKey: m.modelKey }));
        expect(reconcileAssistantModelPref({ vendorKey: row.vendorKey, modelKey: row.modelKey }, usableList, []))
          .toEqual({ kind: "clear" });
      },
    );
  });
});
