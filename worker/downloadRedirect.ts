import { downloadUrls } from "../scripts/marketing/downloads.mjs";

const targets = new Map<string, string>([
  ["mac-arm64", downloadUrls.macArm64],
  ["mac-x64", downloadUrls.macX64],
  ["windows-x64", downloadUrls.windowsX64],
]);

type Sql = {
  exec(query: string, ...args: string[]): unknown;
};

// One Durable Object per allowlisted platform.
// Only UTC calendar dates and aggregate counts are persisted — zero IP, cookie, UA, or query strings.
export class DownloadCounter {
  private sql: Sql;

  constructor(state: { storage: { sql: Sql } }) {
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS daily (day TEXT PRIMARY KEY, hits INTEGER NOT NULL)",
    );
  }

  async fetch(request: Request): Promise<Response> {
    const day = new URL(request.url).pathname.slice(1);
    this.sql.exec(
      "INSERT INTO daily VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET hits = hits + 1",
      day,
    );
    return new Response(null, { status: 204 });
  }
}

export interface Counters {
  getByName(name: string): {
    fetch(url: string): Promise<Response>;
  };
}

/**
 * 点了下载就一定跳去下载。数一下是顺带的：放到回话之后再数，数不成、没配、慢，都不许挡住下载。
 * HEAD 是工具在探路，照样给地址，不算一次下载。
 */
export function downloadRedirect(
  method: string,
  target: string,
  counters?: Counters,
  later: (work: Promise<unknown>) => void = () => {},
): Response {
  const location = targets.get(target);
  if (!location) {
    return new Response(null, { status: 404 });
  }
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }
  if (method === "GET" && counters) {
    later(countDownload(counters, target).catch((error) => console.error("download count failed", error)));
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

async function countDownload(counters: Counters, target: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  // Never forward the incoming request, headers, or query string.
  const result = await counters.getByName(target).fetch(`https://counter/${day}`);
  if (!result.ok) throw new Error(`counter answered ${result.status}`);
}
