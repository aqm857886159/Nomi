import type { Session, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { configureBrowserSession } from "../browser/core/browserViewSession";
import { logInfo } from "../logging/logger";
import { installSessionPermissionPolicy } from "./permissionPolicy";
import { resolveDevRemoteDebuggingPort } from "./remoteDebugging";

vi.mock("../logging/logger", () => ({ logInfo: vi.fn(), logError: vi.fn() }));
vi.mock("../systemProxy", () => ({ applySystemProxy: vi.fn() }));

function sessionFixture() {
  const setPermissionRequestHandler = vi.fn<Session["setPermissionRequestHandler"]>();
  const setPermissionCheckHandler = vi.fn<Session["setPermissionCheckHandler"]>();
  const session = {
    setPermissionRequestHandler,
    setPermissionCheckHandler,
    setUserAgent: vi.fn(),
    webRequest: { onBeforeSendHeaders: vi.fn() },
  } as unknown as Session;
  return {
    session,
    request: (requestingUrl: string) => {
      const callback = vi.fn();
      const handler = setPermissionRequestHandler.mock.calls[0][0]!;
      handler({} as WebContents, "media", callback, { isMainFrame: false, requestingUrl });
      expect(callback).toHaveBeenCalledTimes(1);
      return callback.mock.calls[0][0];
    },
    check: (
      origin: string,
      details: Parameters<NonNullable<Parameters<Session["setPermissionCheckHandler"]>[0]>>[3] = { isMainFrame: false },
    ) => setPermissionCheckHandler.mock.calls[0][0]!(null, "geolocation", origin, details),
  };
}

describe("session permissions", () => {
  it.each(["default", "comfyui-convert"] as const)("reports both paths without blocking %s", (sessionRole) => {
    vi.mocked(logInfo).mockClear();
    const { session, request, check } = sessionFixture();
    installSessionPermissionPolicy(session, sessionRole);
    expect(request("https://user:secret@frame.test:8443/path?token=private#hash")).toBe(true);
    expect(check("https://check.test")).toBe(true);
    expect(vi.mocked(logInfo).mock.calls.map(([, , fields]) => fields)).toEqual([
      { sessionRole, permission: "media", origin: "https://frame.test:8443" },
      { sessionRole, permission: "geolocation", origin: "https://check.test" },
    ]);
  });

  it("keeps opaque and malformed origins non-blocking without logging local paths", () => {
    vi.mocked(logInfo).mockClear();
    const { session, request, check } = sessionFixture();
    installSessionPermissionPolicy(session, "default");
    expect(request("file:///sample/project/index.html")).toBe(true);
    expect(check("invalid/sample")).toBe(true);
    expect(vi.mocked(logInfo).mock.calls.map(([, , fields]) => fields?.origin)).toEqual(["file://", "null"]);
  });

  it("falls back to details.securityOrigin and details.embeddingOrigin when requestingOrigin is empty", () => {
    vi.mocked(logInfo).mockClear();
    const { session, check } = sessionFixture();
    installSessionPermissionPolicy(session, "default");
    expect(check("", { isMainFrame: false, securityOrigin: "https://media.test/path", embeddingOrigin: "https://embed.test" })).toBe(true);
    expect(check("", { isMainFrame: false, embeddingOrigin: "https://embed.test/page" })).toBe(true);
    expect(vi.mocked(logInfo).mock.calls.map(([, , fields]) => fields?.origin)).toEqual([
      "https://media.test",
      "https://embed.test",
    ]);
  });

  it("completes report-only decisions even if the diagnostic sink fails", () => {
    const { session, request, check } = sessionFixture();
    installSessionPermissionPolicy(session, "comfyui-convert");
    const fail = () => { throw new Error("log unavailable"); };
    vi.mocked(logInfo).mockImplementationOnce(fail).mockImplementationOnce(fail);
    expect(request("https://frame.test/")).toBe(true);
    expect(check("https://check.test")).toBe(true);
  });

  it("denies both paths on the configured browser profile", async () => {
    const { session, request, check } = sessionFixture();
    await configureBrowserSession(session);
    expect(request("https://site.test/")).toBe(false);
    expect(check("https://site.test")).toBe(false);
  });
});

describe("resolveDevRemoteDebuggingPort", () => {
  const dev = { isPackaged: false, isDev: true, isE2e: false, raw: "9222" };
  it("requires an unpackaged dev or E2E launch", () => {
    expect(resolveDevRemoteDebuggingPort({ ...dev, isPackaged: true, isE2e: true })).toBeNull();
    expect(resolveDevRemoteDebuggingPort({ ...dev, isPackaged: true, isDev: false, isE2e: true })).toBeNull();
    expect(resolveDevRemoteDebuggingPort({ ...dev, isDev: false })).toBeNull();
    expect(resolveDevRemoteDebuggingPort(dev)).toBe("9222");
    expect(resolveDevRemoteDebuggingPort({ ...dev, isDev: false, isE2e: true })).toBe("9222");
  });
  it.each(["1", "65535"])("accepts the boundary %s", (raw) => {
    expect(resolveDevRemoteDebuggingPort({ ...dev, raw })).toBe(raw);
  });
  it.each([undefined, "", "0", "-1", "65536", "70000", "abc", " 80", "1.5", "1e3", "0x50"])("rejects %s", (raw) => {
    expect(resolveDevRemoteDebuggingPort({ ...dev, raw })).toBeNull();
  });
  it.each([
    9222 as unknown as string,
    ["9222"] as unknown as string,
    { toString: () => "9222" } as unknown as string,
  ])("rejects non-string input %j", (raw) => {
    expect(resolveDevRemoteDebuggingPort({ ...dev, raw })).toBeNull();
  });
});
