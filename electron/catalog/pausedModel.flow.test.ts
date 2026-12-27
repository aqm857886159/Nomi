// 目标：名单停一个模型，开着的窗口当场知道那一个不能用，别的（同家别的模型、别家的同名模型）照常；放开就自己回来，设置一个字不动。
// 停的那一刻、放开的那一刻都要有一份新目录推给界面：只在下次打开才变的写法在这里红。
import { afterEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ revision: number; models: Array<{ vendorKey: string; modelKey: string; availability: unknown }> }>);
vi.mock("electron", async (original) => ({
  ...await original<typeof import("electron")>(),
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (_channel: string, snapshot: never) => sent.push(snapshot) } }] },
}));

import { buildWorld } from "../../tests/world";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { adoptPausedList } from "../update/pausedFeatures";
import { installCatalogBroadcaster } from "./catalogBroadcast";
import { catalogRevisionToken, readCatalog } from "./catalogStore";
import { refusePausedModel } from "./pausedModelRefusal";

const image = (vendorKey: string, modelKey: string) => ({ vendorKey, modelKey, labelZh: modelKey, kind: "image" as const, enabled: true });
const pause = (...pausedModels: Array<{ vendor: string; model: string }>) => adoptPausedList({ ...NOTHING_PAUSED, pausedModels }, Date.now());

afterEach(() => { pause(); });

it("停一个、放一个：只有那一家的那一个变，窗口当场收到，设置原样", () => {
  const world = buildWorld({
    projects: [], builtinSeeds: false,
    catalog: {
      vendors: ["acme", "relay"].map((key) => ({ key, name: key, enabled: true, authType: "none" })),
      models: [image("acme", "paint"), image("acme", "sketch"), image("relay", "paint")],
      mappings: [["acme", "paint"], ["acme", "sketch"], ["relay", "paint"]].map(([vendorKey, modelKey]) => ({
        id: `${vendorKey}-${modelKey}`, vendorKey, modelKey, taskKind: "text_to_image", name: modelKey, enabled: true,
        create: { method: "POST", path: "/v1/images/generations", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" }, response_mapping: { image_url: "data.0.url" } },
      })),
    },
  });
  const restore = world.activate();
  try {
    installCatalogBroadcaster();
    const rows = () => Object.fromEntries(sent.at(-1)!.models.map((row) => [`${row.vendorKey}/${row.modelKey}`, row.availability]));
    const stored = JSON.stringify(readCatalog());
    const before = catalogRevisionToken();
    pause({ vendor: "acme", model: "paint" });
    const stopped = rows();
    expect(stopped["acme/paint"]).toEqual({ usable: false, reason: "model_paused" });
    expect(stopped["acme/sketch"]).toEqual({ usable: true });
    expect(stopped["relay/paint"]).toEqual({ usable: true });
    expect(catalogRevisionToken(), "按目录版本缓存的读者都要重算").not.toBe(before);
    const refused = (() => { try { refusePausedModel("acme", "paint"); } catch (error) { return error as Error; } return null; })();
    expect(matchNomiErrorCode(refused!.message)).toBe("model-paused");
    expect(() => { refusePausedModel("acme", "sketch"); refusePausedModel("relay", "paint"); }).not.toThrow();

    const revision = sent.at(-1)!.revision;
    pause();
    expect(rows()["acme/paint"]).toEqual({ usable: true });
    expect(sent.at(-1)!.revision).toBeGreaterThan(revision);
    expect(JSON.stringify(readCatalog())).toBe(stored);
  } finally {
    restore();
    world.cleanup();
  }
});
