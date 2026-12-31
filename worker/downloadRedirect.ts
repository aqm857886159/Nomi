import { installers, latestFileUrl, RELEASES_PATH } from "../scripts/marketing/downloads.mjs";
import { redirect } from "./releaseFeed";
import { askStore, readManifest, type ReleaseBucket } from "./releaseStore";

const files = new Map<string, string>(Object.values(installers).map(({ target, file }) => [target, file]));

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
 * 点了下载就一定跳去下载。跳到的地址带着版本号：清单里「现在」那一版在我们自己存储里的文件，断了再接也还是这一版；
 * 清单读不到就跳 GitHub 最新一版的原文件。
 * 数一下是顺带的：放到回话之后再数，数不成、没配、慢，都不许挡住下载。HEAD 是工具在探路，照样给地址，不算一次下载。
 */
export async function downloadRedirect(
  method: string,
  target: string,
  bucket?: ReleaseBucket,
  counters?: Counters,
  later: (work: Promise<unknown>) => void = () => {},
): Promise<Response> {
  const file = files.get(target);
  if (!file) return new Response(null, { status: 404 });
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (method === "GET" && counters) {
    later(countDownload(counters, target).catch((error) => console.error("download count failed", error)));
  }
  const stored = await askStore(bucket, async (store) => {
    const [current] = (await readManifest(store)).releases;
    return current && Object.hasOwn(current.files, file) ? `${RELEASES_PATH}/download/${current.tag}/${file}` : null;
  });
  return redirect(stored ?? latestFileUrl(file));
}

async function countDownload(counters: Counters, target: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  // Never forward the incoming request, headers, or query string.
  const result = await counters.getByName(target).fetch(`https://counter/${day}`);
  if (!result.ok) throw new Error(`counter answered ${result.status}`);
}
