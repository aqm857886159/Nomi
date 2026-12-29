import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { detectShotBoundaries, type DetectedShotBoundary } from "./shotBoundaryDetect";
import type { FrameTrack } from "./shotTrack";

const TASK = "nomi-local-shot-boundaries";

if (!isMainThread && workerData?.task === TASK) {
  parentPort!.postMessage(detectShotBoundaries(workerData.track));
}

/** 接管帧轨并转移底层内存。调用方之后只按帧号查自己的时间表，不再读取这些像素。 */
export function analyzeShotBoundaries(track: FrameTrack, signal?: AbortSignal): Promise<DetectedShotBoundary[]> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const buffers = [track.histDist, track.pixDiff, track.changed, track.luma, ...track.thumbs].map(view => view.buffer);
    const worker = new Worker(__filename, {
      workerData: { task: TASK, track },
      transferList: buffers.filter(buffer => buffer instanceof ArrayBuffer),
      // 开发工具直接装载 TS。安装包使用编译好的 CommonJS，不依赖 tsx。
      execArgv: __filename.endsWith(".ts") ? ["--require", require.resolve("tsx/cjs")] : [],
    });
    let result: DetectedShotBoundary[] | undefined;
    let failure: Error | undefined;
    const cancel = () => { void worker.terminate().catch(reject); };
    signal?.addEventListener("abort", cancel, { once: true });
    worker.once("message", (cuts: DetectedShotBoundary[]) => { result = cuts; });
    worker.once("error", (error) => { failure = error; });
    worker.once("exit", (code) => {
      signal?.removeEventListener("abort", cancel);
      if (signal?.aborted) return reject(signal.reason);
      if (failure) return reject(failure);
      if (code !== 0 || !result) return reject(new Error("镜头切点检测失败"));
      resolve(result);
    });
  });
}
