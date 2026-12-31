// 成片清单 → capcut-cli `compile` 清单。全仓唯一一处「Nomi 时间轴 → 剪映」的映射（纯函数，不碰盘）。
// 剪映草稿格式归 capcut-cli；这里只决定每个字段是原样、换个近的，还是带不过去。
// 取数只从成片导出的清单（加字幕的框）——两条路看同一份数据，内核改时间轴内存形状也不牵连这里。
import type { JianyingDifference, JianyingDifferenceCode, JianyingTextLayer } from "../../shared/contracts/jianyingTypes";
import { clipAudioLinearGain, isClipAudioSilent } from "../../shared/timeline/clipAudio";
import { cleanFraming } from "../../shared/timeline/clipFraming";
import { availableSourceFrames } from "../../shared/timeline/mediaFrames";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1, NomiRenderTrack, NomiRenderTransition } from "../exportManifest";
import { MISSING_PICTURE_SECONDS } from "../exportAssetProbe";
import { collectVisualTransitionGroups } from "../ffmpegFiltergraph";

// 清单里的每个字段都要有去处：成片清单新增字段而这里没表态，类型检查就不过。
type Handled<T, K extends keyof T> = Exclude<keyof T, K> extends never ? true : never;
const everyFieldHandled: [
  Handled<NonNullable<NomiRenderClip["audio"]>, "gainDb" | "muted" | "fadeInFrames" | "fadeOutFrames">,
  Handled<NomiRenderTransition, "fromClipId" | "toClipId" | "type" | "durationFrames">,
  // id→片段引用；assetId→素材路径；起止与截取→时间；transform→取景；audio→音量淡入淡出；text→随请求的字幕层。
  Handled<NomiRenderClip, "id" | "assetId" | "startFrame" | "endFrame" | "sourceStartFrame" | "sourceEndFrame" | "transform" | "audio" | "text">,
  // range 是整条时间轴；transitions→转场操作。
  Handled<NomiRenderManifestV1["timeline"], "fps" | "durationFrames" | "range" | "tracks" | "transitions">,
  // 字幕 PNG（textOverlays）不进这条路，清单类型里也没有它。
  Handled<NomiRenderManifestV1, "version" | "projectId" | "createdAt" | "timeline" | "profile" | "assets" | "diagnostics">,
] = [true, true, true, true, true];
void everyFieldHandled;

export type JianyingSource = { durationSeconds?: number; pictureSeconds?: number; width?: number; height?: number; hasAudio: boolean };

/**
 * 剪映从文件里能安全切出的最大帧数：只能往下取（留 0.01s 容差），多要一丁点，写草稿的工具就整条拒绝。
 * 视频按画面算：画面比整个文件短半秒以上（声音拖得长）就按画面的长度，
 * 和成片导出判「画面少了」同一个阈值。图片没有长度。
 */
export function sourceFrames(kind: NomiRenderAsset["kind"], { durationSeconds, pictureSeconds }: JianyingSource, fps: number): number | undefined {
  if (kind === "image" || durationSeconds === undefined) return undefined;
  const cut = kind === "video" && pictureSeconds !== undefined && durationSeconds - pictureSeconds >= MISSING_PICTURE_SECONDS;
  return Math.floor((cut ? pictureSeconds : durationSeconds) * fps + 0.01 * fps);
}

/** 提醒创作者「素材短了」用的可用帧数：差不到半帧不算短，和预览共用四舍五入的 availableSourceFrames。 */
function reportedSourceFrames(kind: NomiRenderAsset["kind"], { durationSeconds, pictureSeconds }: JianyingSource, fps: number): number | undefined {
  if (kind === "image" || durationSeconds === undefined) return undefined;
  const cut = kind === "video" && pictureSeconds !== undefined && durationSeconds - pictureSeconds >= MISSING_PICTURE_SECONDS;
  return availableSourceFrames(cut ? pictureSeconds : durationSeconds, fps);
}

type SpecItem = Record<string, unknown>;
export type JianyingSpec = {
  name: string;
  width: number;
  height: number;
  fps: number;
  tracks: Array<{ type: "video" | "audio" | "text"; name: string; items: SpecItem[] }>;
  operations: Array<Record<string, unknown>>;
};

