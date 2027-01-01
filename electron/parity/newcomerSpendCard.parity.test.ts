/**
 * 新装的人的确认卡：两格上写的、主按钮上写的、点「生成」封住发出去的、「直接生成」以后按的、关掉重开记住的——同一档、同一个数。
 *
 * 全走真的：空 profile 由 `ensureBuiltinModelSeeds` 自己认出是新装的、自己写下那一档；节点上的「自动」由真解析落；
 * 卡是真钩子、真画布；价由主进程唯一出价人 `quoteFinalRequest` 按真目录、真价目快照算；封住的那一份由 `approveCanvasRequests` 造。
 * 假的只有宿主收「生成」「取消」那一下（它不改档、不算价）。
 */
import React from "react";
import { notifications, notificationsStore } from "@mantine/notifications";
import { useAgentPanelAutoMode } from "../../src/workbench/ai/v4/useAgentPanelAutoMode";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
  const mainFrame = { routingId: 1, url: "file:///app/index.html" };
  const sender = { id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false, once: () => undefined };
  const window = { id: 1, webContents: sender, isDestroyed: () => false };
  const call = async (channel: string, payload?: unknown): Promise<unknown> => structuredClone(await handlers.get(channel)!({ sender, senderFrame: mainFrame }, structuredClone(payload)));
  return { handlers, window, call };
});
vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => ipc.handlers.set(channel, handler), on: () => undefined },
  ipcRenderer: { invoke: ipc.call },
  BrowserWindow: { fromWebContents: () => ipc.window },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));
const host = vi.hoisted(() => ({ handOverSpend: vi.fn(), discardSpend: vi.fn() }));
vi.mock("../../src/workbench/production/productionRunApi", () => ({ productionRunApi: host }));
const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/project/workbenchProjectSession", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/project/workbenchProjectSession")>()),
  persistActiveWorkbenchProjectNow: async () => null,
}));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) => catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));

