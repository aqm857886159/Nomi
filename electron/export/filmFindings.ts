// 看片结果：片段编号、从第几帧到第几帧、能用 / 坏 / 没看过、为什么。只写量得出来的。
import type { NomiRenderClip, NomiRenderManifestV1 } from "./exportManifest";
import { filmGaps, isSoundTrack, shownClips, type FilmFinding, type FilmTextBox, type FrameRange } from "../shared/agentCapabilities/filmSheet";

/** 一段素材量出来的事实，帧号都是时间轴上的。没量到的截写在 `unmeasured`。 */
export type ClipFacts = {
  /** 整段画不出来的原因。 */
  lost?: string;
  /** 还是网页链接：没存到本机，看不了。 */
  webLink?: true;
  width?: number; height?: number;
  black?: FrameRange[]; white?: FrameRange[];
  /** 从这一帧起解不出画面。 */
  undecodable?: FrameRange;
  /** 素材到这一帧就放完了，后面停在末帧。 */
  heldFrom?: number;
  silent?: true;
  unmeasured?: FrameRange[];
};

type Verdict = FilmFinding["verdict"];
type Note = FrameRange & { verdict: Verdict; why: string };
const BAR_AREA_LIMIT = 0.1;
const EDGE_LIMIT = 0.01;
const WORST: Verdict[] = ["broken", "unchecked", "usable"];

/** 把一段切成若干截，每截一个结论：前面能用、末尾 1 秒坏，就是两行。 */
function rowsFor(span: FrameRange & { clipId?: string }, notes: Note[]): FilmFinding[] {
  const inside = notes.map((note) => ({ ...note, startFrame: Math.max(note.startFrame, span.startFrame), endFrame: Math.min(note.endFrame, span.endFrame) })).filter((note) => note.startFrame < note.endFrame);
  const cuts = [...new Set([span.startFrame, span.endFrame, ...inside.flatMap((note) => [note.startFrame, note.endFrame])])].sort((a, b) => a - b);
  return cuts.slice(1).map((endFrame, index) => {
    const startFrame = cuts[index];
    const here = inside.filter((note) => note.startFrame <= startFrame && note.endFrame >= endFrame);
    const why = here.map((note) => note.why).join("; ");
    const verdict = WORST.find((each) => here.some((note) => note.verdict === each)) ?? "usable";
    return { ...(span.clipId ? { clipId: span.clipId } : {}), startFrame, endFrame, verdict, ...(why ? { why } : {}) };
  });
}

/** 画幅不符留出来的边。横竖混着放很常见，所以算能用，只把数字说出来。 */
function framingNote(clip: NomiRenderClip, facts: ClipFacts, frame: { width: number; height: number }): Note[] {
  if (!facts.width || !facts.height) return [];
  const { fit = "contain", scale = 1 } = (clip.transform ?? {}) as { fit?: string; scale?: number };
  const pick = fit === "cover" ? Math.max : Math.min;
  const factor = pick(frame.width / facts.width, frame.height / facts.height) * scale;
  const filled = Math.min(1, (facts.width * factor) / frame.width) * Math.min(1, (facts.height * factor) / frame.height);
  if (1 - filled < BAR_AREA_LIMIT) return [];
  return [{ startFrame: clip.startFrame, endFrame: clip.endFrame, verdict: "usable", why: `${facts.width}x${facts.height} picture fills ${Math.round(filled * 100)}% of the ${frame.width}x${frame.height} frame, the rest is empty border` }];
}

