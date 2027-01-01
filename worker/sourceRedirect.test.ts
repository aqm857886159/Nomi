import { afterEach, describe, expect, it, vi } from "vitest";
import sourcesTable from "../marketing/content/sources.json";
import worker from "./index";
import { isInternalTarget, parseSourcesTable, sourceRedirect } from "./sourceRedirect";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("marketing/content/sources.json 登记表校验", () => {
  it("当前登记表零错误，包含自测项与三条正式来路，且全部指向站内路径", () => {
    const { entries, errors } = parseSourcesTable(sourcesTable);
    expect(errors).toEqual([]);
    expect(entries.get("site-check")?.to).toBe("/features");
    for (const slug of ["exam-1-article", "exam-1-pictures", "exam-1-video"]) {
      const entry = entries.get(slug);
      expect(entry, slug).toBeDefined();
      expect(entry?.to).toBe("/");
      expect(entry?.channel).toBe("待定");
      expect(entry?.date).toBe("待定");
    }
    for (const entry of entries.values()) {
      expect(isInternalTarget(entry.to), entry.slug).toBe(true);
    }
  });

  it("登记表指向外站、协议相对地址或非法标记时检查必红，且运行时绝不跳外站", () => {
    const badTable = [
      { slug: "offsite-https", to: "https://evil.example/phish", channel: "x", date: "2026-12-31" },
      { slug: "offsite-proto", to: "//evil.example/phish", channel: "x", date: "2026-12-31" },
      { slug: "offsite-js", to: "javascript:alert(1)", channel: "x", date: "2026-12-31" },
      { slug: "traversal", to: "/../etc/passwd", channel: "x", date: "2026-12-31" },
      { slug: "中文", to: "/", channel: "x", date: "2026-12-31" },
      { slug: "a".repeat(41), to: "/", channel: "x", date: "2026-12-31" },
      { slug: "bad-date", to: "/", channel: "x", date: "明天" },
    ];
    const { entries, errors } = parseSourcesTable(badTable);
    expect(errors.length).toBeGreaterThanOrEqual(badTable.length);
    expect(entries.size).toBe(0);

    for (const row of badTable) {
      const response = sourceRedirect("GET", row.slug, badTable);
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/");
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    }
  });
});

describe("/go/<标记> 短地址跳转", () => {
  it("已登记的标记 302 跳到登记页并带 ?from=<标记>，不缓存、不设 Cookie、带 noindex、不打日志", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchAsset = vi.fn(async () => new Response("asset"));

    const response = await worker.fetch(
      new Request("https://nomiaqm.com/go/site-check"),
      { ASSETS: { fetch: fetchAsset } },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/features?from=site-check");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });

  it("目标页已有查询参数和锚点时，保留原有参数和锚点并追加 from", () => {
    const table = [{ slug: "promo-1", to: "/features?tab=2#demo", channel: "待定", date: "待定" }];
    const response = sourceRedirect("GET", "promo-1", table);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/features?tab=2&from=promo-1#demo");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });

  it.each([
    "/go/",
    "/go",
    "/go/not-registered",
    `/go/${encodeURIComponent("中文")}`,
    `/go/${"a".repeat(200)}`,
    `/go/${encodeURIComponent("../")}`,
    "/go/bad?x=1",
  ])("未登记或非法标记 %s 一律 302 跳首页，不报错、不缓存、带 noindex", async (pathname) => {
    const fetchAsset = vi.fn(async () => new Response("asset"));
    const response = await worker.fetch(
      new Request(`https://nomiaqm.com${pathname}`),
      { ASSETS: { fetch: fetchAsset } },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it("拒绝非 GET/HEAD 请求，返回 405 且带 noindex", async () => {
    const response = await worker.fetch(
      new Request("https://nomiaqm.com/go/site-check", { method: "POST" }),
      { ASSETS: { fetch: async () => new Response("asset") } },
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
  });
});
