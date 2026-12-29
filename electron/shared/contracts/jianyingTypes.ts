// 「去剪映接着改」两端共用的请求与结果。渲染层只发成片清单和字幕，主进程只回结构化结果，文案在界面层。
import type { JianyingFailureCode } from "../observability/errorTaxonomy";

export type { JianyingFailureCode };

/** 字幕的原文、样式和框。框来自画成片 PNG 用的同一个 `resolveTextBox`；成片清单里没有这些，随本请求单独传。 */
export type JianyingTextLayer = {
  id: string;
  /** 时间轴字幕行的第几层，0 在最下面；剪映那边一层一条文字轨。 */
  row: number;
  startFrame: number;
  endFrame: number;
  text: string;
  fontFamily?: string;
  box: { fontSizePx: number; centerX: number; centerY: number; rotation: number };
  /** 颜色是 `#RRGGBB` 或 `rgb()/rgba()`；描边宽是字号的几成。 */
  color: string;
  outline?: { color: string; width: number };
  backdrop?: string;
};

export type JianyingSendRequest = {
  projectId: string;
  /** 项目名；主进程去掉不能进文件夹名的字符，再加时间。 */
  title: string;
  /** 成片导出用的同一份清单（渲染层原样，素材还是 nomi-local 地址）。 */
  manifest: unknown;
  textLayers: JianyingTextLayer[];
};

/** 和成片不一样的地方。`clipIds` 是时间轴片段 id，界面换成和时间轴同一个名字。 */
export type JianyingDifferenceCode =
  | "dissolve"
  | "fadeThroughBlack"
  | "captionFont"
  | "captionPlacement"
  | "framing"
  | "videoAudioFade"
  | "sourceShort"
  | "audioShort"
  | "imageLayer";

export type JianyingDifference = { code: JianyingDifferenceCode; clipIds: string[] };

export type JianyingSendResult =
  | { ok: true; draftName: string; differences: JianyingDifference[] }
  /** `sentence` 是写好给创作者看的整句（哪一段、为什么、怎么办），和 MP4 导出失败时说的同一句；有它就照着显示。 */
  | { ok: false; code: JianyingFailureCode; clipIds?: string[]; missingMb?: number; detail?: string; sentence?: string };
