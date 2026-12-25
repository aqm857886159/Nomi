// 看成片：Agent 拿到的联系表和逐段结果。类型、挑哪几格、版面尺寸都只在这里定；
// 渲染层据此备字幕图和帧号，主进程据此画，两边不各算一遍。
import { z } from "zod";

const frameSchema = z.number().int().nonnegative();

/** 一截时间的结论。缺口没有片段编号；`unchecked` = 没看过，不等于没问题。 */
export const filmFindingSchema = z.object({
  clipId: z.string().min(1).optional(),
  startFrame: frameSchema,
  endFrame: frameSchema,
  verdict: z.enum(["usable", "broken", "unchecked"]),
  why: z.string().min(1).optional(),
}).strict();
export type FilmFinding = z.infer<typeof filmFindingSchema>;

export const filmCellSchema = z.object({ frame: frameSchema, clipId: z.string().min(1).optional() }).strict();
export type FilmCell = z.infer<typeof filmCellSchema>;
/** 图上的一格。这一帧要用的段里有画不出来的，整格留空，`notSeen` 说是哪几段：缺一层的画面不给看。 */
const drawnCellSchema = filmCellSchema.extend({ notSeen: z.string().min(1).optional() }).strict();
export type DrawnCell = z.infer<typeof drawnCellSchema>;

export const FILM_IMAGE_MAX_BASE64 = 512 * 1024;
const pictureFields = {
  given: z.literal(true),
  width: z.number().int().positive().max(1536),
  height: z.number().int().positive().max(1536),
  cells: z.array(drawnCellSchema).min(1),
};
const noPictureSchema = z.object({ given: z.literal(false), why: z.string().min(1) }).strict();
/** 模型读到的那一份：图另外给，这里只说图上有哪几格；没给图就只有一句为什么，写不出格子。 */
export const filmPictureSchema = z.discriminatedUnion("given", [z.object(pictureFields).strict(), noPictureSchema]);
/** 带着图的那一份，在渲染层和主进程之间走。 */
export const drawnPictureSchema = z.discriminatedUnion("given", [
  z.object({
    ...pictureFields,
    image: z.object({ type: z.literal("image"), mimeType: z.literal("image/jpeg"), data: z.string().max(FILM_IMAGE_MAX_BASE64).startsWith("/9j/").base64() }).strict(),
  }).strict(),
  noPictureSchema,
]);
export type DrawnPicture = z.infer<typeof drawnPictureSchema>;

/** 没给图：说清为什么，并且画面好不好看一律算没看过。 */
export const noPicture = (why: string) => ({ given: false as const, why: `${why} Nobody has seen how the film looks, so do not say you looked at it: only the findings were measured.` });

const MOST_FINDINGS = 120;
/** 片子太长时先留坏的和没看过的，再留有话要说的；少给了几行要说出来。 */
export function boundFindings(findings: readonly FilmFinding[]): { findings: FilmFinding[]; findingsOmitted: number } {
  const weight = (row: FilmFinding) => row.verdict === "broken" ? 0 : row.verdict === "unchecked" ? 1 : row.why ? 2 : 3;
  const kept = new Set([...findings].sort((left, right) => weight(left) - weight(right)).slice(0, MOST_FINDINGS));
  return { findings: findings.filter((row) => kept.has(row)), findingsOmitted: findings.length - kept.size };
}

export type FrameRange = { startFrame: number; endFrame: number };
/** 一条字幕画出来的框，单位是成片像素。 */
export type FilmTextBox = z.infer<typeof textBoxSchema>;

type FilmTrack = { kind?: string; type?: string; clips: Array<FrameRange & { id: string }> };

export const isSoundTrack = (track: { kind?: string; type?: string }): boolean => (track.kind ?? track.type) === "audio";

/** 这一截里露面的画面段，按出场先后排。 */
export function shownClips<Clip extends FrameRange>(tracks: ReadonlyArray<{ kind?: string; type?: string; clips: Clip[] }>, range: FrameRange): Clip[] {
  return tracks.filter((track) => !isSoundTrack(track)).flatMap((track) => track.clips)
    .filter((clip) => clip.startFrame < range.endFrame && clip.endFrame > range.startFrame)
    .sort((left, right) => left.startFrame - right.startFrame);
}

/** 一段画面都没有的地方，带前后两段的编号。 */
export function filmGaps(tracks: readonly FilmTrack[], range: FrameRange): Array<FrameRange & { before?: string; after?: string }> {
  const gaps: Array<FrameRange & { before?: string; after?: string }> = [];
  let covered = range.startFrame;
  let before: string | undefined;
  for (const clip of shownClips(tracks, range)) {
    if (clip.startFrame > covered) gaps.push({ startFrame: covered, endFrame: clip.startFrame, before, after: clip.id });
    if (clip.endFrame > covered) { covered = clip.endFrame; before = clip.id; }
  }
  if (covered < range.endFrame) gaps.push({ startFrame: covered, endFrame: range.endFrame, before });
  return gaps;
}

