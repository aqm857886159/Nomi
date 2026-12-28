// 导出色彩归一与 BT.709 标签的单一主人：统一处理无标签 AI 视频、手机全范围（pc/yuvj*）、
// 标清 BT.601、静态图 sRGB、HDR（HLG/PQ/BT.2020）与 RGBA 字幕，输出标准 BT.709 Limited（1-1-1, tv）。
import type { NomiRenderAsset } from "./exportManifest";

export const BT709_SETPARAMS =
  "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";

export const BT709_OUTPUT_ARGS = [
  "-pix_fmt", "yuv420p",
  "-colorspace", "bt709",
  "-color_primaries", "bt709",
  "-color_trc", "bt709",
  "-color_range", "tv",
] as const;

export const BT709_H264_VUI_BSF =
  "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0";

export type InputColorClassification = Readonly<{
  inRange: "pc" | "tv";
  inMatrix: "bt709" | "bt601" | "bt2020" | "smpte240m" | null;
  isHdr: boolean;
  isAlreadyTargetBt709Tv: boolean;
}>;

type ColorAssetMetadata = Pick<
  NomiRenderAsset,
  "kind" | "width" | "height" | "pixelFormat" | "colorRange" | "colorSpace" | "colorPrimaries" | "colorTransfer"
>;

const FULL_RANGE_VALUES = new Set(["pc", "jpeg", "full"]);
const BT601_SPACES = new Set(["smpte170m", "bt470bg", "bt470m", "fcc"]);
const BT2020_SPACES = new Set(["bt2020nc", "bt2020c", "bt2020_ncl", "bt2020_cl"]);
const HDR_TRANSFERS = new Set(["arib-std-b67", "smpte2084"]);
const RGB_OR_GRAY_PIX_FMT = /^(?:g?rgb|bgr|argb|abgr|rgba|bgra|gray)/i;

function normalizeTag(value: string | undefined): string | undefined {
  const cleaned = value?.trim().toLowerCase();
  if (!cleaned || cleaned === "unknown" || cleaned === "unspecified" || cleaned === "reserved") {
    return undefined;
  }
  return cleaned;
}

function isStandardDefinition(width: number | undefined, height: number | undefined): boolean {
  if (width === undefined || height === undefined) return false;
  return Math.max(width, height) < 1280 && Math.min(width, height) < 720;
}

/**
 * 判定输入素材的色彩空间与范围（与 Chromium `GuessColorSpace` 语义对齐）：
 * - 静态图 / `pc` / `yuvj*` / RGB → `pc`（全范围 0..255），导出时真实线性压到 `tv`（16..235）；
 * - 无标签 HD（≥720p 或未知尺寸）视频 → 视同 `bt709` + `tv`，避免 `swscale` 默认按 BT.601 偏移；
 * - 无标签 SD（<720p）或显式 BT.601 视频 → 显式 `bt601 → bt709` 矩阵转换；
 * - HDR（HLG / PQ / BT.2020）→ 标记 `isHdr`，进入色域映射。
 */
