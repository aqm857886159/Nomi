// 量素材：每段画面哪里黑、哪里白、哪里解不开、够不够长；每段声音是不是整段没声。
// 只量时间轴用到的那一截，按 15 秒一块量，量过就记着，下次接着量没量的。
import { stat } from "node:fs/promises";
import { BoundedCache } from "../shared/boundedCache";
import { ignoreExpectedError } from "../shared/expectedError";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1 } from "./exportManifest";
import type { ClipFacts } from "./filmFindings";
import { SOURCE_LEAD_SECONDS, videoSlot } from "./ffmpegGraphPrimitives";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { MISSING_PICTURE_SECONDS, NO_PICTURE, probeExportAsset, probeUnavailable } from "./exportAssetProbe";
import { MEDIA_DECODER_PROTOCOL_WHITELIST, MediaProbeError, runBoundedProcess, type MediaProbeMetadata } from "./mediaProbe";
import { isSoundTrack, type FrameRange } from "../shared/agentCapabilities/filmSheet";

const CHUNK_SECONDS = 15;
/** 连续这么久才算坏；更短的段按整段九成算。 */
const PLAIN_SECONDS = 0.5;
const MOSTLY = 0.9;
/** 几次检查打出来的日志一模一样：每查一次把时间再往后挪这么多秒，读的时候就分得开。日志只印 6 位有效数字，不能挪太远。 */
const NEXT_CHECK = 100;
/**
 * 整张真的什么都没有才算。看两遍，两遍都空才算空：先看细节，宽度至少保留一半（小图仍按 320 宽看）。
 * 720p 直接缩到 320 宽，4 × 4 中一个亮点会从 180 平均到 26，和黑底上的噪点分不开。
 * 再缩到 96 宽，噪点抹平以后整体也是黑的。白的反过来看。
 * 这些数是在样本上定的，怎么来的、还判错哪几段见设计卡 docs/plan/2026-12-22-agent-sees-film.md「判定线」。
 */
const empty = (tolerance: number) => `blackdetect=d=0:pic_th=0.9999:pix_th=${tolerance}`;
const FLIP = "negate=components=y", LATER = `setpts=PTS+${NEXT_CHECK}/TB`;
const DETAIL = "scale='max(320,ceil(iw/2))':-2:flags=area";
const EMPTY_CHECKS = [DETAIL, empty(0.08), FLIP, LATER, empty(0.08), "scale=96:-2:flags=area", LATER, empty(0.04), FLIP, LATER, empty(0.03)].join(",");
/** 图片里透明的地方露出下面的画面，不算黑也不算白：先涂成彩色再查。不然透明底的黑标、白标会报成整张黑、整张白。 */
const CLEAR_IS_COLORED = "format=rgba,negate=components=a,colorchannelmixer=ra=0.5:ga=-0.5,";
/** 半毫秒：正好落在边界上的那一张，算在后面一截。 */
const HAIR = 0.0005;

type Span = { from: number; to: number };
type Kind = "sound" | "video" | "image";
/** 一块素材量出来的事实，单位是素材里的秒。 */
type Chunk = Span & { black: Span[]; white: Span[]; turned: boolean; silence: number; stopsAt?: number };
type Opened = { path: string; key: string; probe: MediaProbeMetadata };
type Source = Opened | { lost: string } | { unseen: string } | null;

/** 打开过的素材、量过的每一块都记着，再看一次只补没做完的；文件一变（时间、大小）就不算数。 */
const opened = new BoundedCache<string, Opened>({ maxEntries: 1_000 });
const remembered = new BoundedCache<string, Chunk>({ maxEntries: 4_000 });

/** 低优先级、两个线程：创作者正在看预览的时候也不跟它抢。 */
export async function runQuietly(args: string[], signal?: AbortSignal) {
  return runBoundedProcess(resolveFfmpegPath(), ["-hide_banner", "-nostats", "-nostdin", "-y", ...args], { signal, timeoutMs: 20_000, maxStdoutBytes: 1024, maxStderrBytes: 1024 * 1024, lowPriority: true });
}

