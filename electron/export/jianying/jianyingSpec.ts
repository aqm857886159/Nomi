// 成片清单 → capcut-cli `compile` 清单。全仓唯一一处「Nomi 时间轴 → 剪映」的映射（纯函数，不碰盘）。
// 剪映草稿格式归 capcut-cli；这里只决定每个字段是原样、换个近的，还是带不过去。
// 取数只从成片导出的清单（加字幕的框）——两条路看同一份数据，内核改时间轴内存形状也不牵连这里。
import type { JianyingDifference, JianyingDifferenceCode, JianyingTextLayer } from "../../shared/contracts/jianyingTypes";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1, NomiRenderTrack, NomiRenderTransition } from "../exportManifest";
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

export type JianyingSource = { durationSeconds?: number; width?: number; height?: number; hasAudio: boolean };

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
/** 素材比放的位置短这么多帧以内，当取整误差处理，不告诉用户。 */
const ROUNDING_SHORTFALL_FRAMES = 2;
/** 和 textOverlayCanvas 画成片字幕的两个颜色一致。 */
const CAPTION_INK = "#1D1D1F";
const CAPTION_BACKDROP = { bgColor: "#F8F7F3", bgAlpha: 0.86, bgStyle: 1, bgRoundRadius: 0.32 };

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
}): { spec: JianyingSpec; differences: JianyingDifference[] } {
  const { manifest, sources, blackImagePath } = input;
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

  const placed: Placed[] = manifest.timeline.tracks.flatMap((track, trackIndex) =>
    track.clips.flatMap((clip) => {
      const asset = clip.assetId ? manifest.assets[clip.assetId] : undefined;
      const source = clip.assetId ? sources[clip.assetId] : undefined;
      return asset && source ? [{ clip, asset, source, track, trackIndex }] : [];
    }),
  );
  const visual = placed.filter((entry) => entry.asset.kind !== "audio");

  /** 一段媒体 → 一个清单项；素材不够长时缩短，返回实际结束帧。 */
  const mediaItem = (entry: Placed): { item: SpecItem; endFrame: number } => {
    const { clip, asset, source } = entry;
    const wanted = clip.endFrame - clip.startFrame;
    let sourceStart = clip.sourceStartFrame ?? 0;
    let frames = wanted;
    if (asset.kind !== "image" && source.durationSeconds !== undefined) {
      const available = Math.floor(source.durationSeconds * fps + 0.01 * fps);
      const short = sourceStart + wanted - available;
      if (short > 0 && short <= ROUNDING_SHORTFALL_FRAMES && sourceStart >= short) {
        sourceStart -= short;
      } else if (short > 0) {
        frames = Math.max(1, available - sourceStart);
        if (short > ROUNDING_SHORTFALL_FRAMES) note(asset.kind === "audio" ? "audioShort" : "sourceShort", clip.id);
      }
    }
    const item: SpecItem = { ref: clip.id, path: asset.absolutePath, start: seconds(clip.startFrame), duration: seconds(frames) };
    if (asset.kind !== "image" && sourceStart > 0) item.sourceStart = seconds(sourceStart);
    const audio = clip.audio;
    if (audio && asset.kind !== "image") {
      const volume = audio.muted ? 0 : 10 ** (audio.gainDb / 20);
      if (volume !== 1) item.volume = volume;
    }
    return { item, endFrame: clip.startFrame + frames };
  };

  const visualItem = (entry: Placed): { item: SpecItem; startFrame: number; endFrame: number } => {
    const { item, endFrame } = mediaItem(entry);
    const { clip, asset, source } = entry;
    item.type = asset.kind === "image" ? "photo" : "video";
    if (source.width) item.width = source.width;
    if (source.height) item.height = source.height;
    const framing = clip.transform as { fit?: string; scale?: number; offsetX?: number; offsetY?: number } | undefined;
    if (framing) {
      // 剪映 scale=1 就是「适应」；铺满再乘两个方向缩放比之差。位移单位是半个画布，向上为正。
      let scale = Math.min(4, Math.max(0.25, framing.scale ?? 1));
      if (framing.fit === "cover" && source.width && source.height) {
        const ratios = [width / source.width, height / source.height];
        scale *= Math.max(...ratios) / Math.min(...ratios);
      }
      const x = (framing.offsetX ?? 0) * 2;
      const y = 0 - (framing.offsetY ?? 0) * 2;
      // 和默认摆法一样（铺满但比例相同也算）就不用提。
      if (Math.abs(scale - 1) > 0.001 || x !== 0 || y !== 0) {
        Object.assign(item, { scale, x, y });
        note("framing", clip.id);
      }
    }
    const audio = clip.audio;
    if (audio && asset.kind === "video" && source.hasAudio && !audio.muted && (audio.fadeInFrames > 0 || audio.fadeOutFrames > 0)) {
      note("videoAudioFade", clip.id);
    }
    return { item, startFrame: clip.startFrame, endFrame };
  };

  /** 主轨从头到尾不留缝：空处放黑场（成片里那里本来就是黑的）。 */
  const withBlack = (entries: Placed[]): SpecItem[] => {
    const items: SpecItem[] = [];
    let cursor = 0;
    let previousShortBy = 0;
    const black = (from: number, to: number): void => {
      if (to <= from) return;
      items.push({ path: blackImagePath, type: "photo", start: seconds(from), duration: seconds(to - from), width, height });
    };
    for (const entry of [...entries].sort((a, b) => a.clip.startFrame - b.clip.startFrame)) {
      const next = visualItem(entry);
      // 上一段因取整短了一两帧：不插黑场（会闪一下）。
      if (next.startFrame - cursor > previousShortBy) black(cursor, next.startFrame);
      items.push(next.item);
      cursor = next.endFrame;
      const shortBy = entry.clip.endFrame - next.endFrame;
      previousShortBy = shortBy <= ROUNDING_SHORTFALL_FRAMES ? shortBy : 0;
    }
    if (manifest.timeline.durationFrames - cursor > previousShortBy) black(cursor, manifest.timeline.durationFrames);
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
      const items = visual.filter((entry) => entry.trackIndex === trackIndex).map((entry) => visualItem(entry).item);
      tracks.push({ type: "video", name: `over-${trackIndex}`, items });
    });
  } else if (visual.length > 0) {
    tracks.push({ type: "video", name: "main", items: withBlack(visual) });
  }

  // 哪些转场生效、多长，用成片滤镜图自己的判定（分组里只有叠化和过黑场）；成片里没生效的这里也是硬切，不算差异。
  const { groups } = collectVisualTransitionGroups(
    manifest.timeline.transitions,
    visual.map((entry) => ({ ...entry, inputIndex: 0 })),
    fps,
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
      if (audio && !audio.muted && (audio.fadeInFrames > 0 || audio.fadeOutFrames > 0)) {
        operations.push({ op: "audio-fade", target: entry.clip.id, fadeIn: seconds(audio.fadeInFrames), fadeOut: seconds(audio.fadeOutFrames) });
      }
    });

  // 时间上重叠的字幕分到不同文字轨。
  const lanes: number[] = [];
  const pxPerSize = PX_PER_JIANYING_SIZE * (Math.min(width, height) / 1080);
  [...input.textLayers]
    .sort((a, b) => a.startFrame - b.startFrame)
    .forEach((layer) => {
      let lane = lanes.findIndex((end) => end <= layer.startFrame);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = layer.endFrame;
      const name = `text-${lane + 1}`;
      let track = tracks.find((candidate) => candidate.name === name);
      if (!track) tracks.push((track = { type: "text", name, items: [] }));
      const ref = `text:${layer.id}`;
      track.items.push({
        ref,
        text: layer.text,
        start: seconds(layer.startFrame),
        duration: seconds(layer.endFrame - layer.startFrame),
        fontSize: Math.round((layer.box.fontSizePx / pxPerSize) * 10) / 10,
        color: CAPTION_INK,
        x: (layer.box.centerX / width - 0.5) * 2,
        y: -(layer.box.centerY / height - 0.5) * 2,
        ...(layer.box.rotation ? { rotation: layer.box.rotation } : {}),
      });
      if (layer.box.hasBackdrop) operations.push({ op: "text-style", target: ref, style: CAPTION_BACKDROP });
      note("captionPlacement", layer.id);
      if (layer.fontFamily && layer.fontFamily !== "default") note("captionFont", layer.id);
    });

  return {
    spec: { name: input.name, width, height, fps, tracks, operations },
    differences: [...differences].map(([code, ids]) => ({ code, clipIds: [...ids] })),
  };
}