import { buildWorld, seedOldUserData, type World } from "../../tests/world";
import type { GenerationModelDefaults } from "../shared/contracts/generationModelDefaultsContract";
import type { VendorPricePreview, VendorPriceRequest } from "../shared/contracts/vendorPricePreview";
import { readLaneAgentModelSnapshot } from "../agentLane/laneDesktopAvailableModels";
import { readGenerationDefaultModelResolver } from "../capabilityCore/generationDefaultModelResolver";
import type { PlanCandidate } from "../capabilityCore/executionContract";
import { createGenerationProviderBootstrap } from "../capabilityCore/generationProviderBootstrap";
import { normalizeAuthoredCandidate } from "../capabilityCore/mcpGenerationVideoResolve";
import { createCatalogModuleRegistry } from "../capabilityCore/moduleCatalogBootstrap";
import { semanticCandidateFromParams } from "../capabilityCore/semanticGenerationCandidate";
import { deriveUsableVideoModelCandidates } from "../capabilityCore/usableVideoModelCandidates";
import { buildMaterializeShotsPayload } from "../productionRun/multiShotCanvasLanding";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { generationCandidateSchema } from "../shared/agentCapabilities/generationPlanSchemas";
import { projectShotWrite } from "../shared/agentCapabilities/verbs/draftShotsProjection";
import { registerOnboardingIpc } from "../ai/onboarding/onboardingIpc";
import { runtimeBridge } from "../preload/runtimeBridge";
import { registerTaskIpcHandlers } from "../tasks/taskIpcHandlers";
import { setMainWindow } from "../appWindowRegistry";
import { getModelCatalogSnapshot, listModelCatalogModels, listModelCatalogVendors, readCatalog, registerCatalogBroadcaster } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { registerGenerationModelDefaultsIpc } from "../settings/generationModelDefaultsIpc";
import { readGenerationModelDefaults } from "../settings/generationModelDefaultsSettings";
import { registerVendorPreferenceIpc } from "../settings/vendorPreferenceIpc";
import i18n from "../../src/i18n";
import { applyPushedCatalogSnapshot, notifyModelOptionsRefresh, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { createReactTestRenderer } from "../../src/workbench/ai/v4/testReactRenderer";
import { useAgentPanelSpendCard, type AgentPanelSpendCard } from "../../src/workbench/ai/v4/useAgentPanelSpendCard";
import type { PendingSpendConfirm, PendingSpendRead } from "../../src/desktop/productionRunBridgeTypes";
import { getStarterVideoResolution, loadGenerationModelDefaults, resetGenerationModelDefaultsForTest, saveGenerationModelDefaults } from "../../src/workbench/generationCanvas/model/generationModelDefaults";
import { applyPickedNodeModel } from "../../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch";
import { computeNodeAutoModel } from "../../src/workbench/generationCanvas/nodes/nodeAutoModelPicker";
import { materializeShots } from "../../src/workbench/capability/multiShotCanvasLanding";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import { createProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { approveCanvasRequests } from "../../src/workbench/generationCanvas/runner/approvedCanvasRequest";
import { resetSendCostUnitForTest } from "../../src/workbench/generationCanvas/spend/sendCostUnitStore";
import { useStarterClipPrice } from "../../src/workbench/generationCanvas/spend/useStarterClipPrice";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { formatCreditValue, printableQuote } from "../../src/workbench/generationCanvas/spend/sendCostFormat";

const NOW = "2026-12-27T00:00:00.000Z";
const KEYS = { apimart: makeApiKeyRecordFromPlain("test-key", "apimart", true, NOW, NOW) };
const PROJECT = "project-1";
const canvas = () => useGenerationCanvasStore.getState();

let world: World;
let leaveWorld = (): void => undefined;
let card!: AgentPanelSpendCard;
const grant = vi.fn();
let choose!: ReturnType<typeof useAgentPanelAutoMode>;
const closing: Array<() => void> = [];

function Probe({ read }: { read: PendingSpendRead }): null {
  card = useAgentPanelSpendCard(read);
  choose = useAgentPanelAutoMode("request", grant, card.settleTier);
  return null;
}

/** 问价、读写默认都过主进程真的那几条口。 */
const quote = (input: VendorPriceRequest) => ipc.call("nomi:onboarding:vendor-price-preview", input) as Promise<VendorPricePreview | null>;
const saveDefaults = (next: GenerationModelDefaults) => ipc.call("nomi:settings:generation-model-defaults-set", next) as Promise<GenerationModelDefaults>;

function connectDesktop(set = saveDefaults): void {
  vi.stubGlobal("window", {
    nomiDesktop: {
      modelCatalog: { snapshot: async () => getModelCatalogSnapshot(), listAgentModels: async (revision?: number) => readLaneAgentModelSnapshot(revision) },
      onboarding: { vendorPricePreview: quote },
      tasks: runtimeBridge.tasks,
      settings: { generationModelDefaults: {
        get: () => ipc.call("nomi:settings:generation-model-defaults-get"),
        set,
      } },
    },
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true,
  });
}

async function enter(next: World): Promise<void> {
  world = next;
  leaveWorld = world.activate();
  // 主进程第一次读目录（老数据在这一步升级）。
  await quote({ vendorKey: "apimart", request: { kind: "text_to_video", prompt: "", extras: {} } } as VendorPriceRequest);
  catalogRows.models = [...listModelCatalogModels()];
  catalogRows.vendors = listModelCatalogVendors();
  notifyModelOptionsRefresh();
  connectDesktop();
  await reopen();
}

/** 关掉 Nomi 再打开：内存里的都没了，重新从盘上读。 */
async function reopen(): Promise<void> {
  while (closing.length) closing.pop()!();
  resetGenerationModelDefaultsForTest();
  await loadGenerationModelDefaults();
}

/** 画布上几条视频，型号都由「自动」定（`picked` = 他在那一条上自己挑的）。 */
async function landVideos(clips: ReadonlyArray<{ seconds: number; picked?: string }>): Promise<void> {
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] }, PROJECT);
  useGenerationCanvasStore.setState({ projectId: PROJECT, isReady: true });
  const modelOptions = await preloadModelOptions("video", "any-published");
  for (const [index, clip] of clips.entries()) {
    const node = canvas().addNode({ kind: "video", title: `镜头 ${index + 1}`, prompt: `雨夜的街口 ${index + 1}`, meta: { duration: clip.seconds, size: "9:16" } });
    const auto = computeNodeAutoModel("text_to_video", modelOptions, node.meta ?? {})!;
    applyPickedNodeModel({
      node, nodes: canvas().nodes, edges: canvas().edges, modelOptions,
      ...(clip.picked
        ? { value: clip.picked, vendor: "apimart", modelAuto: false }
        : { value: auto.option.value, vendor: auto.vendorKey, modelAuto: true, starter: auto.starter }),
    }, canvas().updateNode);
    // 换模型会把参数收进新模型的范围，时长照他要的写回。
    canvas().updateNode(node.id, { meta: { ...canvas().nodes.find((entry) => entry.id === node.id)!.meta, duration: clip.seconds } });
  }
}

