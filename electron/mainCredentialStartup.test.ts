import fs from "node:fs";
import { describe, expect, it } from "vitest";

describe("desktop credential startup ordering", () => {
  it("does not expose the external capability listener until the initial window has finished loading", () => {
    const source = fs.readFileSync(new URL("./main.ts", import.meta.url), "utf8");
    const readyBlock = source.slice(source.indexOf("app\n    .whenReady()"));
    const createWindow = readyBlock.indexOf("await openMainWindow();");
    const capabilityStart = readyBlock.indexOf("void startDesktopCapabilityCore().catch");
    // 锚点跟着改名走：console.* 收口后这一句是 logError("capability", "start-failed", …)。
    const capabilityFailure = readyBlock.indexOf('logError("capability", "start-failed"', capabilityStart);

    expect(createWindow).toBeGreaterThanOrEqual(0);
    expect(capabilityStart).toBeGreaterThan(createWindow);
    expect(capabilityFailure).toBeGreaterThan(capabilityStart);
  });

  it("does not schedule relay credential resolution until the initial window has finished loading", () => {
    const source = fs.readFileSync(new URL("./main.ts", import.meta.url), "utf8");
    const readyBlock = source.slice(source.indexOf("app\n    .whenReady()"));
    const createWindow = readyBlock.indexOf("await openMainWindow();");
    const delayedBackgroundWork = readyBlock.indexOf("setTimeout(", createWindow);
    const relayMaintenance = readyBlock.indexOf("scheduleRelayNativeWireUpgrade");

    expect(createWindow).toBeGreaterThanOrEqual(0);
    expect(delayedBackgroundWork).toBeGreaterThan(createWindow);
    expect(relayMaintenance).toBeGreaterThan(delayedBackgroundWork);
  });

  it("repairs broken launchers at startup without waiting for a renderer notice", () => {
    const integration = fs.readFileSync(new URL("./capabilityCore/appIntegration.ts", import.meta.url), "utf8");
    expect(integration).toContain("repairStaleMcpConfigs()");
    expect(integration).not.toContain("notifyHostConfigRepaired");
  });
});

it("yields after opening the window and only warms the runtime when the capability core is enabled", () => {
  const source = fs.readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  const desktop = source.slice(source.indexOf("async function startDesktopCapabilityCore"), source.indexOf("function stopDesktopCapabilityCore"));
  expect(source).toMatch(/await openMainWindow\(\);[\s\S]*if \(!capabilityCoreDisabled\) \{\s*void startDesktopCapabilityCore/);
  expect(desktop).toMatch(/await yieldToMain\(\);[\s\S]*await loadCapabilityCoreModule\(\)/);
  expect(desktop).toMatch(/await yieldToMain\(\);\s*await loadRuntimeModule\(\)/);
});
