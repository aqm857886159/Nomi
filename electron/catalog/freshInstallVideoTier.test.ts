/**
 * 谁算「新装的人」（2026-12-27，#423）：只有这台机器上从来没有过模型目录的那一次启动，才写下「视频先按 480p」。
 * 老用户——不管设过默认没有、出过片没有、目录坏过没有——盘上那份一个字节都不变，也不会多出一份。
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildWorld, damageWorldFile, seedOldUserData, type World } from "../../tests/world";
import { configBackupPath, configNeverExisted } from "../configFileStore";
import { catalogPath, readCatalogFile } from "./catalogFileAccess";
import { readGenerationModelDefaults } from "../settings/generationModelDefaultsSettings";
import { ensureBuiltinModelSeeds } from "./catalogStore";

const DEFAULTS = "generation-model-defaults.json";
const undo: Array<() => void> = [];
afterEach(() => { for (const step of undo.splice(0).reverse()) step(); });

function enter(world: World): { boot: () => void; defaults: () => string | null } {
  undo.push(world.cleanup, world.activate());
  const file = path.join(world.settingsDir, DEFAULTS);
  return { boot: ensureBuiltinModelSeeds, defaults: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null) };
}

describe("只有从没装过的人才写下那一档", () => {
  it("空的配置目录第一次启动：写下先按 480p；没替他选型号；再启动不重写", () => {
    const { boot, defaults } = enter(buildWorld({ builtinSeeds: false, projects: [] }));
    expect(defaults()).toBeNull();
    boot();
    const first = defaults();
    expect(JSON.parse(first!)).toEqual({ schemaVersion: 2, byKind: {}, starterVideoResolution: "480p" });
    boot();
    expect(defaults()).toBe(first);
  });

  it.each([
    ["手选过图片和视频默认", "generation-defaults/main-by-scene"],
    ["0.24.1 的四行旧格式", "generation-defaults/v0.24.1-four-rows"],
    ["装过、没设过默认", "v0.24.1-apimart"],
  ])("老用户（%s）升级后启动两次：默认那份一个字节都不变，也不会多出来", (_who, id) => {
    const { boot, defaults } = enter(seedOldUserData(id));
    const before = defaults();
    boot();
    boot();
    expect(defaults()).toBe(before);
    expect(readGenerationModelDefaults()).not.toHaveProperty("starterVideoResolution");
  });

  it("模型目录缺失、生成偏好只剩备份：不补新装档，不改旧备份", () => {
    const world = seedOldUserData("generation-defaults/v0.24.1-four-rows");
    const { boot, defaults } = enter(world);
    const file = path.join(world.settingsDir, DEFAULTS);
    const backup = configBackupPath(file);
    const before = fs.readFileSync(file);
    // 只移动隔离世界里的真旧文件。模型目录整个移出设置根，旧偏好只留下备份。
    fs.renameSync(catalogPath(), path.join(world.rootDir, "previous-catalog.json"));
    fs.renameSync(file, backup);
    expect(configNeverExisted(catalogPath())).toBe(true);
    expect(defaults()).toBeNull();
    for (let round = 0; round < 2; round += 1) {
      boot();
      expect(readCatalogFile().kind).toBe("ok");
      expect(defaults()).toBeNull();
      expect(fs.readFileSync(backup)).toEqual(before);
      expect(readGenerationModelDefaults()).not.toHaveProperty("starterVideoResolution");
    }
  });

  it("老用户的目录坏了、被改名留底：下一次启动看着像没装过，也不当他是新装的", () => {
    const world = seedOldUserData("v0.24.1-apimart");
    const { boot, defaults } = enter(world);
    damageWorldFile(world, "model-catalog.json", "invalid-json");
    for (let round = 0; round < 3; round += 1) { try { boot(); } catch { /* 读坏那一次照旧往外抛 */ } }
    expect(defaults()).toBeNull();
  });
});
