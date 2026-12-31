/**
 * 谁算「新装的人」（2026-12-27，#423）：只有这台机器上从来没有过模型目录的那一次启动，才写下「视频先按 480p」。
 * 老用户——不管设过默认没有、出过片没有、目录坏过没有——盘上那份一个字节都不变，也不会多出一份。
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWorld, damageWorldFile, seedOldUserData, type World } from "../../tests/world";
import { configBackupPath, configNeverExisted, configQuarantineNotice, configReadFailure } from "../configFileStore";
import { assertCatalogWritable, catalogPath, modelCatalogReadOnlyStatus, readCatalogFile } from "./catalogFileAccess";
import { readGenerationModelDefaults } from "../settings/generationModelDefaultsSettings";
import { ensureBuiltinModelSeeds, readCatalog } from "./catalogStore";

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

  it.each([
    { id: "v0.24.1-apimart", hasDefaults: false },
    { id: "generation-defaults/v0.24.1-four-rows", hasDefaults: true },
  ])("老用户 $id 的目录损坏：本次只读，留底后重启恢复目录，原有偏好不变", async ({ id, hasDefaults }) => {
    const world = seedOldUserData(id);
    const { boot, defaults } = enter(world);
    const before = defaults();
    expect(before !== null).toBe(hasDefaults);
    const file = damageWorldFile(world, "model-catalog.json", "invalid-json");
    const damaged = fs.readFileSync(file);

    // 普通读保留原文件，启动时才执行隔离。两阶段都不能写回。
    readCatalog();
    expect(configReadFailure(file)?.reason).toBe("corrupt");
    expect(assertCatalogWritable).toThrow(/CATALOG_UNREADABLE_READ_ONLY/);
    expect(fs.readFileSync(file)).toEqual(damaged);
    expect(defaults()).toBe(before);

    expect(boot).not.toThrow();
    expect(assertCatalogWritable).toThrow(/CATALOG_UNREADABLE_READ_ONLY/);
    const kept = configQuarantineNotice(file)?.quarantinedPath;
    expect(kept).toBeTruthy();
    expect(boot).not.toThrow();
    expect(readCatalogFile().kind).toBe("missing");
    expect(modelCatalogReadOnlyStatus()?.reason).toBe("unreadable_file");
    expect(configNeverExisted(file)).toBe(false);
    expect(defaults()).toBe(before);

    // 沿用同一设置目录，重载模块清空内存中的留底记录，只凭盘上的文件识别老用户。
    vi.resetModules();
    // eslint-disable-next-line no-restricted-syntax -- 模拟重启，必须取 resetModules 之后的新目录实例
    const { ensureBuiltinModelSeeds: restart } = await import("./catalogStore");
    // eslint-disable-next-line no-restricted-syntax -- 核重启后的读写状态，旧模块仍保留同进程只读标记
    const reopened = await import("./catalogFileAccess");
    expect(restart).not.toThrow();
    expect(reopened.readCatalogFile().kind).toBe("ok");
    expect(reopened.modelCatalogReadOnlyStatus()).toBeNull();
    expect(fs.readFileSync(kept!)).toEqual(damaged);
    expect(defaults()).toBe(before);
  });
});
