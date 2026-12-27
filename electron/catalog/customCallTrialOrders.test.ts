// 试跑请求脚本：那一下「测试运行」批的是一单。脚本自己再下一单，要停下来问；查结果、登录、上传都不算一单。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { handOffToNetwork } from "../outboundDispatchEvidence";
import { SCRIPT_TRIAL_SPEND_INTENT } from "../shared/contracts/modelTrialSpend";
import type { ScriptAdmission } from "./customCallAdmission";
import { runCustomCallScript } from "./customCallRunner";
import { scriptTrialAdmission } from "./customCallTrialOrders";

type Reply = { status?: number; body?: unknown } | "reset";
const stand = vi.hoisted(() => ({
  replies: [] as unknown[], sent: [] as string[], cards: [] as string[], say: true,
}));
vi.mock("electron", async (original) => ({ ...await original<typeof import("electron")>(), ipcMain: { handle: () => undefined, on: () => undefined }, webContents: { getAllWebContents: () => [] } }));
vi.mock("../capabilityCore/rendererBridge", async (original) => ({
  ...await original<typeof import("../capabilityCore/rendererBridge")>(),
  requestRendererDecision: async (_op: string, payload: { intent: string }) => { stand.cards.push(payload.intent); return { confirmed: stand.say }; },
}));
vi.mock("../vendor/vendorBaseFallback", async (original) => ({
  ...await original<typeof import("../vendor/vendorBaseFallback")>(),
  fetchVendorWithBaseFallback: async (url: string, init: RequestInit) => {
    stand.sent.push(`${init.method} ${new URL(url).pathname}`);
    const reply = (stand.replies[stand.sent.length - 1] ?? { body: { url: "https://cdn.example/a.png" } }) as Reply;
    // 和真出口一样，先记进当前这一单的出网账再发。
    return handOffToNetwork(url, init, async () => {
      if (reply === "reset") throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) });
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
    });
  },
}));

let world: World;
let leave: () => void;
beforeEach(() => {
  world = buildWorld({ projects: [], builtinSeeds: false, catalog: {
    vendors: [{ key: "relay", name: "relay", enabled: true, authType: "none", baseUrlHint: "https://relay.example" }],
    models: [{ vendorKey: "relay", modelKey: "paint-1", kind: "image", enabled: true }],
  } });
  leave = world.activate();
  Object.assign(stand, { replies: [], sent: [], cards: [], say: true });
});
afterEach(() => { leave(); world.cleanup(); });

const PROMPT = "a red apple on a wooden table";
const run = (script: string, admission: ScriptAdmission = scriptTrialAdmission({ runId: "r", vendorKey: "relay", modelKey: "paint-1", taskKind: "text_to_image" })) =>
  runCustomCallScript({
    vendor: { key: "relay", name: "relay", enabled: true, authType: "none", baseUrlHint: "https://relay.example" } as never,
    model: { vendorKey: "relay", modelKey: "paint-1", kind: "image" } as never,
    apiKey: "", script, admission, prompt: PROMPT, params: {}, taskKind: "text_to_image",
  }).then(() => "done", (error: Error) => error.message);

const ORDER = "await http.post('/generate', { model, prompt });";
const LINK = "return 'https://cdn.example/a.png';";
const TASK = { body: { task_id: "task-7f3a9c21" } };

describe("试跑脚本：一单一次同意", () => {
  it.each<[string, string, Reply[], string[], string[]]>([
    ["下一单、按任务号查两次（查也是 POST）", `const t = ${ORDER} await http.post('/query', { model, id: t.task_id }); await http.post('/query', { model, id: t.task_id }); ${LINK}`,
      [TASK, { body: { status: "running" } }], [], ["POST /generate", "POST /query", "POST /query"]],
    ["先登录、先传图，再下一单", `await http.post('/login', { user: 'u' }); await http.post('/upload', { file: 'x' }); ${ORDER} ${LINK}`,
      [], [], ["POST /login", "POST /upload", "POST /generate"]],
    ["下两单", `${ORDER} ${ORDER} ${LINK}`, [TASK, TASK], [SCRIPT_TRIAL_SPEND_INTENT], ["POST /generate", "POST /generate"]],
    ["用 GET 下两单", `await http.get('/generate?prompt=' + encodeURIComponent(prompt)); await http.get('/generate?prompt=' + encodeURIComponent(prompt)); ${LINK}`,
      [], [SCRIPT_TRIAL_SPEND_INTENT], ["GET /generate", "GET /generate"]],
    ["第一单被对方明确拒了，换个写法重来：仍是第一单", `try { ${ORDER} } catch { ${ORDER} } ${LINK}`,
      [{ status: 400, body: { error: { message: "bad size" } } }, TASK], [], ["POST /generate", "POST /generate"]],
    ["第一单断线、不知道成没成，再来一单要问", `try { ${ORDER} } catch { ${ORDER} } ${LINK}`,
      ["reset", TASK], [SCRIPT_TRIAL_SPEND_INTENT], ["POST /generate", "POST /generate"]],
  ])("%s", async (_name, script, replies, cards, sent) => {
    stand.replies = replies;
    expect(await run(script)).toBe("done");
    expect({ cards: stand.cards, sent: stand.sent }).toEqual({ cards, sent });
  });

  it("第二单他说不：一个请求都没再发，照实说停在哪", async () => {
    stand.say = false;
    expect(await run(`${ORDER} ${ORDER} ${LINK}`)).toContain("你没让脚本再下这一单");
    expect(stand.sent).toEqual(["POST /generate"]);
  });
});

describe("取回那一单：不许再下一单", () => {
  it("脚本用 GET 下单时也只重放，不真发", async () => {
    const recovery: ScriptAdmission = { kind: "recovery", requestHash: "another-request", response: TASK.body };
    expect(await run(`await http.get('/generate?prompt=' + encodeURIComponent(prompt)); ${LINK}`, recovery)).toContain("Script recovery requires a new write");
    expect(stand.sent).toEqual([]);
  });
});