async function openSource(asset: NomiRenderAsset, signal: AbortSignal, onNew: () => void): Promise<Source> {
  const file = asset.absolutePath;
  const saved = await stat(file).catch((error: unknown) => ignoreExpectedError("the row says the file is missing", error));
  if (!saved) return { lost: "source file is missing" };
  const key = `${file}|${saved.mtimeMs}|${saved.size}`;
  try {
    let source = opened.get(key);
    if (!source) {
      opened.set(key, source = { path: file, key, probe: await probeExportAsset(asset, signal) });
      onNew();
    }
    return source;
  } catch (error) {
    // 停了，或者 FFmpeg 自己起不来：没看过，不是素材坏。打不开的不记，下次重新试。
    if (signal.aborted || probeUnavailable(error)) return null;
    // 图片先试读过一张才去查尺寸：读得出、只是查不了尺寸的（AVIF），是我们看不了，导出照样能用。
    if (asset.kind === "image" && error instanceof MediaProbeError) return { unseen: "this picture could not be looked at this time, the file itself may be fine" };
    return { lost: error === NO_PICTURE ? "source file has no picture" : "source file cannot be decoded" };
  }
}

async function measureChunk(file: string, kind: Kind, { from, to }: Span, signal: AbortSignal): Promise<Chunk> {
  const length = to - from, sound = kind === "sound";
  // 图片没有时间：不跳转、不按时间截，取第一张。跳到第 0 秒，JPG 就一张也读不进来；AVIF 一张算一秒，按时间截也会截没。
  const still = kind === "image";
  const part = still ? "trim=end_frame=1" : `trim=start=${Math.max(0, from - HAIR).toFixed(6)}:end=${(to - HAIR).toFixed(6)}`;
  // 缩小时取平均，不跳着取点：噪点抹平了，4K 上的细线、小字也不会整个消失。
  const filter = sound
    ? `a${part},silencedetect=n=-50dB:d=0.1`
    : `${part},setpts=PTS-${from.toFixed(6)}/TB,${still ? CLEAR_IS_COLORED : ""}showinfo=checksum=0,${EMPTY_CHECKS}`;
  const { code, stderr } = await runQuietly(["-loglevel", "level+info", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-copyts", "-start_at_zero", "-threads", "2", ...(still ? [] : ["-noaccurate_seek", "-ss", Math.max(0, from - SOURCE_LEAD_SECONDS).toFixed(6)]), "-i", file,
    "-map", sound ? "0:a:0" : "0:v:0", sound ? "-af" : "-vf", filter, "-f", "null", "-"], signal);
  const spans = [...stderr.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((match) => ({ from: Number(match[1]), to: Number(match[2]) }));
  const last = [...stderr.matchAll(/ pts_time:(-?[\d.]+)/g)].at(-1)?.[1];
  // 有报错、画面又提前停了，才是解不开；录屏里静止很久没有新画面的不算。
  const stopped = !sound && (code !== 0 || /\[(error|fatal)\]/.test(stderr)) && Number(last ?? -1) < length - 0.1;
  // 一直黑到最后一张的，黑到这一块结束。
  const placed = (check: number, offset = check * NEXT_CHECK) => spans.filter((span) => Math.floor((span.from + HAIR) / NEXT_CHECK) === check)
    .map((span) => ({ from: from + Math.max(0, span.from - offset), to: span.to - offset >= Number(last) - 2 * HAIR ? to : from + span.to - offset }));
  const both = (large: Span[], small: Span[]) => large.flatMap((one) => small.map((other) => ({ from: Math.max(one.from, other.from), to: Math.min(one.to, other.to) }))).filter((span) => span.to > span.from);
  return {
    from, to, black: both(placed(0), placed(3)), white: both(placed(1), placed(2)), turned: /rotation of -?(90|270)/.test(stderr),
    silence: [...stderr.matchAll(/silence_duration: ?([\d.]+)/g)].reduce((sum, match) => sum + Number(match[1]), 0),
    ...(stopped ? { stopsAt: from + (last === undefined ? 0 : Number(last) + 2 * HAIR) } : {}),
  };
}

export async function measureClips(input: { manifest: NomiRenderManifestV1; webLinks?: ReadonlySet<string>; range: FrameRange; budgetMs: number; signal?: AbortSignal }): Promise<{ facts: Map<string, ClipFacts>; progress: boolean }> {
  const { manifest, range } = input;
  const { fps } = manifest.timeline;
  const limit = AbortSignal.timeout(input.budgetMs);
  const signal = input.signal ? AbortSignal.any([input.signal, limit]) : limit;
  /** 这次有没有新打开、新量完哪怕一样。一样都没有，再看一次也还是这样。 */
  let progress = false;
  const onNew = () => { progress = true; };
  const sources = new Map<string, Promise<Source>>();
  const sourceOf = (asset: NomiRenderAsset) => { const known = sources.get(asset.id) ?? openSource(asset, signal, onNew); sources.set(asset.id, known); return known; };

  const jobs = manifest.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, sound: isSoundTrack(track) })))
    .filter(({ clip }) => clip.startFrame < range.endFrame && clip.endFrame > range.startFrame)
    .sort((left, right) => left.clip.startFrame - right.clip.startFrame);
  const facts = new Map<string, ClipFacts>();
  const slow: Array<() => Promise<void>> = [];

  /** 量过的直接用。停了、到点了、FFmpeg 起不来：没有结果，这一截写「没看过」。 */
  const measured = async (source: Opened, kind: Kind, span: Span): Promise<Chunk | undefined> => {
    const key = `${source.key}|${kind}|${span.from.toFixed(4)}|${span.to.toFixed(4)}`;
    let chunk = remembered.get(key);
    if (!chunk && !signal.aborted) {
      try {
        remembered.set(key, chunk = await measureChunk(source.path, kind, span, signal));
        onNew();
      } catch (error) {
        ignoreExpectedError("stopped, out of time or FFmpeg did not start: this stretch is reported as unchecked", error);
      }
    }
    return chunk;
  };

  const open = async ({ clip, sound }: { clip: NomiRenderClip; sound: boolean }) => {
    const seen = { startFrame: Math.max(clip.startFrame, range.startFrame), endFrame: Math.min(clip.endFrame, range.endFrame) };
    // 创作者自己关掉的声音，不去查它有没有声。
    if (sound && clip.audio?.muted) return void facts.set(clip.id, {});
    facts.set(clip.id, { unmeasured: [seen] });
    const asset = clip.assetId ? manifest.assets[clip.assetId] : undefined;
    if (!asset) return void facts.set(clip.id, { lost: "source file is missing" });
    if (input.webLinks?.has(asset.id)) return void facts.set(clip.id, { unseen: "source is still a web link, not saved on this computer, so it was not looked at" });
    const source = await sourceOf(asset);
    if (!source) return;
    if (!("probe" in source)) return void facts.set(clip.id, source);
    const { probe } = source;
    if (sound && !probe.hasAudio) return void facts.set(clip.id, { lost: "source file has no sound" });
    const size = { width: probe.width, height: probe.height };
    // 图片只有一张，整段是同一个结论。
    if (asset.kind === "image") return void slow.push(async () => {
      const still = await measured(source, "image", { from: 0, to: 1 });
      const whole = (spans: Span[]) => spans.length ? [seen] : [];
      facts.set(clip.id, { ...size, ...(still ? { black: whole(still.black), white: whole(still.white) } : { unmeasured: [seen] }) });
    });
    slow.push(() => decode(clip, sound, seen, source, size));
  };

  const decode = async (clip: NomiRenderClip, sound: boolean, seen: FrameRange, source: Opened, size: { width?: number; height?: number }) => {
    const { probe } = source;
    // 时间轴第 n 帧放「不晚于那一刻的最近一张」，和 `placeOnTimeline` 同一条规则，所以往上取整。
    const { playbackRate, holdFrames } = sound ? { playbackRate: 1, holdFrames: 0 } : videoSlot(clip);
    const movingEnd = clip.endFrame - holdFrames;
    const second = (frame: number) => ((clip.sourceStartFrame ?? 0) + (frame - clip.startFrame) * playbackRate) / fps;
    // 只看定格区间也得量到那一张。它如果是黑的，黑到片段结束；主动停住本身不算坏。
    const begin = second(Math.min(seen.startFrame, movingEnd - 1)), end = second(Math.min(seen.endFrame, movingEnd));
    const frameAt = (at: number) => {
      const frame = clip.startFrame + Math.ceil(((at - HAIR) * fps - (clip.sourceStartFrame ?? 0) - 0.02) / playbackRate);
      return frame === movingEnd ? clip.endFrame : frame;
    };
    const runs: Chunk[] = [], unmeasured: FrameRange[] = [];
    for (let from = begin; from < end - HAIR;) {
      const to = Math.min(end, (Math.floor(from / CHUNK_SECONDS + 0.0001) + 1) * CHUNK_SECONDS);
      const chunk = await measured(source, sound ? "sound" : "video", { from, to });
      if (chunk) runs.push(chunk); else unmeasured.push({ startFrame: frameAt(from), endFrame: frameAt(to) });
      from = to;
    }
    const total = end - begin;
    const rest = unmeasured.length ? { unmeasured } : {};
    if (sound) return void facts.set(clip.id, { ...rest, ...(!unmeasured.length && runs.reduce((sum, run) => sum + run.silence, 0) >= total * MOSTLY ? { silent: true as const } : {}) });

    const joined = (all: Span[]): FrameRange[] => all.sort((left, right) => left.from - right.from).reduce<Span[]>((out, span) => {
      const before = out.at(-1);
      if (before && span.from <= before.to + HAIR) before.to = Math.max(before.to, span.to); else out.push({ ...span });
      return out;
    }, []).filter((span) => span.to - span.from >= Math.min(PLAIN_SECONDS, total * MOSTLY) - HAIR).map((span) => ({ startFrame: frameAt(span.from), endFrame: frameAt(span.to) }));
    const stopped = runs.find((run) => run.stopsAt !== undefined);
    // 画面自己到哪停，不看整个文件多长：声音常常比画面长。没标的，最晚也就到文件末尾。
    const heldFrom = Math.max(clip.startFrame, frameAt(probe.pictureSeconds ?? probe.durationSeconds ?? Infinity));
    const heldTooLong = movingEnd - heldFrom >= Math.min(MISSING_PICTURE_SECONDS * fps, (movingEnd - clip.startFrame) * MOSTLY);
    facts.set(clip.id, {
      ...rest,
      // 手机竖拍常是横着存、带一个旋转标记：画面比例按转正以后的算。
      ...(runs.some((run) => run.turned) ? { width: size.height, height: size.width } : size),
      black: joined(runs.flatMap((run) => run.black)), white: joined(runs.flatMap((run) => run.white)),
      ...(stopped ? { undecodable: { startFrame: frameAt(stopped.stopsAt!), endFrame: clip.endFrame } }
        : heldTooLong ? { heldFrom } : {}),
    });
  };
  const twoAtOnce = (work: Array<() => Promise<void>>) => Promise.all([0, 1].map(async () => { while (work.length) await work.shift()!(); }));
  // 先把每个素材打开看一眼，再慢慢解码：片子太长量不完时，打不开的也已经知道了，不会拿去画、弄丢整张图。
  await twoAtOnce(jobs.map((job) => () => open(job)));
  await twoAtOnce(slow);
  input.signal?.throwIfAborted();
  return { facts, progress };
}