/** 剪映字号 1 ≈ 短边 1080 时的 10 像素。按试通草稿 8 号字估的，没在剪映里量过。 */
const PX_PER_JIANYING_SIZE = 10;
/** 剪映要「#RRGGBB + 单独的透明度」，成片字幕的两个颜色写的是 rgb()/rgba()。 */
function hexColor(css: string): { hex: string; alpha: number } {
  if (css.startsWith("#")) return { hex: css.toUpperCase(), alpha: 1 };
  const [red, green, blue, alpha = 1] = css.match(/[\d.]+/g)!.map(Number);
  return { hex: `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("").toUpperCase()}`, alpha };
}

type Placed = {
  clip: NomiRenderClip;
  asset: NomiRenderAsset;
  source: JianyingSource;
  trackIndex: number;
  track: NomiRenderTrack;
};

// 和成片滤镜图一样按素材种类分：画面还是声音。

function overlaps(a: NomiRenderClip, b: NomiRenderClip): boolean {
  return a.startFrame < b.endFrame && b.startFrame < a.endFrame;
}

export function buildJianyingSpec(input: {
  name: string;
  manifest: NomiRenderManifestV1;
  sources: Readonly<Record<string, JianyingSource>>;
  textLayers: readonly JianyingTextLayer[];
  /** 画幅大小的纯黑图：填主轨空隙，让剪映的主轨吸附无缝可合。 */
  blackImagePath: string;
  /** 放的比画面长的视频素材，各自的最后一帧：成片导出在那里停住，草稿也停住。 */
  lastFrames: Readonly<Record<string, string>>;
}): { spec: JianyingSpec; differences: JianyingDifference[] } {
  const { manifest, sources, blackImagePath, lastFrames } = input;
  const { width, height } = manifest.profile;
  const fps = manifest.timeline.fps;
  const seconds = (frames: number): number => frames / fps;
  const differences = new Map<JianyingDifferenceCode, Set<string>>();
  const note = (code: JianyingDifferenceCode, clipId?: string): void => {
    const ids = differences.get(code) ?? new Set<string>();
    if (clipId) ids.add(clipId);
    differences.set(code, ids);
  };
  const operations: JianyingSpec["operations"] = [];

  // 一段都不许丢：时间轴上的每一段都要有素材，缺了是上游的错，当场停。
  const placed: Placed[] = manifest.timeline.tracks.flatMap((track, trackIndex) =>
    track.clips.map((clip) => {
      const asset = clip.assetId ? manifest.assets[clip.assetId] : undefined;
      const source = clip.assetId ? sources[clip.assetId] : undefined;
      if (!asset || !source) throw new Error(`clip ${clip.id} has no checked media`);
      return { clip, asset, source, track, trackIndex };
    }),
  );
  const visual = placed.filter((entry) => entry.asset.kind !== "audio");

  /** 一段媒体 → 一个清单项；`frames` 是素材真能放的帧数（视频可能是 0：从头就超出了画面）。 */
  const mediaItem = (entry: Placed): { item: SpecItem; frames: number; reportedFrames: number | undefined } => {
    const { clip, asset, source } = entry;
    const wanted = clip.endFrame - clip.startFrame;
    const rawSourceStart = clip.sourceStartFrame ?? 0;
    let sourceStart = rawSourceStart;
    const available = sourceFrames(asset.kind, source, fps);
    const reportedFrames = reportedSourceFrames(asset.kind, source, fps);
    let frames = available === undefined ? wanted : Math.max(0, Math.min(wanted, available - sourceStart));
    if (asset.kind === "audio" && available !== undefined && frames < wanted) {
      if (reportedFrames === undefined || reportedFrames - rawSourceStart < wanted) note("audioShort", clip.id);
      sourceStart = Math.min(sourceStart, Math.max(0, available - 1));
      frames = Math.max(1, frames);
    }
    const item: SpecItem = { ref: clip.id, path: asset.absolutePath, start: seconds(clip.startFrame), duration: seconds(frames) };
    if (asset.kind !== "image" && sourceStart > 0) item.sourceStart = seconds(sourceStart);
    const audio = clip.audio;
    if (audio && asset.kind !== "image") {
      const volume = clipAudioLinearGain(audio);
      if (volume !== 1) item.volume = volume;
    }
    return { item, frames, reportedFrames };
  };

  /** 画面上的一段。素材不够长时后面接一张末帧图，整段仍占满时间轴上那么长。 */
  const visualItem = (entry: Placed): { items: SpecItem[]; startFrame: number } => {
    const { item, frames, reportedFrames } = mediaItem(entry);
    const { clip, asset, source } = entry;
    item.type = asset.kind === "image" ? "photo" : "video";
    const look: SpecItem = {};
    if (source.width) look.width = source.width;
    if (source.height) look.height = source.height;
    if (clip.transform) {
      const framing = cleanFraming(clip.transform);
      // 剪映 scale=1 就是「适应」；铺满再乘两个方向缩放比之差。位移单位是半个画布，向上为正。
      let scale = framing.scale;
      if (framing.fit === "cover" && source.width && source.height) {
        const ratios = [width / source.width, height / source.height];
        scale *= Math.max(...ratios) / Math.min(...ratios);
      }
      const x = framing.offsetX * 2;
      const y = 0 - framing.offsetY * 2;
      // 和默认摆法一样（铺满但比例相同也算）就不用提。
      if (Math.abs(scale - 1) > 0.001 || x !== 0 || y !== 0) {
        Object.assign(look, { scale, x, y });
        note("framing", clip.id);
      }
    }
    const audio = clip.audio;
    if (audio && asset.kind === "video" && source.hasAudio && !isClipAudioSilent(audio) && (audio.fadeInFrames > 0 || audio.fadeOutFrames > 0)) {
      note("videoAudioFade", clip.id);
    }
    Object.assign(item, look);
    const wanted = clip.endFrame - clip.startFrame;
    const hold = wanted - frames;
    if (asset.kind !== "video" || hold <= 0) return { items: [item], startFrame: clip.startFrame };
    const sourceStart = clip.sourceStartFrame ?? 0;
    const shortForNotice = reportedFrames === undefined || reportedFrames - sourceStart < wanted;
    if (shortForNotice) note("sourceShort", clip.id);
    // 声音比画面长的那一截没地方放了（差不到半帧不报短）。
    if (shortForNotice && source.hasAudio && !isClipAudioSilent(audio) && (source.durationSeconds ?? 0) * fps >= sourceStart + frames + 1) note("audioShort", clip.id);
    // 转场接在这一段的末尾，引用跟着最后一块走。
    delete item.ref;
    const still: SpecItem = { ref: clip.id, path: lastFrames[asset.id], type: "photo", start: seconds(clip.startFrame + frames), duration: seconds(hold), ...look };
    return { items: frames > 0 ? [item, still] : [still], startFrame: clip.startFrame };
  };

  /** 主轨从头到尾不留缝：空处放黑场（成片里那里本来就是黑的）。 */
  const withBlack = (entries: Placed[]): SpecItem[] => {
    const items: SpecItem[] = [];
    let cursor = 0;
    const black = (from: number, to: number): void => {
      if (to <= from) return;
      items.push({ path: blackImagePath, type: "photo", start: seconds(from), duration: seconds(to - from), width, height });
    };
    for (const entry of [...entries].sort((a, b) => a.clip.startFrame - b.clip.startFrame)) {
      const next = visualItem(entry);
      black(cursor, next.startFrame);
      items.push(...next.items);
      cursor = entry.clip.endFrame;
    }
    black(cursor, manifest.timeline.durationFrames);
    return items;
  };

  // 成片的上下关系按清单里的轨道顺序：靠前的在下。不同轨的画面时间上叠着才分层，否则并成一条主轨。
  const layered = visual.some((a) => visual.some((b) => a.trackIndex < b.trackIndex && overlaps(a.clip, b.clip)));
  const tracks: JianyingSpec["tracks"] = [];
  if (layered) {
    note("imageLayer");
    const [bottom, ...above] = [...new Set(visual.map((entry) => entry.trackIndex))].sort((a, b) => a - b);
    tracks.push({ type: "video", name: "main", items: withBlack(visual.filter((entry) => entry.trackIndex === bottom)) });
    above.forEach((trackIndex) => {
      const items = visual.filter((entry) => entry.trackIndex === trackIndex).flatMap((entry) => visualItem(entry).items);
      tracks.push({ type: "video", name: `over-${trackIndex}`, items });
    });
  } else if (visual.length > 0) {
    tracks.push({ type: "video", name: "main", items: withBlack(visual) });
  }

  // 哪些转场生效、多长，用成片滤镜图自己的判定（分组里只有叠化和过黑场）；成片里没生效的这里也是硬切，不算差异。
  const { groups } = collectVisualTransitionGroups(
    manifest.timeline.transitions,
    visual.map((entry) => ({ ...entry, inputIndex: 0 })),
  );
  for (const group of groups) {
    group.transitions.forEach((transition, index) => {
      const dissolve = transition.type === "dissolve";
      note(dissolve ? "dissolve" : "fadeThroughBlack", group.clips[index + 1].clip.id);
      operations.push({
        op: "transition",
        target: group.clips[index].clip.id,
        slug: dissolve ? "叠化" : "闪黑",
        duration: seconds(transition.durationFrames ?? 1),
        jianying: true,
      });
    });
  }

  placed
    .filter((entry) => entry.asset.kind === "audio")
    .forEach((entry) => {
      const name = `audio-${entry.trackIndex}`;
      let lane = tracks.find((track) => track.name === name);
      if (!lane) tracks.push((lane = { type: "audio", name, items: [] }));
      lane.items.push(mediaItem(entry).item);
      const audio = entry.clip.audio;
      if (audio && !isClipAudioSilent(audio) && (audio.fadeInFrames > 0 || audio.fadeOutFrames > 0)) {
        operations.push({ op: "audio-fade", target: entry.clip.id, fadeIn: seconds(audio.fadeInFrames), fadeOut: seconds(audio.fadeOutFrames) });
      }
    });

  // 时间轴字幕行有几层，就是几条文字轨；下面那层先建，叠放次序和成片一样。
  const pxPerSize = PX_PER_JIANYING_SIZE * (Math.min(width, height) / 1080);
  [...input.textLayers]
    .sort((a, b) => a.row - b.row || a.startFrame - b.startFrame)
    .forEach((layer) => {
      const name = `text-${layer.row + 1}`;
      let track = tracks.find((candidate) => candidate.name === name);
      if (!track) tracks.push((track = { type: "text", name, items: [] }));
      const ref = `text:${layer.id}`;
      track.items.push({
        ref,
        text: layer.text,
        start: seconds(layer.startFrame),
        duration: seconds(layer.endFrame - layer.startFrame),
        fontSize: Math.round((layer.box.fontSizePx / pxPerSize) * 10) / 10,
        color: hexColor(layer.color).hex,
        x: (layer.box.centerX / width - 0.5) * 2,
        y: -(layer.box.centerY / height - 0.5) * 2,
        ...(layer.box.rotation ? { rotation: layer.box.rotation } : {}),
      });
      const bg = layer.backdrop ? hexColor(layer.backdrop) : null;
      const style = {
        ...(bg ? { bgColor: bg.hex, bgAlpha: bg.alpha, bgStyle: 1, bgRoundRadius: 0.32 } : {}),
        ...(layer.outline ? { borderColor: hexColor(layer.outline.color).hex, borderWidth: layer.outline.width } : {}),
      };
      if (Object.keys(style).length) operations.push({ op: "text-style", target: ref, style });
      note("captionPlacement", layer.id);
      if (layer.fontFamily && layer.fontFamily !== "default") note("captionFont", layer.id);
    });

  return {
    spec: { name: input.name, width, height, fps, tracks, operations },
    differences: [...differences].map(([code, ids]) => ({ code, clipIds: [...ids] })),
  };
}