export function filmFindings(input: { manifest: NomiRenderManifestV1; textBoxes: readonly FilmTextBox[]; range: FrameRange; facts: ReadonlyMap<string, ClipFacts> }): FilmFinding[] {
  const { manifest, range, facts } = input;
  const { fps, tracks } = manifest.timeline;
  const frame = manifest.profile;
  const seconds = (frames: number) => `${(frames / fps).toFixed(1)}s`;
  const long = (span: FrameRange) => seconds(span.endFrame - span.startFrame);
  const visible = (span: FrameRange) => ({ startFrame: Math.max(span.startFrame, range.startFrame), endFrame: Math.min(span.endFrame, range.endFrame) });

  const rowsOf = (clip: NomiRenderClip, sound: boolean): FilmFinding[] => {
    const known = facts.get(clip.id) ?? {};
    const note = (span: FrameRange, verdict: Verdict, why: string): Note => ({ startFrame: span.startFrame, endFrame: span.endFrame, verdict, why });
    return rowsFor({ clipId: clip.id, ...visible(clip) }, [
      ...(known.lost ? [note(clip, "broken", known.lost)] : []),
      ...(known.webLink ? [note(clip, "unchecked", "source is still a web link, not saved on this computer, so it was not looked at")] : []),
      ...(known.black ?? []).map((span) => note(span, "broken", `black picture for ${long(span)}`)),
      ...(known.white ?? []).map((span) => note(span, "broken", `white picture for ${long(span)}`)),
      ...(known.undecodable ? [note(known.undecodable, "broken", `source file cannot be decoded for the last ${long(known.undecodable)}`)] : []),
      ...(known.heldFrom !== undefined ? [note({ startFrame: known.heldFrom, endFrame: clip.endFrame }, "broken", `source ends ${seconds(clip.endFrame - known.heldFrom)} early, its last picture is held`)] : []),
      ...(known.silent ? [note(clip, "broken", "no sound for the whole clip")] : []),
      ...(sound && clip.audio?.muted ? [note(clip, "usable", "muted")] : []),
      ...(known.unmeasured ?? []).map((span) => note(span, "unchecked", "not measured yet")),
      ...(sound ? [] : framingNote(clip, known, frame)),
    ]);
  };
  const sounds = tracks.filter(isSoundTrack).flatMap((track) => track.clips).filter((clip) => clip.startFrame < range.endFrame && clip.endFrame > range.startFrame);
  const rows = [...shownClips(tracks, range).flatMap((clip) => rowsOf(clip, false)), ...sounds.flatMap((clip) => rowsOf(clip, true))];

  // 整屏标题卡盖着的空隙不算缺口。
  const titles = input.textBoxes.filter((text) => text.title).map((text): Note => ({ startFrame: text.startFrame, endFrame: text.endFrame, verdict: "usable", why: "title card on an empty picture" }));
  for (const gap of filmGaps(tracks, range)) {
    const between = [gap.before && `after ${gap.before}`, gap.after && `before ${gap.after}`].filter(Boolean).join(", ");
    // 片尾多出来的黑：说出是谁还没完，创作者才知道该收哪一段。
    const { durationFrames } = manifest.timeline;
    const outlasting = gap.before && gap.endFrame === durationFrames
      ? [...sounds, ...input.textBoxes.map((text) => ({ ...text, id: text.clipId }))].filter((each) => each.endFrame === durationFrames).map((each) => each.id) : [];
    const tail = outlasting.length ? `: the film ends in black because of ${outlasting.join(" and ")}, still running after the last picture` : "";
    rows.push(...rowsFor({ startFrame: gap.startFrame, endFrame: gap.endFrame }, titles)
      .map((row) => row.why ? row : { ...row, verdict: "broken" as const, why: `no picture for ${long(row)}${between ? `, ${between}` : ""}${tail}` }));
  }

  // 字幕只写出画的；看过几条由调用方另报个数。
  for (const text of input.textBoxes) {
    if (text.startFrame >= range.endFrame || text.endFrame <= range.startFrame) continue;
    const { left, top, width, height } = text.box;
    const over: Array<[string, number, number]> = [["left", -left, frame.width], ["top", -top, frame.height], ["right", left + width - frame.width, frame.width], ["bottom", top + height - frame.height, frame.height]];
    const out = over.filter(([, by, size]) => by > size * EDGE_LIMIT).map(([side, by]) => `${Math.round(by)}px past the ${side} edge`);
    if (out.length) rows.push({ clipId: text.clipId, ...visible(text), verdict: "broken", why: `text runs ${out.join(" and ")}` });
  }
  return rows.sort((left, right) => left.startFrame - right.startFrame || left.endFrame - right.endFrame);
}
