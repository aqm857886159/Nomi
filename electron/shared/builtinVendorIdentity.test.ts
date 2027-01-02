import { describe, expect, it } from "vitest";
import {
  connectionHostScope,
  connectionOrigin,
  normalizeConnectionBaseUrl,
  sameConnectionBaseUrl,
  sameConnectionHostScope,
  sameConnectionOrigin,
} from "./builtinVendorIdentity";

describe("connection URL identity single owner", () => {
  it("normalizes trailing slashes, host case, and default ports while keeping paths and queries", () => {
    expect(normalizeConnectionBaseUrl(" HTTPS://API.Example.COM:443/v1/// ")).toBe("https://api.example.com/v1");
    expect(normalizeConnectionBaseUrl("http://LOCALHOST:80/")).toBe("http://localhost");
    expect(normalizeConnectionBaseUrl("http://127.0.0.1:8188/")).toBe("http://127.0.0.1:8188");
    expect(normalizeConnectionBaseUrl("https://gateway.example.test/v1/?tier=pro")).toBe("https://gateway.example.test/v1?tier=pro");
    expect(normalizeConnectionBaseUrl("")).toBe("");
    expect(normalizeConnectionBaseUrl("not-a-url")).toBe("");
    expect(normalizeConnectionBaseUrl("local://codex")).toBe("");
  });

  it("compares full connection baseUrls canonically and fails closed on absent/invalid inputs", () => {
    expect(sameConnectionBaseUrl("https://api.example.test/v1", "HTTPS://API.EXAMPLE.TEST:443/v1///")).toBe(true);
    expect(sameConnectionBaseUrl("http://localhost:8188", " http://LOCALHOST:8188/ ")).toBe(true);
    expect(sameConnectionBaseUrl("https://api.example.test/v1", "https://api.example.test/v2")).toBe(false);
    expect(sameConnectionBaseUrl("https://api.example.test/v1?a=1", "https://api.example.test/v1?a=2")).toBe(false);
    expect(sameConnectionBaseUrl("http://127.0.0.1:8188", "http://127.0.0.1:8190")).toBe(false);
    expect(sameConnectionBaseUrl("", "")).toBe(false);
    expect(sameConnectionBaseUrl(undefined, undefined)).toBe(false);
    expect(sameConnectionBaseUrl("not-a-url", "not-a-url")).toBe(false);
  });

  it("compares connection origins across different path prefixes and rejects cross-origin/invalid URLs", () => {
    expect(connectionOrigin("https://api.example.test:443/v1")).toBe("https://api.example.test");
    expect(connectionOrigin("not-a-url")).toBe("");
    expect(sameConnectionOrigin("https://api.example.test/v1", "HTTPS://API.EXAMPLE.TEST/v2")).toBe(true);
    expect(sameConnectionOrigin("https://api.example.test/v1", "https://other.example.test/v1")).toBe(false);
    expect(sameConnectionOrigin("http://127.0.0.1:8188/a", "http://127.0.0.1:8190/a")).toBe(false);
    expect(sameConnectionOrigin("", "")).toBe(false);
  });

  it("compares connection host scopes consistently with connectionHostScope (loopback ports stay distinct)", () => {
    expect(connectionHostScope("http://127.0.0.1:8188/v1")).toBe("127.0.0.1:8188");
    expect(sameConnectionHostScope("https://gw.example.test/v1", "https://GW.EXAMPLE.TEST/v2")).toBe(true);
    expect(sameConnectionHostScope("http://127.0.0.1:8188/v1", "http://127.0.0.1:8188/v2")).toBe(true);
    expect(sameConnectionHostScope("http://127.0.0.1:8188", "http://127.0.0.1:11434")).toBe(false);
    expect(sameConnectionHostScope("", "")).toBe(false);
  });
});
