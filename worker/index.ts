import { type AssetsFetcher, type ExecutionContextLike, serveAssetWithRanges } from "./byteRange";
import { type ClipsBucket, clipsFetcher } from "./clipsBucket";
import { COMMUNITY_QR_PATH, serveCommunityQr } from "./communityQr";
import { type Counters, downloadRedirect } from "./downloadRedirect";
import { ACK_PATH } from "./kieSunoAck";
import { copyLatestRelease } from "./releaseCopy";
import { isReleaseFeedPath, serveReleaseFeed } from "./releaseFeed";
import type { ReleaseBucket } from "./releaseStore";

export { DownloadCounter } from "./downloadRedirect";

const ACK_BODY = JSON.stringify({ status: "received" });

export type WorkerEnv = {
  ASSETS: AssetsFetcher;
  CLIPS?: ClipsBucket & ReleaseBucket;
  DOWNLOAD_COUNTER?: Counters;
};

// Workers runtime global (not in the DOM/Node libs this repo type-checks against).
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/**
 * Stateless KIE/Suno callback sink. It deliberately never reads the request
 * body, headers or query string: callbacks are acknowledged and discarded.
 * Production deployment is a separate approval-gated step.
 *
 * Every other request that reaches the worker (media via `run_worker_first`,
 * paths with no asset) is answered by ASSETS, with edge-cached byte ranges.
 */
export default {
  async fetch(request: Request, env: WorkerEnv, ctx?: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/download/")) {
      return downloadRedirect(
        request.method,
        url.pathname.slice("/download/".length),
        env.CLIPS,
        env.DOWNLOAD_COUNTER,
        (work) => ctx?.waitUntil(work),
      );
    }
    if (isReleaseFeedPath(url.pathname)) return serveReleaseFeed(request, env.CLIPS);
    if (url.pathname === ACK_PATH) {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
      }
      return new Response(ACK_BODY, {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    if (url.pathname === COMMUNITY_QR_PATH) return serveCommunityQr(request, env.ASSETS, Date.now());
    const assets = url.pathname.startsWith("/clips/") ? clipsFetcher(env.CLIPS) : env.ASSETS;
    return serveAssetWithRanges(request, assets, (length) => new FixedLengthStream(length), ctx);
  },

  /** 每隔几分钟看一眼 GitHub 最新是哪一版，抄进自己的存储（wrangler.json 的 triggers.crons）。 */
  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    if (env.CLIPS) await copyLatestRelease(env.CLIPS);
  },
};