/** 助手起草几条，没点型号：真起草 → 真归一 → 真落地报文 → 真落到画布。 */
async function draftVideos(seconds: readonly number[]): Promise<void> {
  const session = createProjectSessionTestHarness();
  closing.push(() => session.dispose());
  await session.open(PROJECT);
  resetClientIdRegistry();
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] }, PROJECT);
  useGenerationCanvasStore.setState({ projectId: PROJECT, isReady: true });
  const catalog = readCatalog();
  const registry = createCatalogModuleRegistry(catalog, { readinessByProvider: createGenerationProviderBootstrap(catalog, { catalogReader: readCatalog }).readinessByProvider });
  const usable = deriveUsableVideoModelCandidates();
  const { params } = projectShotWrite("add_shots", {
    media: "video", aspectRatio: "9:16", shots: seconds.map((durationSec, index) => ({ title: `镜头 ${index + 1}`, prompt: `雨夜的街口 ${index + 1}，小周说：「您好。」`, durationSec })),
  }, [], {});
  if (params.operation !== "create") throw new Error("add_shots 应该新建一份方案");
  const shots = params.shots!.map((shot, index) => {
    const semantic = semanticCandidateFromParams({
      operationId: `op-draft-${index}`, params: shot, registry, defaultModelForTaskKind: readGenerationDefaultModelResolver(),
      candidateFrom: (value) => generationCandidateSchema.parse(value) as PlanCandidate,
    });
    return { shotId: `s${index + 1}`, candidate: normalizeAuthoredCandidate(semantic, registry, usable).candidate, updatedAt: NOW };
  });
  const run = { runId: "op-1", projectId: PROJECT, origin: { host: "nomi" }, jobs: [], artifacts: [], generationPlan: { operationId: "op-1", state: "draft", candidate: shots[0]!.candidate, shots, updatedAt: NOW } } as unknown as ProductionRun;
  await materializeShots(buildMaterializeShotsPayload(run, { projectRoot: null }) as Parameters<typeof materializeShots>[0]);
}

async function settle(): Promise<void> {
  await new Promise((resolve) => { setTimeout(resolve, 5); });
}

async function openCard(): Promise<{ update: () => Promise<void> }> {
  const pending = {
    projectId: PROJECT, runId: "op-1", operationId: "op-1", planVersion: 1, quoteId: "q-1", presentationId: "op-1:1", presentationEpoch: 1,
    handOverRevision: 0, currency: "CNY",
    shots: canvas().nodes.map((node, index) => ({
      shotId: `s${index + 1}`, nodeId: node.id, index: index + 1, kind: "video", offer: "undecided",
      draftedModel: { providerId: "apimart", modelId: String(node.meta?.modelKey) },
    })),
  } as unknown as PendingSpendConfirm;
  const read: PendingSpendRead = { surface: "ready", rows: [pending] };
  const renderer = createReactTestRenderer();
  renderer.render(React.createElement(Probe, { read }));
  closing.push(() => renderer.close());
  const update = async (): Promise<void> => {
    for (let round = 0; round < 3; round += 1) { renderer.flushPassiveEffects(); await settle(); }
    renderer.flushPassiveEffects();
  };
  await update();
  return { update };
}

const cells = (): Record<string, string | null> => Object.fromEntries(card.body!.tier!.cells.map((cell) => [cell.value, cell.price]));

const said = (usd: number): string => `约 ${formatCreditValue(usd * 10, "zh-CN")} 积分`;

