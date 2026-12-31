import { type AssetsFetcher, type ExecutionContextLike, serveAssetWithRanges } from "./byteRange";
import { type ClipsBucket, clipsFetcher } from "./clipsBucket";
import { COMMUNITY_QR_PATH, serveCommunityQr } from "./communityQr";
import { downloadRedirect } from "./downloadRedirect";
import { ACK_PATH } from "./kieSunoAck";
import { copyLatestRelease } from "./releaseCopy";
import { isReleaseFeedPath, saveAnswers, serveReleaseFeed } from "./releaseFeed";
import type { ReleaseBucket } from "./releaseStore";
import { sourceRedirect } from "./sourceRedirect";

const ACK_BODY = JSON.stringify({ status: "received" });

export type WorkerEnv = {
  ASSETS: AssetsFetcher;
  CLIPS?: ClipsBucket & ReleaseBucket;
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
    if (url.pathname === "/go" || url.pathname.startsWith("/go/")) {
      return sourceRedirect(request.method, url.pathname.startsWith("/go/") ? url.pathname.slice("/go/".length) : "");
    }
    if (url.pathname.startsWith("/download/")) {
      return downloadRedirect(request.method, url.pathname.slice("/download/".length), env.CLIPS);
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

  /** 每隔几分钟看一眼 GitHub 最新是哪一版，把更新要问的几份回答和安装包抄进自己的存储（wrangler.json 的 triggers.crons）。 */
  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    if (!env.CLIPS) return;
    // 两件事互不耽误；有一件没成，这一次就算失败：每天数这趟失败几次，就知道多常问不到 GitHub。
    const done = await Promise.allSettled([saveAnswers(env.CLIPS), copyLatestRelease(env.CLIPS)]);
    const failed = done.flatMap((one) => (one.status === "rejected" ? [one.reason] : []));
    if (failed.length > 0) throw new AggregateError(failed, failed.map(String).join("; "));
  },
};
