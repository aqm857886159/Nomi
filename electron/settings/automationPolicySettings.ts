import path from "node:path";

import { PUBLIC_HOST_DOMAINS, PUBLIC_HOST_DOMAINS_BEFORE_KEPT } from "../catalog/assetIngestionRegistry";
import { readConfigFileOrDefault, writeConfigFileAtomic } from "../configFileStore";
import {
  DEFAULT_AUTOMATION_POLICY_SETTINGS,
  normalizeAutomationPolicySettings,
  type AutomationPolicySettings,
} from "../shared/contracts/automationPolicyContract";
import { getSettingsRoot } from "./settingsRoot";

const AUTOMATION_POLICY_FILE = "automation-policy.json";

export {
  DEFAULT_AUTOMATION_POLICY_SETTINGS,
  normalizeAutomationPolicySettings,
  type AutomationPolicySettings,
} from "../shared/contracts/automationPolicyContract";

export function automationPolicySettingsPath(): string {
  return path.join(getSettingsRoot(), AUTOMATION_POLICY_FILE);
}

/** 名单上多了一个他没点过头的域名，就是新的第三方：读出来是「没同意」，设置里的开关跟着回去，他再点一次之前一个字节都不发过去。 */
export function readAutomationPolicySettings(): AutomationPolicySettings {
  const stored = normalizeAutomationPolicySettings(
    readConfigFileOrDefault<unknown>(automationPolicySettingsPath(), () => DEFAULT_AUTOMATION_POLICY_SETTINGS),
  );
  const agreed = stored.anonymousAssetHostingDomains ?? PUBLIC_HOST_DOMAINS_BEFORE_KEPT;
  return stored.anonymousAssetHosting !== "allow" || PUBLIC_HOST_DOMAINS.every((domain) => agreed.includes(domain))
    ? stored : normalizeAutomationPolicySettings({ ...stored, anonymousAssetHosting: "ask" });
}

export function writeAutomationPolicySettings(value: unknown): AutomationPolicySettings {
  const next = normalizeAutomationPolicySettings(value);
  // 同意的是哪几个域名只由这里按现在的名单记，界面带什么来都不算。
  if (next.anonymousAssetHosting === "allow") next.anonymousAssetHostingDomains = [...PUBLIC_HOST_DOMAINS];
  writeConfigFileAtomic(automationPolicySettingsPath(), next);
  return next;
}
