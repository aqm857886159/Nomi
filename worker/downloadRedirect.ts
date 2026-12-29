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

export async function downloadRedirect(
  method: string,
  target: string,
  counters?: Counters,
): Promise<Response> {
  const location = targets.get(target);
  if (!location) {
    return new Response(null, { status: 404 });
  }
  if (method !== "GET") {
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET" },
    });
  }
  if (!counters) {
    return new Response(null, { status: 503 });
  }

  const day = new Date().toISOString().slice(0, 10);
  // Never forward the incoming request, headers, or query string.
  const result = await counters.getByName(target).fetch(`https://counter/${day}`);
  if (!result.ok) {
    return new Response(null, { status: 503 });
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