/** 点头那一刻封住的每一份请求，由出价人再报一次价。 */
async function sealed(): Promise<{ resolutions: unknown[]; price: string }> {
  const { shots, unsendable } = await approveCanvasRequests({
    plan: { waves: [canvas().nodes.map((node) => node.id)], edgesUsed: [] },
    graph: { nodes: canvas().nodes, edges: canvas().edges },
    projectTarget: { projectId: PROJECT } as never,
  });
  expect([...unsendable.values()]).toEqual([]);
  const quotes = await Promise.all(shots.map((shot) => quote({ vendorKey: shot.vendor, request: shot.approved.requests[0] } as VendorPriceRequest)));
  const usd = quotes.reduce((sum, price) => sum + (price && "usd" in price && price.usd ? price.usd : Number.NaN), 0);
  return { resolutions: shots.map((shot) => shot.approved.requests[0].extras?.resolution), price: said(usd) };
}

beforeAll(() => {
  setMainWindow(ipc.window as unknown as Electron.BrowserWindow);
  registerOnboardingIpc();
  // 点「生成」走真实逐镜封价和撤回。宿主只接收交接，测试不应启动生成。
  const unexpectedSubmit = async () => { throw new Error("Unexpected generation in spend card test"); };
  registerTaskIpcHandlers(unexpectedSubmit, unexpectedSubmit);
  registerGenerationModelDefaultsIpc();
  registerVendorPreferenceIpc();
  registerCatalogBroadcaster((_channel, snapshot) => { if (snapshot) applyPushedCatalogSnapshot(snapshot); });
});
beforeEach(async () => {
  await i18n.changeLanguage("zh-CN");
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  notifications.clean();
  grant.mockReset();
  host.handOverSpend.mockReset().mockResolvedValue({ ok: true, code: "handed_over" });
  host.discardSpend.mockReset().mockResolvedValue({ ok: true, code: "discarded" });
  resetSendCostUnitForTest();
});
afterEach(() => {
  while (closing.length) closing.pop()!();
  leaveWorld();
  world.cleanup();
  vi.unstubAllGlobals();
});
afterAll(() => { resetGenerationModelDefaultsForTest(); });

const fresh = (): World => buildWorld({ projects: [], encryptedApiKeys: KEYS });

