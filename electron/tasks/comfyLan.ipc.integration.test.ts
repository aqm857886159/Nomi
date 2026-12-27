// 目录与任务都用工作站的局域网地址。只在测试世界的 fetch 边界改投回环，
// 保留媒体认证的同源语义。按 POST /prompt 数创建，查单和取图单独验收。
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../src/i18n";

type Handler = (event: unknown, payload: unknown) => unknown;

const ipc = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  const handlers = new Map<string, Handler>();
  const listeners = new EventEmitter();
  const invoked: string[] = [];
  const cards: string[] = [];
  const mainFrame = { routingId: 1, url: "file:///app/index.html" };
  const sender = Object.assign(new EventEmitter(), {
    id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false,
    send: (channel: string, message: { id: number; op: string }) => {
      if (channel !== "nomi:capability:apply") return;
      cards.push(message.op);
      listeners.emit("nomi:capability:apply-reply", event, { id: message.id, ok: true, result: { confirmed: false } });
    },
  });
  const event = { sender, senderFrame: mainFrame };
  const window = { id: 1, webContents: sender, isDestroyed: () => false };
  return { handlers, listeners, invoked, cards, event, window, renderer: {}, root: "" };
});

vi.mock("electron", () => ({
  app: { getPath: () => ipc.root, getAppPath: () => process.cwd(), on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  BrowserWindow: { fromWebContents: () => ipc.window },
  webContents: { getAllWebContents: () => [] },
  contextBridge: { exposeInMainWorld: (key: string, value: unknown) => Object.assign(ipc.renderer, { [key]: value }) },
  ipcMain: { handle: (key: string, fn: Handler) => ipc.handlers.set(key, fn), on: ipc.listeners.on.bind(ipc.listeners) },
  ipcRenderer: {
    on: () => undefined, send: () => undefined,
    invoke: async (channel: string, payload: unknown) => {
      ipc.invoked.push(channel);
      const handler = ipc.handlers.get(channel);
      if (!handler) throw new Error(`Missing IPC handler: ${channel}`);
      return structuredClone(await handler(ipc.event, structuredClone(payload)));
    },
  },
}));

import "../preload";
import * as runtime from "../runtime";
import { setMainWindow } from "../appWindowRegistry";
import { CAPABILITY_APPLY_READY_CHANNEL, setRendererTarget } from "../capabilityCore/rendererBridge";
import { registerTaskIpcHandlers } from "./taskIpcHandlers";
import { registerOnboardingIpc } from "../ai/onboarding/onboardingIpc";
import { buildWorld } from "../../tests/world";
import { readCatalog } from "../catalog/catalogStore";
import { COMFYUI_CURATED_MAPPINGS, COMFYUI_CURATED_MODELS } from "../catalog/comfyuiLocal";
import { importComfyWorkflowToCatalog } from "../catalog/comfyuiWorkflowImportStore";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import { runTestGeneration } from "../../src/ui/onboarding/workflowPage/runTestGeneration";
import { runWorkbenchTaskByVendor } from "../../src/workbench/api/taskApi";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { priceRequest, readPricePreviewOnce } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { printableQuote, priceTotalsText } from "../../src/workbench/generationCanvas/spend/sendCostFormat";
import sd15 from "../../docs/research/2026-09-11-comfyui-matrix-evidence/workflows/row1b-sd15-txt2img-ckpt-corrected-api.json";

const vendorKey = "comfyui-local-studio";
const lan = "http://192.168.1.42:8188";
const modelKey = COMFYUI_CURATED_MODELS[0].modelKey;
const png = fs.readFileSync(path.join(__dirname, "../providerAdapter/__fixtures__/certification-media/valid.png"));
const requests: string[] = [];
const prompts: unknown[] = [];
const server = http.createServer((request, response) => {
  const { pathname } = new URL(request.url!, lan);
  requests.push(`${request.method} ${pathname}`);
  if (request.method === "POST" && pathname === "/prompt") {
    let body = "";
    request.setEncoding("utf8").on("data", chunk => { body += chunk; }).on("end", () => {
      prompts.push(JSON.parse(body).prompt);
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ prompt_id: "lan-job" }));
    });
  } else if (pathname === "/history/lan-job") {
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      "lan-job": { status: { status_str: "success", completed: true }, outputs: { "9": { images: [{ filename: "lan.png", type: "output" }] } } },
    }));
  } else if (pathname === "/view") {
    response.writeHead(200, { "Content-Type": "image/png" }).end(png);
  } else response.writeHead(404).end();
});

beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  setMainWindow(ipc.window as unknown as Electron.BrowserWindow);
  setRendererTarget(ipc.event.sender as unknown as Electron.WebContents);
  ipc.listeners.emit(CAPABILITY_APPLY_READY_CHANNEL, ipc.event, { ready: true });
  registerTaskIpcHandlers(async () => runtime, async () => { throw new Error("Unexpected canvas submission"); });
  registerOnboardingIpc();
});

