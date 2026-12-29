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

  return { counters, calls, rows, close };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("download redirect", () => {
  it.each(destinations)(
    "redirects %s to the corresponding latest release asset",
    async (target, filename) => {
      const f = fixture();
      try {
        const response = await downloadRedirect("GET", target, f.counters);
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
      await Promise.all(
        Array.from({ length: 20 }, () =>
          downloadRedirect("GET", "mac-arm64", f.counters),
        ),
      );
      await downloadRedirect("GET", "mac-x64", f.counters);
      vi.setSystemTime(new Date("2026-06-02T00:00:00Z"));
      await downloadRedirect("GET", "mac-arm64", f.counters);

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
    const response = await downloadRedirect("GET", target, { getByName });
    expect(response.status).toBe(404);
    expect(response.headers.has("Location")).toBe(false);
    expect(getByName).not.toHaveBeenCalled();
  });

  it.each(["HEAD", "POST", "PUT", "DELETE"])(
    "does not count %s requests",
    async (method) => {
      const getByName = vi.fn();
      const response = await downloadRedirect(method, "mac-arm64", { getByName });
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET");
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
      );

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

  it("does not issue an uncounted redirect when storage is missing", async () => {
    const response = await downloadRedirect("GET", "mac-arm64");
    expect(response.status).toBe(503);
    expect(response.headers.has("Location")).toBe(false);
  });
});
