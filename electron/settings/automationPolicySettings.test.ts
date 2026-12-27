import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { automationPolicySettingsPath, readAutomationPolicySettings, writeAutomationPolicySettings } from "./automationPolicySettings";
import { DEFAULT_AUTOMATION_POLICY_SETTINGS, normalizeAutomationPolicySettings } from "../shared/contracts/automationPolicyContract";

let root = "";
const previousSettingsRoot = process.env.NOMI_SETTINGS_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-automation-settings-"));
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (previousSettingsRoot === undefined) vi.stubEnv("NOMI_SETTINGS_DIR", undefined);
  else vi.stubEnv("NOMI_SETTINGS_DIR", previousSettingsRoot);
});

describe("automation policy settings", () => {
  it("uses safe defaults for missing or corrupt JSON", () => {
    expect(readAutomationPolicySettings()).toEqual(DEFAULT_AUTOMATION_POLICY_SETTINGS);
    expect(DEFAULT_AUTOMATION_POLICY_SETTINGS.anonymousAssetHosting).toBe("ask");
    fs.writeFileSync(automationPolicySettingsPath(), "{broken", "utf8");
    expect(readAutomationPolicySettings()).toEqual(DEFAULT_AUTOMATION_POLICY_SETTINGS);
  });

  it("strips malformed hosts and clamps attempts", () => {
    // 泛化后：任意格式合法的 key（小写字母/数字/横杠）都通过，不限定白名单四值。
    // "Evil Host!"（含非法字符）被过滤；格式合法的 key（含自定义 profile key）通过。
    expect(normalizeAutomationPolicySettings({
      trustedHosts: ["codex", "Evil Host!", "codex", "cursor"],
      maxAttemptsPerJob: 99,
    })).toMatchObject({
      trustedHosts: ["nomi", "codex", "cursor"],
      maxAttemptsPerJob: 10,
    });
  });

  it("drops the removed settings-page fields from old persisted files (2026-09-14 cleanup)", () => {
    // 删掉的键：mode / allowedProviders / allowedModels / confirmFirstSpend / autoContinueWithinBudget /
    // confirmIrreversible / notifyOn*。旧文件带着它们进来，归一化后一个都不留，也不改别的字段。
    const normalized = normalizeAutomationPolicySettings({
      allowedProviders: ["kie"],
      allowedModels: ["gpt-image-2-text-to-image"],
      confirmFirstSpend: true,
      autoContinueWithinBudget: false,
      confirmIrreversible: true,
      notifyOnGate: false,
      notifyOnFailure: false,
      notifyOnCompletion: false,
      systemNotifications: false,
    });
    for (const key of [
      "mode", "allowedProviders", "allowedModels", "confirmFirstSpend", "autoContinueWithinBudget",
      "confirmIrreversible", "notifyOnGate", "notifyOnFailure", "notifyOnCompletion",
    ]) expect(normalized, key).not.toHaveProperty(key);
    expect(normalized.systemNotifications).toBe(false);
    expect(Object.keys(normalized).sort()).toEqual(Object.keys(DEFAULT_AUTOMATION_POLICY_SETTINGS).sort());
  });

  it("accepts arbitrary valid-format custom client keys in trustedHosts", () => {
    // 方案 A：自定义客户端 key（合法格式）可以出现在 trustedHosts 里，不被白名单过滤。
    const result = normalizeAutomationPolicySettings({
      trustedHosts: ["claude", "workbuddy", "my-tool-42"],
    });
    expect(result.trustedHosts).toEqual(["nomi", "claude", "workbuddy", "my-tool-42"]);
  });

  it("normalizes notification, privacy, and spend values", () => {
    expect(normalizeAutomationPolicySettings({
      systemNotifications: false,
      minimizeUploads: false,
      maxSpend: -2,
    })).toMatchObject({
      systemNotifications: false,
      minimizeUploads: false,
    });
  });

  it("keeps anonymous asset hosting available but normalizes its first-use consent state", () => {
    expect(normalizeAutomationPolicySettings({ anonymousAssetHosting: "allow" }).anonymousAssetHosting).toBe("allow");
    expect(normalizeAutomationPolicySettings({ anonymousAssetHosting: "deny" }).anonymousAssetHosting).toBe("ask");
    expect(normalizeAutomationPolicySettings({ anonymousAssetHosting: "anything" }).anonymousAssetHosting).toBe("ask");
  });

  it("公共图床换了域名就是新的第三方：以前点的「允许」不算数，再点一次才算", () => {
    const store = (value: object) => fs.writeFileSync(automationPolicySettingsPath(), JSON.stringify(value), "utf8");
    store({ anonymousAssetHosting: "allow", anonymousAssetHostingDomains: ["tmpfiles.org", "gone.example"] });
    const read = readAutomationPolicySettings();
    expect(read.anonymousAssetHosting).toBe("ask");
    // 他改了别的开关：不能顺带把没点过头的那家也算成同意。
    writeAutomationPolicySettings({ ...read, minimizeUploads: false });
    expect(readAutomationPolicySettings().anonymousAssetHosting).toBe("ask");
    writeAutomationPolicySettings({ ...read, anonymousAssetHosting: "allow", anonymousAssetHostingDomains: ["anything.example"] });
    expect(readAutomationPolicySettings()).toMatchObject({ anonymousAssetHosting: "allow", anonymousAssetHostingDomains: ["tmpfiles.org", "litterbox.catbox.moe"] });
    // 老资料没记域名：当成同意过那时的两家，不重复打扰。
    store({ anonymousAssetHosting: "allow" });
    expect(readAutomationPolicySettings().anonymousAssetHosting).toBe("allow");
  });

  it("drops the obsolete global budget", () => {
    expect(normalizeAutomationPolicySettings({ maxSpend: 25 })).not.toHaveProperty("maxSpend");
  });

  it("persists normalized settings atomically", () => {
    const written = writeAutomationPolicySettings({
      trustedHosts: ["claude"],
      maxAttemptsPerJob: 4,
      systemNotifications: true,
      minimizeUploads: true,
    });

    expect(readAutomationPolicySettings()).toEqual(written);
    expect(JSON.parse(fs.readFileSync(automationPolicySettingsPath(), "utf8"))).toEqual(written);
    expect(fs.readdirSync(root).filter((name) => name.includes(".tmp-"))).toEqual([]);
  });
});