describe("新装的人：卡上写的 = 封住要发的 = 记住的", () => {
  it("三条 5 秒：两格约 2.72 / 5.86 积分（没挑过单位就按积分写），换一格当场变，点「生成」封住的就是那一档、那个数，关掉重开还停在那一格", async () => {
    await enter(fresh());
    expect(readGenerationModelDefaults(), "空 profile 第一次起：盘上只多这一档，没替他选型号").toEqual({ schemaVersion: 2, byKind: {}, starterVideoResolution: "480p" });
    await landVideos([{ seconds: 5 }, { seconds: 5 }, { seconds: 5 }]);
    const { update } = await openCard();
    expect(card.body!.tier!.selected).toBe("480p");
    expect(cells()).toEqual({ "480p": "约 2.72 积分", "720p": "约 5.86 积分" });
    expect(card.slot!.confirmLabel).toBe("生成 3 条 · 约 2.72 积分");
    expect(await sealed()).toEqual({ resolutions: ["480p", "480p", "480p"], price: "约 2.72 积分" });

    card.body!.onTier("720p");
    await update();
    expect(card.body!.tier!.selected).toBe("720p");
    expect(cells(), "两格的价不因为换了一格就变").toEqual({ "480p": "约 2.72 积分", "720p": "约 5.86 积分" });
    expect(card.slot!.confirmLabel).toBe("生成 3 条 · 约 5.86 积分");
    expect(card.slot!.actionsDisabled, "两档的价早就问回来了，换完马上能按").toBeUndefined();
    expect(await sealed()).toEqual({ resolutions: ["720p", "720p", "720p"], price: "约 5.86 积分" });

    const requote = vi.spyOn(runtimeBridge.tasks, "canvasQuote");
    closing.push(() => requote.mockRestore());
    card.primary();
    await update();
    expect(requote).toHaveBeenCalledTimes(1);
    expect(requote.mock.calls[0]![0]).toMatchObject({
      projectId: PROJECT,
      rows: canvas().nodes.map(({ id }) => ({ nodeId: id, request: { request: { extras: { resolution: "720p" } } } })),
    });
    // 首装的公开价目快照可以展示，不是用户自填的目录价，不能当成账本价签。
    expect(await requote.mock.results[0]!.value).toMatchObject(canvas().nodes.map(() => ({ price: { origin: "snapshot" } })));
    expect(host.handOverSpend.mock.calls[0]![0]).toMatchObject({ shotIds: ["s1", "s2", "s3"] });
    expect(host.handOverSpend.mock.calls[0]![0]).not.toHaveProperty("priceQuoteIds");
    await reopen();
    expect(getStarterVideoResolution()).toBe("720p");
    await landVideos([{ seconds: 5 }]);
    expect(canvas().nodes[0]!.meta).toMatchObject({ modelAuto: true, resolution: "720p" });
    await openCard();
    expect(card.body!.tier!.selected).toBe("720p");
  });

  it("助手起草、没点型号：卡上的名字、两格的价和画布上「自动」挑出来的一样，封住的就是那一份", async () => {
    await enter(fresh());
    await draftVideos([5, 5, 5]);
    const { update } = await openCard();
    expect(card.body!.summary, "目录里 Mini 和标准档是同一行，名字要连那一档一起说").toBe("Seedance 2.0 Mini · 9:16 · 每条 5 秒");
    expect(cells()).toEqual({ "480p": "约 2.72 积分", "720p": "约 5.86 积分" });
    expect(await sealed()).toEqual({ resolutions: ["480p", "480p", "480p"], price: "约 2.72 积分" });
    card.body!.onTier("720p");
    await update();
    expect(await sealed()).toEqual({ resolutions: ["720p", "720p", "720p"], price: "约 5.86 积分" });
  });

  it("有一条 20 秒：它用 2.5，两格一起管，写的是整批的数", async () => {
    await enter(fresh());
    await landVideos([{ seconds: 5 }, { seconds: 5 }, { seconds: 20 }]);
    expect(canvas().nodes.map((node) => node.meta!.modelKey)).toEqual(["doubao-seedance-2.0", "doubao-seedance-2.0", "doubao-seedance-2.5"]);
    const { update } = await openCard();
    expect(cells()).toEqual({ "480p": "约 21.03 积分", "720p": "约 47.1 积分" });
    expect((await sealed()).price).toBe("约 21.03 积分");
    card.body!.onTier("720p");
    await update();
    expect(await sealed()).toEqual({ resolutions: ["720p", "720p", "720p"], price: "约 47.1 积分" });
  });

  it("有一条是他自己挑的型号：换格不动它，两格写的仍是整批的数", async () => {
    await enter(fresh());
    await landVideos([{ seconds: 5 }, { seconds: 5, picked: "doubao-seedance-2.5" }]);
    const { update } = await openCard();
    const [mine] = canvas().nodes.filter((node) => node.meta!.modelAuto !== true);
    const before = structuredClone(mine!.meta);
    const { "720p": sharp } = cells();
    card.body!.onTier("720p");
    await update();
    expect(canvas().nodes.find((node) => node.id === mine!.id)!.meta).toEqual(before);
    expect((await sealed()).price).toBe(sharp);
  });

  it("都是他自己挑的型号：没有两格", async () => {
    await enter(fresh());
    await landVideos([{ seconds: 5, picked: "doubao-seedance-2.5" }]);
    await openCard();
    expect(card.body!.tier).toBeUndefined();
  });

  it("在设置里定过默认视频模型：没有两格；改回自动，两格回来、还停在记住的那一格", async () => {
    await enter(fresh());
    await saveDefaults({ ...readGenerationModelDefaults(), starterVideoResolution: "720p", byKind: { video: { vendorKey: "apimart", modelKey: "doubao-seedance-2.5" } } });
    await reopen();
    await landVideos([{ seconds: 5 }]);
    await openCard();
    expect(card.body!.tier).toBeUndefined();
    await saveDefaults({ ...readGenerationModelDefaults(), byKind: {} });
    await reopen();
    await openCard();
    expect(card.body!.tier!.selected).toBe("720p");
  });
});

