import path from "node:path";

import { configNeverExisted, configQuarantineNotice, configReadFailure, readConfigFile, readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import {
  DEFAULT_GENERATION_MODEL_DEFAULTS,
  FRESH_INSTALL_GENERATION_MODEL_DEFAULTS,
  normalizeGenerationModelDefaults,
  type GenerationModelDefaults,
} from "../shared/contracts/generationModelDefaultsContract";
import { getSettingsRoot } from "./settingsRoot";

const GENERATION_MODEL_DEFAULTS_FILE = "generation-model-defaults.json";

export { type GenerationDefaultTaskKind, type GenerationModelDefaults } from "../shared/contracts/generationModelDefaultsContract";

function generationModelDefaultsSettingsPath(): string {
  return path.join(getSettingsRoot(), GENERATION_MODEL_DEFAULTS_FILE);
}

export function readGenerationModelDefaults(): GenerationModelDefaults {
  return normalizeGenerationModelDefaults(
    readConfigFileOrDefault<unknown>(generationModelDefaultsSettingsPath(), () => DEFAULT_GENERATION_MODEL_DEFAULTS),
  );
}

/** 模型解析可以回退到自动，切换直接生成却必须读到实值。隔离后的缺文件也不是首次使用。 */
export function readConfirmedGenerationModelDefaults(): GenerationModelDefaults {
  const defaults = readGenerationModelDefaults();
  const file = generationModelDefaultsSettingsPath();
  if (configReadFailure(file) || configQuarantineNotice(file)) throw new Error("CONFIG_UNREADABLE_READ_ONLY");
  return defaults;
}

export function writeGenerationModelDefaults(value: unknown): GenerationModelDefaults {
  const next = normalizeGenerationModelDefaults(value);
  writeConfigFileAtomic(generationModelDefaultsSettingsPath(), next);
  return next;
}

/**
 * 全新安装的那一次启动写一份「视频先走便宜档」。只由 `ensureBuiltinModelSeeds` 在从没有过模型目录时调；
 * 这份文件只要在（哪怕读不出来）就一个字节都不碰——在 = 有人设过，那是老用户。
 */
export function writeFreshInstallGenerationModelDefaults(): void {
  const file = generationModelDefaultsSettingsPath();
  // 主文件缺失但还有备份或改名留底，仍然是老用户。
  if (readConfigFile<unknown>(file).status !== "missing" || !configNeverExisted(file)) return;
  writeGenerationModelDefaults(FRESH_INSTALL_GENERATION_MODEL_DEFAULTS);
}
