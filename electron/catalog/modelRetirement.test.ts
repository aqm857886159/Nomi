// 下架表（electron/shared/modelRetirement.ts）的门岗 + 老装机摘行回放。
// 源头规矩：下架行不得还在 curated 清单里（否则启动对账插回来、prune 摘掉，来回抖）；
// 「换成谁」必须指向现役同类 curated 行（不许指向空气，也不许指向另一张下架行）。
import { describe, expect, it } from "vitest";
import { RETIRED_MODELS, retiredModelFor } from "../shared/modelRetirement";
import { applyBuiltinSeeds, builtinCatalogModelKeys } from "./seedBuiltins";
import { pruneRetiredBuiltins } from "./builtinOwnedFields";
import type { CatalogState } from "./types";

const NOW = "2026-12-05T00:00:00.000Z";
const emptyCatalog = (): CatalogState => ({ version: 1, vendors: [], models: [], mappings: [] }) as unknown as CatalogState;
const fresh = applyBuiltinSeeds(emptyCatalog(), NOW).state;

describe("下架表门岗", () => {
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
    expect(retiredModelFor("kie", "suno-v5.5")).toBeUndefined();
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
    expect(first.state.models.find((m) => m.vendorKey === "kie" && m.modelKey === "suno-v5.5")).toBeTruthy();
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
});