describe("别的入口说的、挑的是同一个", () => {
  it("菜单里「一条 5 秒多少钱」= 只有一条 5 秒时卡上那一格的数", async () => {
    await enter(fresh());
    await landVideos([{ seconds: 5 }]);
    await openCard();
    for (const resolution of ["480p", "720p"] as const) {
      let clip: ReturnType<typeof useStarterClipPrice> | undefined;
      const renderer = createReactTestRenderer();
      const Menu = (): null => { clip = useStarterClipPrice(resolution); return null; };
      renderer.render(React.createElement(Menu));
      await vi.waitFor(() => { renderer.flushPassiveEffects(); expect(clip?.quote).toBeTruthy(); });
      const quoted = printableQuote(clip?.quote);
      if (quoted?.unit !== "usd") throw new Error(`${resolution}：菜单那句没问到价`);
      expect(said(quoted.usd)).toBe(cells()[resolution]);
      renderer.close();
    }
  });

  it.each([[["apimart", "kie"]], [["kie", "apimart"]]])("几家都接了，先走哪家按 %j：助手起草挑的 = 画布上「自动」挑的", async (order) => {
    await enter(buildWorld({ projects: [], encryptedApiKeys: { ...KEYS, kie: makeApiKeyRecordFromPlain("test-key", "kie", true, NOW, NOW) } }));
    await ipc.call("nomi:settings:vendor-preference-set", { orderedVendorKeys: order });
    const drafted = readGenerationDefaultModelResolver()("text_to_video")!.starter!;
    const options = await preloadModelOptions("video", "any-published");
    for (const [seconds, picked] of [[5, drafted.short], [20, drafted.long]] as const) {
      const shown = computeNodeAutoModel("text_to_video", options, { duration: seconds })!;
      expect({ providerId: shown.vendorKey, modelId: shown.modelKey, variantId: shown.starter!.variantId }).toEqual({ providerId: picked!.providerId, modelId: picked!.modelId, variantId: picked!.variantId });
      expect(picked!.providerId).toBe(order[0]);
    }
  });

  it("在设置里只改默认图片模型：便宜那一档还在，两格照旧", async () => {
    await enter(fresh());
    await saveGenerationModelDefaults({ image: { vendorKey: "apimart", modelKey: "gpt-image-2.6-sunburst" } });
    await reopen();
    expect(readGenerationModelDefaults()).toEqual({ schemaVersion: 2, byKind: { image: { vendorKey: "apimart", modelKey: "gpt-image-2.6-sunburst" } }, starterVideoResolution: "480p" });
    await landVideos([{ seconds: 5 }]);
    await openCard();
    expect(card.body!.tier!.selected).toBe("480p");
  });
});