export function classifyInputColor(asset: ColorAssetMetadata): InputColorClassification {
  const pixFmt = normalizeTag(asset.pixelFormat);
  const range = normalizeTag(asset.colorRange);
  const space = normalizeTag(asset.colorSpace);
  const primaries = normalizeTag(asset.colorPrimaries);
  const transfer = normalizeTag(asset.colorTransfer);

  const isImage = asset.kind === "image";
  const isFullRange = isImage
    || (range !== undefined && FULL_RANGE_VALUES.has(range))
    || Boolean(pixFmt && (pixFmt.startsWith("yuvj") || RGB_OR_GRAY_PIX_FMT.test(pixFmt)));
  const inRange: "pc" | "tv" = isFullRange ? "pc" : "tv";

  const isHdr = !isImage && (
    (transfer !== undefined && HDR_TRANSFERS.has(transfer))
    || primaries === "bt2020"
    || (space !== undefined && BT2020_SPACES.has(space))
  );

  let inMatrix: InputColorClassification["inMatrix"];
  if (isImage || (pixFmt && RGB_OR_GRAY_PIX_FMT.test(pixFmt))) {
    inMatrix = null;
  } else if (space === "bt709") {
    inMatrix = "bt709";
  } else if (space && BT601_SPACES.has(space)) {
    inMatrix = "bt601";
  } else if (space && BT2020_SPACES.has(space)) {
    inMatrix = "bt2020";
  } else if (space === "smpte240m") {
    inMatrix = "smpte240m";
  } else {
    inMatrix = isStandardDefinition(asset.width, asset.height) ? "bt601" : "bt709";
  }

  const isAlreadyTargetBt709Tv = asset.kind === "video"
    && !isHdr
    && pixFmt === "yuv420p"
    && range === "tv"
    && space === "bt709"
    && primaries === "bt709"
    && transfer === "bt709";

  return { inRange, inMatrix, isHdr, isAlreadyTargetBt709Tv };
}

/**
 * 构建素材的缩放 + 色彩归一滤镜段（含 `accurate_rnd+full_chroma_int`，杜绝默认取整暗 2 级与 601 偏移）。
 */
export function buildColorNormalizeScaleFilter(options: {
  asset: ColorAssetMetadata;
  width: number;
  height: number;
  forceAspectRatio: "increase" | "decrease";
  divisibleBy2?: boolean;
}): string {
  const { asset, width, height, forceAspectRatio, divisibleBy2 = false } = options;
  const color = classifyInputColor(asset);
  const filters: string[] = [];

  if (color.isHdr) {
    // 优先使用 FFmpeg 6.1.1 内置 zscale + Hable 色调映射把 HLG/PQ 压回合法 SDR BT.709 tv。
    filters.push(
      "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,"
      + "zscale=t=bt709:m=bt709:r=tv,format=yuv420p",
    );
  }

  const inRange = color.isHdr ? "tv" : color.inRange;
  const inMatrix = color.isHdr ? "bt709" : color.inMatrix;
  const flags = asset.kind === "image"
    ? "lanczos+accurate_rnd+full_chroma_int"
    : "bicubic+accurate_rnd+full_chroma_int";

  const scaleArgs = [
    `w=${width}`,
    `h=${height}`,
    `force_original_aspect_ratio=${forceAspectRatio}`,
    ...(divisibleBy2 ? ["force_divisible_by=2"] : []),
    ...(inMatrix ? [`in_color_matrix=${inMatrix}`] : []),
    "out_color_matrix=bt709",
    `in_range=${inRange}`,
    "out_range=tv",
    `flags=${flags}`,
  ];
  filters.push(`scale=${scaleArgs.join(":")}`);
  return filters.join(",");
}

/**
 * 字幕透明 PNG（sRGB RGBA 全范围）在 `tpad` 克隆前执行一次 BT.709 `yuva420p` 转换：
 * 每条字幕只转 1 帧而非克隆后的 N 帧，并消除 `overlay` 默认 BT.601 导致的彩色描边偏色。
 */
export function buildTextOverlayColorFilter(): string {
  return `scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuva420p,${BT709_SETPARAMS}`;
}

/**
 * 合法 BT.709 Limited 黑底（`color=black` 原生已是 `Y=16, U=128, V=128` 有限范围，
 * 切勿再施加 `in_range=pc:out_range=tv`，否则黑位会被抬升到 Y=30 发灰）。
 */
export function buildBlackFrameSource(
  width: number,
  height: number,
  fps: number,
  durationSeconds: string,
  label: string,
  backgroundColor = "black",
): string {
  return `color=${backgroundColor}:size=${width}x${height}:rate=${fps}:duration=${durationSeconds},format=yuv420p,${BT709_SETPARAMS}[${label}]`;
}