const FEW_CELLS = 6;
const MOST_CELLS = 12;

/** 每一段平均切几份，每份取最后一帧，所以每段的结尾一定看得到。段比格子多时均匀地挑。 */
export function pickFilmCells(tracks: readonly FilmTrack[], range: FrameRange): FilmCell[] {
  const cell = (frame: number, clipId?: string): FilmCell => ({ frame, ...(clipId ? { clipId } : {}) });
  const spans = [...shownClips(tracks, range).map((clip) => ({ clipId: clip.id as string | undefined, startFrame: Math.max(clip.startFrame, range.startFrame), endFrame: Math.min(clip.endFrame, range.endFrame) })),
    ...filmGaps(tracks, range).map(({ startFrame, endFrame }) => ({ clipId: undefined, startFrame, endFrame }))].sort((left, right) => left.startFrame - right.startFrame);
  const count = Math.min(MOST_CELLS, Math.max(FEW_CELLS, spans.length));
  if (spans.length >= count) return Array.from({ length: count }, (_, index) => spans[Math.floor(((index + 1) * spans.length) / count) - 1]).map((span) => cell(span.endFrame - 1, span.clipId));
  const lengths = spans.map((span) => span.endFrame - span.startFrame);
  const parts = spans.map(() => 0);
  // 一格一格轮着发；短得没有那么多帧的段，把格子让给别的段。
  for (let left = count; left > 0 && parts.some((part, index) => part < lengths[index]);) {
    parts.forEach((part, index) => { if (left > 0 && part < lengths[index]) { parts[index] += 1; left -= 1; } });
  }
  return spans.flatMap((span, index) => Array.from({ length: parts[index] }, (_, part) => cell(span.startFrame + Math.floor(((part + 1) * lengths[index]) / parts[index]) - 1, span.clipId)));
}

const LONG_EDGE = 1536;
/** 每格下面留一条写帧号，不压在画面上。 */
export const FILM_LABEL_HEIGHT = 22;
const GUTTER = 8;

/** 格子越少，每格越大：想看清一处，把范围收窄就行。 */
export function filmSheetLayout(frame: { width: number; height: number }, count: number) {
  const columns = Math.min(count, frame.height > frame.width ? 6 : count <= FEW_CELLS ? 3 : 4);
  const rows = Math.ceil(count / columns);
  const widest = (LONG_EDGE - GUTTER * (columns + 1)) / columns;
  const tallest = (LONG_EDGE - GUTTER * (rows + 1)) / rows - FILM_LABEL_HEIGHT;
  const cellWidth = Math.floor(Math.min(widest, (tallest * frame.width) / frame.height, frame.width) / 2) * 2;
  const cellHeight = Math.floor((cellWidth * frame.height) / frame.width / 2) * 2;
  return {
    columns, rows, gutter: GUTTER, cellWidth, cellHeight,
    width: columns * cellWidth + GUTTER * (columns + 1),
    height: rows * (cellHeight + FILM_LABEL_HEIGHT) + GUTTER * (rows + 1),
    /** 第几格的左上角。 */
    at: (index: number) => ({ left: GUTTER + (index % columns) * (cellWidth + GUTTER), top: GUTTER + Math.floor(index / columns) * (cellHeight + FILM_LABEL_HEIGHT + GUTTER) }),
  };
}

const textBoxSchema = z.object({
  clipId: z.string().min(1), title: z.boolean(), startFrame: frameSchema, endFrame: frameSchema,
  box: z.object({ left: z.number(), top: z.number(), width: z.number(), height: z.number() }).strict(),
}).strict();

/** 渲染层交给主进程的料：和导出同一份清单，加上全部字幕的框和帧号层。 */
export const filmSheetRequestSchema = z.object({
  requestId: z.string().min(1).max(100),
  projectId: z.string().min(1),
  /** `buildRenderManifestRequest` 的结果；字幕图放在它的 `textOverlays` 里，和导出同一个字段，只带这几格露面的。 */
  manifest: z.unknown(),
  startFrame: frameSchema,
  endFrame: frameSchema,
  cells: z.array(filmCellSchema).min(1).max(MOST_CELLS),
  textBoxes: z.array(textBoxSchema),
  /** 整张联系表大小的透明 PNG，只有帧号。 */
  labelsPngBase64: z.string().min(1),
}).strict();
export type FilmSheetRequest = z.infer<typeof filmSheetRequestSchema>;
/** `unfinished`：没量完时的一句话，说清还差几段、怎么补完。量完了就没有这一项。 */
export type FilmSheetReply = { picture: DrawnPicture; findings: FilmFinding[]; unfinished?: string };