describe("什么时候记住：点「生成」、切到「直接生成」；换了又取消不记", () => {
  const press = {
    "720p": () => card.body!.onTier("720p"),
    "480p": () => card.body!.onTier("480p"),
    生成: () => card.primary(),
    取消: () => card.discard(),
    切直接生成: () => card.settleTier(),
  } as const;
  it.each<[Array<keyof typeof press>, string]>([
    [["切直接生成"], "480p"],
    [["720p", "生成"], "720p"],
    [["720p", "取消"], "480p"],
    [["720p", "480p", "生成"], "480p"],
    [["720p", "切直接生成", "取消"], "720p"],
    [["切直接生成", "取消"], "480p"],
    [["切直接生成", "720p", "取消"], "480p"],
    [["切直接生成", "720p", "生成"], "720p"],
  ])("%j → 以后按 %s", async (steps, remembered) => {
    await enter(fresh());
    await landVideos([{ seconds: 5 }]);
    const { update } = await openCard();
    for (const step of steps) { press[step](); await update(); }
    expect(readGenerationModelDefaults().starterVideoResolution).toBe(remembered);
  });

  async function cheaperCard() {
    await enter(fresh());
    await saveDefaults({ ...readGenerationModelDefaults(), starterVideoResolution: "720p" });
    await reopen();
    await landVideos([{ seconds: 5 }]);
    const { update } = await openCard();
    press["480p"]();
    await update();
    expect(card.resolution).toBe("480p");
    return update;
  }

  it.each(["写失败", "回执仍是旧档"])("直接生成等写盘，%s 不授权，恢复真值后可重试", async problem => {
    const update = await cheaperCard();
    connectDesktop(async () => {
      if (problem === "写失败") throw new Error("disk full");
      return readGenerationModelDefaults();
    });
    choose("direct");
    await update();
    expect(grant).not.toHaveBeenCalled();
    expect(getStarterVideoResolution()).toBe("720p");
    expect(readGenerationModelDefaults().starterVideoResolution).toBe("720p");
    expect(notificationsStore.getState().notifications.map(item => item["data-notification-reason"])).toEqual([expect.stringContaining("未切换")]);
    connectDesktop();
    choose("direct");
    await update();
    expect(grant).toHaveBeenCalledExactlyOnceWith("direct", "480p");
    expect(readGenerationModelDefaults().starterVideoResolution).toBe("480p");
    expect(host.handOverSpend).not.toHaveBeenCalled();
  });

  it.each(["撤回", "切档", "卸载", "连点"])("写入未返回时%s，旧选择不能放权", async action => {
    const update = await cheaperCard();
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const write = vi.fn(async (next: GenerationModelDefaults) => { await waiting; return saveDefaults(next); });
    connectDesktop(write);
    choose("direct");
    await update();
    expect.soft(grant).not.toHaveBeenCalled();
    expect.soft(getStarterVideoResolution()).toBe("720p");
    if (action === "撤回") choose("request");
    if (action === "切档") press["720p"]();
    if (action === "卸载") closing.pop()!();
    if (action === "连点") choose("direct");
    const setting = saveGenerationModelDefaults({ image: { vendorKey: "apimart", modelKey: "gpt-image-2.6-sunburst" } });
    await settle();
    expect.soft(write).toHaveBeenCalledTimes(1);
    release();
    await setting;
    await settle();
    expect(grant.mock.calls.map(([tier]) => tier)).toEqual(action === "撤回" ? ["request"] : action === "连点" ? ["direct"] : []);
    expect(readGenerationModelDefaults()).toMatchObject({ starterVideoResolution: "480p", byKind: { image: { modelKey: "gpt-image-2.6-sunburst" } } });
  });

  it("生成已经交接时记档失败只提示一次，不重复交接", async () => {
    const update = await cheaperCard();
    connectDesktop(async () => { throw new Error("disk full"); });
    press.生成();
    await update();
    expect(host.handOverSpend).toHaveBeenCalledTimes(1);
    expect(getStarterVideoResolution()).toBe("720p");
    expect(notificationsStore.getState().notifications.map(item => item["data-notification-reason"])).toEqual([expect.stringContaining("默认清晰度未保存")]);
  });

  it("宿主没收下这一下（没交出去）：不记", async () => {
    await enter(fresh());
    host.handOverSpend.mockResolvedValue({ ok: false, code: "quote_changed" });
    await landVideos([{ seconds: 5 }]);
    const { update } = await openCard();
    press["720p"]();
    await update();
    press.生成();
    await update();
    expect(readGenerationModelDefaults().starterVideoResolution).toBe("480p");
  });
});

describe("老用户：一点感觉不到", () => {
  it.each(["v0.24.1-four-rows", "main-by-scene"])("升级前的真数据 %s：没有两格，点「生成」以后盘上那份一个字节都没变", async (id) => {
    await enter(seedOldUserData(id));
    const before = JSON.stringify(readGenerationModelDefaults());
    expect(getStarterVideoResolution()).toBeNull();
    canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] }, PROJECT);
    useGenerationCanvasStore.setState({ projectId: PROJECT, isReady: true });
    canvas().addNode({ kind: "video", prompt: "雨夜", meta: { modelKey: "doubao-seedance-2.0", modelVendor: "apimart", modelAuto: true, duration: 5, resolution: "480p", archetype: { id: "seedance-2-apimart", modeId: "t2v", variantId: "mini" } } });
    const { update } = await openCard();
    expect(card.body!.tier).toBeUndefined();
    card.settleTier();
    card.primary();
    await update();
    expect(host.handOverSpend).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(readGenerationModelDefaults())).toBe(before);
  });
});
