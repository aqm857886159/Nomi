// 类级回归：**同一个模型经两个入口拿到的说明书必须逐字段一致**，且两档分级都真的分级了。
//
// 这条测试是本刀的验收门第 3 条（2026-09-21 任务书）：
// 「同一模型经 `list_models`（应用内面）与 `nomi_read{target:"model"}`（外部面）
//  拿到的详情逐字段一致 —— 防以后再漂移」。
//
// 为什么这条必须存在：漂移正是这一族缺陷的形状。两个面各写各的投影时，
// 谁也不会红；直到用户在外部宿主里发现「Nomi 说这个模型没有 720p」才暴露。
import { describe, expect, it } from "vitest";

import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { agentModelEntriesFromCatalog } from "../catalog/agentModelEntriesFromCatalog";
import { EVERY_VARIANT, resolveModelArchetype, resolveArchetypeVariant, rescopeArchetypeVariant } from "../shared/modelArchetypes";
import { specializeArchetypeForVendor } from "../shared/modelArchetypes/entry";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { createLaneModelRead } from "../agentLane/laneModelRead.mjs";
import { readVerbs } from "../shared/agentCapabilities/verbs/readVerbs";
import { buildToolOutcome } from "./mcpToolResults";
import { modelSpecRow, type ModelSpecDetail } from "../shared/agentCapabilities/modelSpecProjection";
import { modelHandleOf } from "../shared/agentCapabilities/modelHandle";
import { catalogAvailabilityFor, requireModelSpecDetail } from "./modelSpecRead";

