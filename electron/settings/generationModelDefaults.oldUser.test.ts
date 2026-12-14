/**
 * 老用户升级：设置里「按场景细分」整块删掉（2026-12-05 用户拍板「删掉，回到两行」）。
 *
 * 两份目录都是那一版自己的真函数落盘的（生成方法见 tests/fixtures/old-user-data/README.md「默认生成模型」一节）：
 * - main-by-scene：主线 #1761 起、删除之前的版本（未发版）。图片 / 视频两行手选过，又在细分里另选了改图 / 图片出视频；
 *   那份细分从来没有读者按它挑模型。升级后：两行照旧是原来的值，细分读时丢掉，读盘不回写；用户下次保存时自然不再写它。
 * - v0.24.1-four-rows：已发的 0.24.1，按四类任务各存一条（schemaVersion 1）。11-28 SG-3 起就不迁移、回到「自动」，
 *   这次删除不改变它：照常打开、两行都是自动、读盘不回写。
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seedOldUserData, type World } from "../../tests/world";
import { readGenerationModelDefaults, writeGenerationModelDefaults } from "./generationModelDefaultsSettings";

const FILE = "generation-model-defaults.json";
const worlds: World[] = [];
const restores: Array<() => void> = [];

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  for (const world of worlds.splice(0)) world.cleanup();
});

function open(id: string) {
  // 旧数据经测试世界的正门拷进来，不手搓设置文件。
  const world = seedOldUserData(id);
  worlds.push(world);
  restores.push(world.activate());
  const file = path.join(world.settingsDir, FILE);
  return { file, bytes: () => fs.readFileSync(file, "utf8") };
}

describe("默认生成模型：老用户升级后读设置", () => {
  it("主线带「按场景细分」的那一版：两行照旧是原来的值，细分丢掉，读盘不改文件", () => {
    const { file, bytes } = open("generation-defaults/main-by-scene");
    const before = bytes();
    expect(JSON.parse(before).byTaskKind, "夹具确实带着细分值").toBeTruthy();

    const value = readGenerationModelDefaults();

    expect(value).toEqual({
      schemaVersion: 2,
      byKind: {
        image: { vendorKey: "apimart", modelKey: "doubao-seedream-4.5" },
        video: { vendorKey: "apimart", modelKey: "kling-v3" },
      },
    });
    expect(Object.keys(value)).toEqual(["schemaVersion", "byKind"]);
    expect(bytes(), "读设置不回写用户文件").toBe(before);

    // 用户下次在设置里保存（渲染层只会交回读到的两行）：盘上不再有细分，两行原样。
    writeGenerationModelDefaults(value);
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(saved).toEqual(value);
  });

  it("已发的 0.24.1 四行旧格式：照常打开、两行都是自动（SG-3 不变），读盘不改文件", () => {
    const { bytes } = open("generation-defaults/v0.24.1-four-rows");
    const before = bytes();
    expect(JSON.parse(before).schemaVersion, "夹具确实是 0.24.1 的旧格式").toBe(1);

    expect(readGenerationModelDefaults()).toEqual({ schemaVersion: 2, byKind: {} });
    expect(bytes(), "读设置不回写用户文件").toBe(before);
  });
});