beforeEach(() => {
  vi.stubGlobal("window", ipc.renderer);
  const nativeFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== lan) throw new Error(`Unexpected upstream: ${url.origin}`);
    url.host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    return nativeFetch(url, { ...init, redirect: "error" });
  });
  ipc.invoked.length = ipc.cards.length = requests.length = prompts.length = 0;
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: {
    vendors: [
      { key: vendorKey, name: "Studio", baseUrlHint: lan, authType: "none", enabled: true },
      { key: "relay", name: "Relay", baseUrlHint: "https://relay.invalid", enabled: true },
    ],
    models: [
      { ...COMFYUI_CURATED_MODELS[0], vendorKey, enabled: true },
      { vendorKey: "relay", modelKey: "cloud", kind: "image", pricing: { cost: 12, enabled: true, specCosts: [] } },
    ],
    mappings: [{ ...COMFYUI_CURATED_MAPPINGS[0], vendorKey, id: "lan-image", enabled: true }],
  } });
  ipc.root = world.userDataDir;
  const restore = world.activate();
  return () => { restore(); world.cleanup(); };
});

afterEach(() => {
  console.info(JSON.stringify({ ipc: ipc.invoked, cards: ipc.cards.length, submissions: prompts.length, requests }));
  vi.unstubAllGlobals();
});
afterAll(async () => {
  setRendererTarget(null);
  setMainWindow(null);
  await new Promise<void>(resolve => server.close(() => resolve()));
});

describe("LAN ComfyUI", () => {
  it("工作流试生成经候选 IPC 一次提交，取回图后晋级", async () => {
    const binding = { promptNodeId: "6", promptInputKey: "text", outputNodeId: "9", outputKind: "image" } as const;
    const text = JSON.stringify(sd15);
    const staged = importComfyWorkflowToCatalog({ vendorKey, text, binding, labelZh: "Studio" }, "trial");
    if (!staged.ok) throw new Error(staged.error);
    expect(readCatalog().vendors.find(v => v.key === staged.vendorKey)?.baseUrlHint).toBe(lan);
    const result = await runTestGeneration({
      vendorKey, candidateVendorKey: staged.vendorKey, revisionId: staged.revisionId,
      modelKey: staged.modelKey, binding, prompt: "trial", extras: {},
    });
    expect(result).toEqual({
      ok: true, revisionId: staged.revisionId, remoteTaskId: "lan-job",
      active: { vendorKey: staged.vendorKey, modelKey: staged.modelKey },
    });
    expect(requests).toEqual(["POST /prompt", "GET /history/lan-job", "GET /view"]);
    expect(ipc.invoked).toEqual(["nomi:tasks:comfy-candidate-test"]);
    expect(ipc.cards).toEqual([]);
    expect(prompts).toMatchObject([{ "6": { inputs: { text: "trial" } } }]);
  });

  it("已启用的工作流经普通任务 IPC 一次提交", async () => {
    const result = await runWorkbenchTaskByVendor(vendorKey, {
      kind: "text_to_image", prompt: "generate", extras: { nodeId: "lan", modelKey, ckpt_name: "local.safetensors" },
    }, null);
    expect(result).toMatchObject({ id: "lan-job", status: "queued" });
    expect(requests).toEqual(["POST /prompt"]);
    expect(ipc.invoked).toEqual(["nomi:tasks:run"]);
    expect(ipc.cards).toEqual([]);
    expect(prompts).toMatchObject([{ "6": { inputs: { text: "generate" } } }]);
  });

  it("画布单镜与混合批量报价逐字保持主线结果", async () => {
    async function preview(vendor: string, model: string) {
      const node = createGenerationNode({ id: vendor, kind: "image", prompt: "quote" });
      node.meta = { modelVendor: vendor, modelKey: model };
      const request = priceRequest(node, { nodes: [node], edges: [] });
      expect(request?.vendorKey).toBe(vendor);
      return { vendorKey: vendor, price: await readPricePreviewOnce(request) };
    }
    const local = await preview(vendorKey, modelKey);
    const paid = await preview("relay", "cloud");
    const totals = sumPricesByUnit([local, paid]);
    const printed = ["zh-CN", "en"].map(lng =>
      priceTotalsText(totals, lng, "credits", i18n.getFixedT(lng) as unknown as Parameters<typeof priceTotalsText>[3]));
    console.info(JSON.stringify({ local, paid, totals, printed }));

    // 主线的估价统一写「约」，本地工作流不计入 Relay 点数。
    expect(ipc.invoked).toEqual(["nomi:onboarding:vendor-price-preview", "nomi:onboarding:vendor-price-preview"]);
    expect(JSON.stringify(local.price)).toBe('{"kind":"local","origin":"local","unit":"usd","usd":0,"source":"local:comfyui-local-studio","vendorName":"Studio"}');
    expect(printableQuote(local.price)).toBeNull();
    expect(totals).toEqual({
      subtotals: [{ bucket: "credits:relay", vendorKey: "relay", vendorName: "Relay", unit: "credits", credits: 12 }],
      unknownCount: 0, includesLowerBound: false, itemCount: 2,
    });
    expect(printed).toEqual([
      { parts: [{ text: "约 12 点", unit: "credits" }], amount: "约 12 点", bare: "12 点", unknownCount: 0 },
      { parts: [{ text: "about 12 credits", unit: "credits" }], amount: "about 12 credits", bare: "12 credits", unknownCount: 0 },
    ]);
    expect(ipc.cards).toEqual([]);
    expect(requests).toEqual([]);
  });
});