const state = applyBuiltinSeeds(
  { version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
  "2026-09-22T00:00:00.000Z",
).state;
const catalog = agentModelEntriesFromCatalog(state);
const entries = catalog.map((row) => row.entry);
const availabilityOf = (entry: typeof entries[number]) =>
  catalog.find((row) => row.entry.modelId === entry.modelId && row.entry.vendor === entry.vendor)?.availability;

/**
 * 应用内那一面：真的 lane 工具，而且**按生产接线注入可用性**
 * （`laneDesktopRuntime` 注入 `catalogAvailabilityFor`，lane 自己不 import 目录）。
 * 上一轮这里给两面各注入一个本地函数，测的是「函数对等」不是「生产对等」——
 * 于是生产接线漏传 availabilityOf 这件事测不出来（2026-09-22 第二轮验收）。
 */
const laneTool = createLaneModelRead(
  () => entries,
  // 生产里 state 缺省读真实目录；测试喂同一份种子状态，接线逐字相同。
  (entry) => catalogAvailabilityFor(entry.vendor, entry.modelId, state),
);
const laneCall = async (args: { kind?: string; model?: string }) =>
  (await laneTool.execute("call-1", args)).details as Record<string, unknown>;

/** 外部 MCP 那一面：与 `dispatcher` 的 `models.list` / `models.read` 用的是同一对函数。 */
const mcpThin = () => entries.map((entry) => modelSpecRow(entry, availabilityOf(entry)));
// 读详情只经名字主人认（`requireModelSpecDetail` → `resolveModelIdentity`），这里走的就是外部面的那一个函数。
const mcpDetail = (modelId: string, vendor?: string | null): ModelSpecDetail | null => {
  try { return requireModelSpecDetail(modelId, vendor ?? undefined, state); } catch { return null; }
};
const vendorsCarrying = (list: typeof entries, modelId: string) => list.filter((entry) => entry.modelId === modelId).map((entry) => entry.vendor);

const handleOf = (modelId: string, vendor: string | null | undefined) => modelHandleOf({ modelId, vendor: vendor ?? null });

/** **全量**：156 个模型逐个比，不抽样。抽 2 个挡不住「5/156 不一致」那种缺陷。 */
const allIdentities = entries.map((entry) => [entry.modelId, entry.vendor] as const);

/** 同一个 modelId 名下有 ≥2 家供应商的那些（身份唯一键是 (vendor, modelId)）。 */
function sharedModelIds(): Array<readonly [string, Set<string>]> {
  const byId = new Map<string, Set<string>>();
  for (const [modelId, vendor] of allIdentities) {
    if (!vendor) continue;
    byId.set(modelId, (byId.get(modelId) ?? new Set()).add(vendor));
  }
  return [...byId.entries()].filter(([, vendors]) => vendors.size > 1).map(([id, v]) => [id, v] as const);
}

describe("model spec parity across the two model faces", () => {
  it("the seeded catalog really carries the models this test is about", () => {
    expect(entries.length).toBeGreaterThan(150);
  });

  it("every one of the catalog's models reads field-for-field identical through both faces", async () => {
    const mismatches: string[] = [];
    for (const [modelId, vendor] of allIdentities) {
      const lane = (await laneCall({ model: handleOf(modelId, vendor) })).model as Record<string, unknown> | null;
      const mcp = mcpDetail(modelId, vendor);
      if (JSON.stringify(lane) !== JSON.stringify(mcp && { ...mcp, ...(mcp.variants && { variants: mcp.variants.map(({ modelKey: _key, ...variant }) => variant) }) })) mismatches.push(`${vendor}/${modelId}`);
      if (lane?.model !== handleOf(modelId, vendor) || mcp?.model !== lane?.model) mismatches.push(`${vendor}/${modelId} identity head`);
    }
    expect(mismatches, `${mismatches.length}/${allIdentities.length} models differ between the two faces`).toEqual([]);
    expect(allIdentities.length).toBeGreaterThan(150);
  });

  it("keeps same-name models from different providers apart (identity is (vendor, modelId))", async () => {
    // 2026-09-22 第二轮验收的新缺陷：不传 vendor 时应用内 Agent 永远拿第一家的说明书，
    // 实测 apimart/MiniMax-H3 拿回 kie 的（modeIds 4→3、params 与 hint 全不同）。
    const byId = new Map<string, string[]>();
    for (const [modelId, vendor] of allIdentities) {
      if (vendor) byId.set(modelId, [...(byId.get(modelId) ?? []), vendor]);
    }
    const shared = [...byId.entries()].filter(([, vendors]) => new Set(vendors).size > 1);
    expect(shared.length, "the seeded catalog no longer has a same-name cross-vendor model — premise gone").toBeGreaterThan(0);
    for (const [modelId, vendors] of shared) {
      const details = await Promise.all([...new Set(vendors)].map(async (vendor) =>
        JSON.stringify((await laneCall({ model: handleOf(modelId, vendor) })).model)));
      // 各家取各家：两份详情必须不同 vendor 字段，且不能全都等于第一家。
      expect(new Set(details).size, `${modelId}: every vendor returned the same detail`).toBeGreaterThan(1);
    }
  });

  it("refuses as ambiguous when vendor is omitted and two providers carry that modelId", async () => {
    // 与「vendor 不匹配时静默回退」同一类：调用方没点名哪一家，我们**悄悄挑了第一家**，
    // 于是它以为拿到的是它要的那家，然后照另一家的参数表下单（2026-09-22 主管自查）。
    const shared = sharedModelIds();
    expect(shared.length, "the seeded catalog no longer has a same-name cross-vendor model — premise gone").toBeGreaterThan(0);
    const [modelId, vendors] = shared[0]!;

    // 应用内面
    const rawLane = await laneTool.execute("test-call", { model: modelId });
    expect(rawLane.isError).toBe(true);
    const lane = JSON.parse(rawLane.content[0].text) as Record<string, unknown>;
    expect(lane.model).toBeNull();
    expect(String(lane.errorCode)).toBe("ambiguous_model_vendor");
    // 出路是那几个完整名字（照抄就能用），不是让它再去拼 vendor。
    expect(lane.candidates).toEqual(expect.arrayContaining([...vendors].map((vendor) => handleOf(modelId, vendor))));
    expect(String(lane.recoveryActions)).toContain(handleOf(modelId, [...vendors][0]));

    // MCP 面：同一条出路
    let mcpError: { code?: string; details?: Record<string, unknown> } | undefined;
    try { requireModelSpecDetail(modelId, undefined, state); } catch (error) { mcpError = error as typeof mcpError; }
    expect(mcpError?.code).toBe("ambiguous_model_vendor");
    expect(String(mcpError?.details?.vendorsForModelId)).toContain([...vendors][0]!);
  });

  it("still answers straight away when only one provider carries that modelId", async () => {
    const soloId = allIdentities.find(([modelId]) => vendorsCarrying(entries, modelId).length === 1)?.[0];
    expect(soloId, "every model is multi-vendor — premise gone").toBeTruthy();
    const solo = await laneCall({ model: soloId! });
    expect(solo.model).toBeTruthy();
    // 只写 id 而目录里只有一家：放行，并告诉它这次写的不是完整名字。
    expect(solo.resolvedFrom).toBe(soloId);
    expect(requireModelSpecDetail(soloId!, undefined, state)).toBeTruthy();
  });

  it("refuses instead of silently falling back when the named vendor does not carry the model", async () => {
    const [modelId] = allIdentities[0]!;
    const rawPayload = await laneTool.execute("test-call", { model: `${modelId}@no-such-vendor` });
    expect(rawPayload.isError).toBe(true);
    const payload = JSON.parse(rawPayload.content[0].text) as Record<string, unknown>;
    expect(payload.model).toBeNull();
    expect(payload.errorCode).toBe("unknown_model_identity");
    expect(Array.isArray(payload.candidates) && payload.candidates.length).toBeTruthy();
  });

  it("the detail really carries this model's declared parameters (not an empty shell)", async () => {
    // M3：把详情里每个 mode 的 params 清空，上一轮 65/65 全绿——而 params 正是这一刀的理由。
    // 判据用**真实档案**：详情里的参数键必须与档案声明逐项一致。
    let checked = 0;
    for (const entry of entries) {
      const base = entry.archetypeId ? getArchetypeById(entry.archetypeId) : null;
      if (!base) continue;
      // 参数是**按供应商特化**的（同一档案在不同家参数枚举不同），所以比之前先特化一次。
      const archetype = specializeArchetypeForVendor(base, entry.vendor);
      const detail = (await laneCall({ model: modelHandleOf(entry) })).model as
        { modes: Array<{ modeId: string; params: Array<{ key: string }> }> };
      for (const mode of archetype.modes) {
        const declared = mode.params.map((p) => p.key).sort();
        if (declared.length === 0) continue;
        const got = (detail.modes.find((m) => m.modeId === mode.id)?.params ?? []).map((p) => p.key).sort();
        expect(got, `${entry.vendor}/${entry.modelId} mode ${mode.id}`).toEqual(declared);
        checked += 1;
      }
    }
    expect(checked, "no model/mode pair carried declared parameters — the assertion would be vacuous").toBeGreaterThan(100);
  });

  it("the thin list carries the same facts through both faces; including the full model name", async () => {
    const lane = (await laneCall({})).models as Array<Record<string, unknown>>;
    const mcp = mcpThin();
    expect(lane).toEqual(mcp);
    expect(mcp.map(row => row.model)).toEqual(entries.map(modelHandleOf));
    for (const row of mcp) { expect(row).not.toHaveProperty("modelId"); expect(row).not.toHaveProperty("vendor"); }
    for (const row of lane.slice(0, 20)) expect(Object.keys(row).slice(0, 2)).toEqual(["model", "label"]);
  });

  it("the thin tier really is thin — no params, no slots, no mode prose", async () => {
    const rows = (await laneCall({})).models as Array<Record<string, unknown>>;
    for (const row of rows.slice(0, 20)) {
      expect(row).not.toHaveProperty("modes");
      expect(row).not.toHaveProperty("params");
      expect(JSON.stringify(row)).not.toContain("vendorTerm");
    }
  });

  it("the detail tier carries what the thin tier withheld", async () => {
    const [modelId, vendor] = allIdentities[0]!;
    const detail = (await laneCall({ model: handleOf(modelId, vendor) })).model as Record<string, unknown>;
    expect(Array.isArray(detail.modes)).toBe(true);
    expect((detail.modes as unknown[]).length).toBeGreaterThan(0);
  });

  it("carries availability on both faces (it used to exist only on the MCP face)", async () => {
    const lane = (await laneCall({})).models as Array<Record<string, unknown>>;
    expect(lane[0]).toHaveProperty("usable");
    expect(lane[0]).toHaveProperty("keyStatus");
    expect(lane[0]).toHaveProperty("statusReason");
    expect(mcpThin()[0]).toHaveProperty("statusReason");
  });

  it("makes variants discoverable, because admission already refuses unknown ones", async () => {
    // 「可被拒、不可发现」是 2026-09-22 验收点名的新不对称。
    const withVariants = entries.find((entry) => (entry.variants?.length ?? 0) > 0);
    expect(withVariants, "the seeded catalog has no model with variants — premise gone").toBeTruthy();
    const detail = (await laneCall({ model: modelHandleOf(withVariants!) })).model as Record<string, unknown>;
    expect((detail.variants as unknown[]).length).toBeGreaterThan(0);
    for (const variant of detail.variants as object[]) expect(variant).not.toHaveProperty("modelKey");
    const mcp = mcpDetail(withVariants!.modelId, withVariants!.vendor);
    expect(mcp?.variants).toEqual(expect.arrayContaining([expect.objectContaining({ modelKey: expect.any(String) })]));
    const thin = mcpThin().find((row) => row.model === modelHandleOf(withVariants!));
    expect(thin?.variantIds?.length).toBeGreaterThan(0);
  });

  it("reports Seedance Fast limits in the same detail the model uses to draft", async () => {
    const response = await laneCall({ model: "doubao-seedance-2.0@apimart" });
    const detail = response.model as ModelSpecDetail;
    expect(detail.defaultVariantId).toBe("fast");
    const baseResolution = detail.modes.find((mode) => mode.modeId === "t2v")?.params.find((param) => param.key === "resolution");
    expect(baseResolution?.options?.map((item) => item.value)).toEqual(["480p", "720p"]);
    for (const variantId of ["standard", "fast", "mini"]) {
      const variant = detail.variants?.find((item) => item.id === variantId);
      expect(variant).toBeDefined();
      const resolution = variant?.parameterOverridesByMode?.t2v?.resolution ?? baseResolution;
      const allowed = variantId === "standard" ? ["480p", "720p", "1080p", "4k"] : ["480p", "720p"];
      expect(resolution?.options?.map((item) => item.value)).toEqual(allowed);
    }
  });

  it("publishes Dreamina reference limits without replacing the default variant", async () => {
    const key = "dreamina-seedance-2.0";
    const response = await laneCall({ model: handleOf(key, "dreamina") });
    const detail = mcpDetail(key, "dreamina")!;
    const fast = { maxTotalReferences: 12, slots: [
      { kind: "image_ref", max: 9 }, { kind: "video_ref", max: 3 },
      { kind: "audio_ref", max: 3, requiresAnyOf: ["image_ref", "video_ref"] },
    ] };
    const newer = { maxTotalReferences: 50, slots: [
      { kind: "image_ref", max: 30 }, { kind: "video_ref", max: 10 }, { kind: "audio_ref", max: 10 },
    ] };
    for (const model of [response.model as ModelSpecDetail, detail]) {
      expect(model.defaultVariantId).toBe("fast");
      for (const [id, limits] of [["fast", fast], ["v2_5", newer]] as const) {
        const variant = model.variants?.find((v) => v.id === id);
        expect(variant).toHaveProperty("referenceLimitsByMode.multimodal", limits);
      }
    }
    expect(() => readVerbs().find((verb) => verb.name === "list_models")!.outputSchema!.parse(response)).not.toThrow();
    const { text } = buildToolOutcome("nomi_read", { target: "model" }, detail, "en");
    expect(text).toMatch(/v2_5[\s\S]*image_ref × 30[\s\S]*audio_ref × 10/);
  });

  it("every published variant’s detail reconstructs its admission controls", () => {
    let checked = 0;
    for (const row of state.models) {
      const detail = mcpDetail(row.modelKey, row.vendorKey);
      if (!detail) continue;
      const base = resolveModelArchetype({ modelKey: row.modelKey, modelAlias: row.modelAlias, vendorKey: row.vendorKey, meta: row.meta }, { variant: EVERY_VARIANT });
      if (!base?.variants?.length) {
        expect(detail.variants).toBeUndefined();
        continue;
      }
      expect(detail.defaultVariantId).toBe(resolveArchetypeVariant(base, { modelId: row.modelKey })?.id);
      for (const variant of detail.variants ?? []) {
        const active = rescopeArchetypeVariant(base, { variantId: variant.id, modelId: undefined });
        for (const mode of detail.modes) {
          const activeMode = active.modes.find((item) => item.id === mode.modeId);
          if (variant.modeIds && !variant.modeIds.includes(mode.modeId)) {
            expect(activeMode, `${row.vendorKey}/${row.modelKey}/${variant.id}/${mode.modeId}`).toBeUndefined();
            continue;
          }
          expect(activeMode, `${row.vendorKey}/${row.modelKey}/${variant.id}/${mode.modeId}`).toBeDefined();
          const declared = Object.fromEntries(mode.params.map((param) => [param.key, param]));
          for (const [key, value] of Object.entries(variant.parameterOverridesByMode?.[mode.modeId] ?? {})) {
            if (value === null) delete declared[key];
            else declared[key] = value;
          }
          const actual = activeMode!.params;
          expect(declared, `${row.vendorKey}/${row.modelKey}/${variant.id}/${mode.modeId}`).toEqual(Object.fromEntries(actual.map((param) => [param.key, param])));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("refuses an unknown modelId with a way forward, on the lane face too", async () => {
    const payload = await laneCall({ model: "no-such-model-anywhere" });
    expect(payload.model).toBeNull();
    expect(String(payload.recoveryActions)).toContain("list_models");
  });
});
