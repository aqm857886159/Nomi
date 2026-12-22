// 导出滤镜图的地基：错误类型、输入描述、时间格式化，以及「循环静帧输入」的唯一构造口。
// 独立成文件是为了让文字叠加链（ffmpegTextOverlayGraph.ts）与主图（ffmpegFiltergraph.ts）
// 共用同一份地基而不互相 import（运行期循环依赖会把 FfmpegFiltergraphError 变成 undefined）。

export type FfmpegFiltergraphPlanInput = {
  assetId: string;
  path: string;
  kind: "image" | "video" | "audio";
  inputArgs: string[];
};

export type FfmpegFiltergraphErrorCode =
  | "missing_asset"
  | "unsupported_audio"
  | "unsupported_clip"
  | "invalid_manifest";

export class FfmpegFiltergraphError extends Error {
  readonly code: FfmpegFiltergraphErrorCode;

  constructor(code: FfmpegFiltergraphErrorCode, message: string) {
    super(message);
    this.name = "FfmpegFiltergraphError";
    this.code = code;
  }
}

export function secondsFromFrames(frames: number, fps: number): number {
  return frames / fps;
}

/**
 * 秒数写进滤镜表达式的**唯一**格式。
 *
 * 看起来和下面的 `formatNumber` 重复，**不要合并成别名**：两者对非有限输入的行为相反——
 * `formatNumber` 返回 "0"，这里返回 "NaN"。合并等于把「写出 NaN、ffmpeg 当场报错」
 * 换成「静悄悄写出 0 秒」，正是这条分支在治的那一族（零报错的错值）。
 *
 * 只留 6 位小数，写不准 1/30，所以只用于时长和声音；画面落在哪一帧一律走 `placeOnTimeline`。
 */
export function formatSeconds(seconds: number): string {
  if (Number.isInteger(seconds)) return String(seconds);
  return Number(seconds.toFixed(6)).toString();
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Number.isInteger(value)) return String(value);
  return Number(value.toFixed(6)).toString();
}

/**
 * 一段画面在滤镜图里的唯一写法：恰好「结束帧 − 起始帧」张，第一张落在 `firstFrame`
 * （默认就是起始帧；转场两侧先从 0 排起）。片段、转场两侧、字幕都走这里。
 *
 * 显示哪一帧只由整数帧决定，不用 overlay 的 `enable`：那个开关两路输入共用，后到的一路会用
 * 自己的 n / t 重算它（FFmpeg 6.1.1 avfilter.c `consume_update`），切点上就露出白底、
 * 相接的字幕就叠在一起。流本身不多不少，流里没有的帧自然露下一层。
 *
 * - `round=up`：第 n 格放「不晚于 n/fps 的最近一张」，和预览定位到那一刻看到的同一张。
 *   先提前 501 微秒：mkv / webm 只存整毫秒，取整最多晚 500 微秒，换成微秒再差 1，
 *   不提前就会把本该到的那张推迟一格；再多就会拿到高帧率素材的下一张。
 * - `tpad`：素材不够长就停在最后一张，由 `trim` 收在结束帧。
 */
export function placeOnTimeline(
  range: { startFrame: number; endFrame: number; sourceStartFrame?: number },
  sourceLabel: string,
  fps: number,
  outLabel: string,
  firstFrame = range.startFrame,
): string {
  const sourceStart = range.sourceStartFrame ?? 0;
  const sourceEnd = sourceStart + range.endFrame - range.startFrame;
  return `${sourceLabel}settb=AVTB,setpts=PTS-501,fps=${fps}:start_time=0:round=up,tpad=stop_mode=clone:stop=-1,` +
    `trim=start_frame=${sourceStart}:end_frame=${sourceEnd},setpts=N+${firstFrame}[${outLabel}]`;
}

/**
 * 跳到素材中间去取画面时，往前多跳这么多秒，多出来的由滤镜裁掉。
 *
 * 关键帧后面可以跟着显示时间比它更早的画面（开放式 GOP，手机和录屏的 HEVC 很常见）。直接跳到
 * 那几张上，FFmpeg 会落在稍后的关键帧，它们解不出来，拿到的是晚几帧的画面。
 * 这样的画面最多 16 张，1 秒够 16 帧/秒以上的素材用。
 */
export const SOURCE_LEAD_SECONDS = 1;

/**
 * 全仓唯一构造「循环静帧输入」（`-loop 1`）的地方。守一条不变量：
 *
 * > **`-t` 只能是消费这张静帧的那个可见窗口的长度，绝不是时间轴全长。**
 *
 * 后面的裁剪和混合都挡不住上游生成，`-t` 写成全片长 ⇒ 成本 = 条目数 × 全片帧数 × 全画幅 RGBA。
 * 帧率不用声明，`placeOnTimeline` 会统一到时间轴帧率。
 *
 * 事故经过、实测数字、同类扫描、残余风险：
 * `docs/fixes/2026-09-21-export-text-overlay-cost.root-cause.json`。
 * 门岗：`check:heavy-path` 的 `ffmpeg-still-input-outside-owner`（按闸判，基线 0）。
 */
export function loopedStillInput(
  assetId: string,
  absolutePath: string,
  windowSeconds: number,
): FfmpegFiltergraphPlanInput {
  if (!Number.isFinite(windowSeconds) || windowSeconds <= 0) {
    throw new FfmpegFiltergraphError(
      "invalid_manifest",
      `Still input ${assetId} needs a positive visible window, got ${windowSeconds}`,
    );
  }
  return {
    assetId,
    path: absolutePath,
    kind: "image",
    inputArgs: ["-loop", "1", "-t", formatSeconds(windowSeconds)],
  };
}
