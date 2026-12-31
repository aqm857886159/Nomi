import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DownloadCounter,
  downloadRedirect,
  type Counters,
} from "./downloadRedirect";
import worker from "./index";

const release =
  "https://github.com/aqm857886159/Nomi/releases/latest/download";

const destinations = [
  ["mac-arm64", "Nomi-mac-arm64.dmg"],
  ["mac-x64", "Nomi-mac-intel.dmg"],
  ["windows-x64", "Nomi-windows-setup.exe"],
] as const;

function fixture() {
  const databases = new Map<string, DatabaseSync>();
  const objects = new Map<string, DownloadCounter>();
  const calls: Array<{ target: string; url: string }> = [];

  const counters: Counters = {
    getByName(target) {
      if (!objects.has(target)) {
        const db = new DatabaseSync(":memory:");
        databases.set(target, db);
        objects.set(
          target,
          new DownloadCounter({
            storage: {
              sql: {
                exec(query, ...args) {
                  return db.prepare(query).run(...args);
                },
              },
            },
          }),
        );
      }
      const object = objects.get(target)!;
      return {
        fetch(url) {
          calls.push({ target, url });
          return object.fetch(new Request(url));
        },
      };
    },
  };

  function rows(target: string) {
    return databases
      .get(target)
      ?.prepare("SELECT day, hits FROM daily ORDER BY day")
      .all();
  }

  function close() {
    for (const db of databases.values()) db.close();
  }

  // 数一下放在回话之后：测试里收着，要看账的时候再等它。
  const pending: Promise<unknown>[] = [];
  const later = (work: Promise<unknown>) => void pending.push(work);
  const settled = () => Promise.all(pending);

  return { counters, calls, rows, close, later, settled };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("download redirect", () => {
  it.each(destinations)(
    "without our own copy, redirects %s to the corresponding latest release asset",
    async (target, filename) => {
      const f = fixture();
      try {
        const response = await downloadRedirect("GET", target, undefined, f.counters, f.later);
        await f.settled();
        expect(response.status).toBe(302);
        expect(response.headers.get("Location")).toBe(`${release}/${filename}`);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
        expect(response.headers.has("Set-Cookie")).toBe(false);
        expect(await response.text()).toBe("");
        expect(f.calls).toHaveLength(1);
      } finally {
        f.close();
      }
    },
  );

  it("increments independently per platform and UTC day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T23:59:59Z"));
    const f = fixture();
    try {
      for (let i = 0; i < 20; i++) void downloadRedirect("GET", "mac-arm64", undefined, f.counters, f.later);
      void downloadRedirect("GET", "mac-x64", undefined, f.counters, f.later);
      vi.setSystemTime(new Date("2026-06-02T00:00:00Z"));
      void downloadRedirect("GET", "mac-arm64", undefined, f.counters, f.later);
      await f.settled();

      expect(f.rows("mac-arm64")).toEqual([
        { day: "2026-06-01", hits: 20 },
        { day: "2026-06-02", hits: 1 },
      ]);
      expect(f.rows("mac-x64")).toEqual([
        { day: "2026-06-01", hits: 1 },
      ]);
    } finally {
      f.close();
    }
  });

  it.each([
    "",
    "linux-x64",
    "constructor",
    "__proto__",
    "mac-arm64/",
    "mac-arm64/extra",
    "MAC-ARM64",
  ])("rejects unknown target %s without counting", async (target) => {
    const getByName = vi.fn();
    const response = await downloadRedirect("GET", target, undefined, { getByName });
    expect(response.status).toBe(404);
    expect(response.headers.has("Location")).toBe(false);
    expect(getByName).not.toHaveBeenCalled();
  });

  it.each(["POST", "PUT", "DELETE"])(
    "does not count %s requests",
    async (method) => {
      const getByName = vi.fn();
      const response = await downloadRedirect(method, "mac-arm64", undefined, { getByName });
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET, HEAD");
      expect(getByName).not.toHaveBeenCalled();
    },
  );

  it("never forwards visitor information to the counter", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00Z"));
    const f = fixture();
    const fetchAsset = vi.fn(async () => new Response("asset"));
    try {
      const response = await worker.fetch(
        new Request(
          "https://nomiaqm.com/download/mac-arm64?email=private&source=test",
          {
            headers: {
              Cookie: "session=private",
              "CF-Connecting-IP": "192.0.2.1",
              "User-Agent": "private-agent",
              Referer: "https://example.com/private",
            },
          },
        ),
        {
          ASSETS: { fetch: fetchAsset },
          DOWNLOAD_COUNTER: f.counters,
        },
        { waitUntil: f.later },
      );
      await f.settled();

      expect(response.status).toBe(302);
      expect(f.calls).toEqual([
        { target: "mac-arm64", url: "https://counter/2026-06-01" },
      ]);
      expect(f.rows("mac-arm64")).toEqual([{ day: "2026-06-01", hits: 1 }]);
      expect(response.headers.get("Location")).toBe(
        `${release}/Nomi-mac-arm64.dmg`,
      );
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect(fetchAsset).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  });

  it("returns 404 for unknown download routes before asset lookup", async () => {
    const fetchAsset = vi.fn(async () => new Response("asset"));
    const getByName = vi.fn();
    const response = await worker.fetch(
      new Request("https://nomiaqm.com/download/linux"),
      {
        ASSETS: { fetch: fetchAsset },
        DOWNLOAD_COUNTER: { getByName },
      },
    );
    expect(response.status).toBe(404);
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(getByName).not.toHaveBeenCalled();
  });

  // 计数坏了，人也要下得了：没配、报错、回了 500、一直不回，四种都当场跳走。
  it.each<[string, Counters | undefined]>([
    ["没配", undefined],
    ["报错", { getByName: () => ({ fetch: () => Promise.reject(new Error("down")) }) }],
    ["拿不到", { getByName: () => { throw new Error("down"); } }],
    ["回了 500", { getByName: () => ({ fetch: async () => new Response(null, { status: 500 }) }) }],
    ["一直不回", { getByName: () => ({ fetch: () => new Promise<Response>(() => {}) }) }],
  ])("计数%s，照样跳去下载", async (_name, counters) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await worker.fetch(new Request("https://nomiaqm.com/download/mac-arm64"), {
      ASSETS: { fetch: async () => new Response("asset") },
      DOWNLOAD_COUNTER: counters,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${release}/Nomi-mac-arm64.dmg`);
    log.mockRestore();
  });

  it("探路的 HEAD 给地址，不算一次下载", async () => {
    const getByName = vi.fn();
    const response = await downloadRedirect("HEAD", "windows-x64", undefined, { getByName });
    expect(response.status).toBe(302);
    expect(getByName).not.toHaveBeenCalled();
  });
});
