// canvas.read 里「分镜表（拆解表）」那一块——Agent 读到的行、列、勾选，**只有这一个投影**。
//
// 为什么要有它（用户 2026-10-18 拍板）：分镜表节点不再自带「生成选中镜头」按钮（那颗按钮背后藏着模型和提示词的选择），
// 而是让用户对 Agent 说「照这几镜复刻」。修复前 `projectNode` 只投文本节点的正文，分镜表只剩一个标题——
// Agent 根本看不到行，「镜 3」对它是一个不存在的东西。
//
// 读的是哪份真相：`electron/shared/canvas/shotTable.ts` 的 `readShotTable`（分镜表文档的跨进程 owner），不在这里另 parse 一遍。
// 谁消费它：`canvasRead.ts` 的 `projectNode`（canonical 结果 = MCP `nomi_read{target:"canvas"}` 原样返回的那份），
// 以及 `canvasReadCompact.ts` 的 `formatCanvasForAgent`（应用内 Agent 的 look_at_canvas 文本）。两条路读同一个 canonical 字段，
// 不许再长出第二个「把 meta.shotTable 变成模型读得懂的东西」的函数。
import { z } from "zod";
import { filmRhythm } from "../canvas/filmRhythm";
import { isDroppedShot, shotLearnedFrom, type RemadeNodeFacts } from "../canvas/remake";
import { deconstructionShotTableSchema, readShotTable, readShotTableFilm, type ShotTableDocument } from "../canvas/shotTable";
import { stripNomiErrorCode } from "../nomiErrorCodes";

/**
 * 上限与理由（canonical 投影；MCP 宿主拿到的就是它）。
 *
 * - `fieldCharacters` 400：读图腿让模型写的是「30–60 字的画面描述」和「一段可直接喂图片模型的提示词」
 *   （`electron/video/deconstructVideo.ts` 的 `buildShotAnalysisPrompt`），实际 100–300 字。400 能把一整段提示词原样带给
 *   Agent，又不让一格失控的长文（对白转写、用户粘贴）吃掉整张表的预算。
 * - `textCharacters` 20 000：一张表所有格子加起来的上限（≈ 7k token，128k 上下文的 6% 以内）。整张放不下时，没勾选的镜先去掉
 *   imagePrompt / motionPrompt 再放：那两段写的是「它长什么样」，镜头次序、每镜多长、谁说了什么才是照着拍时要学的，
 *   少一镜就断了骨架（161 秒的参考片切出 66 镜，从前只读得到前 50 镜左右）。还放不下的按「勾选的先、其余按表序」，明说没放。
 * - `rows` 121：切点上限 `MAX_CUTS` = 120，最长的表就是 121 行。
 * - `columns` 16：内置 6 列 + 用户自加的列；自定义列不设上限的话，列名本身就能撑爆。
 * - `selectedShots` 200：勾选的镜号是数字，便宜，但仍要封顶（分镜表文档本身不限行数）。
 */
export const SHOT_TABLE_READ_LIMITS = Object.freeze({
  rows: 121,
  columns: 16,
  fieldCharacters: 400,
  columnLabelCharacters: 60,
  textCharacters: 20_000,
  selectedShots: 200,
});

const identitySchema = z.string().trim().min(1);
const boundedText = (max: number) => z.string().max(max);

const shotTableReadColumnSchema = z.strictObject({
  columnId: identitySchema,
  /** 内置列 = 列 id（shotSize / motion / visual / dialogue / onScreenText / mood）；自定义列 = 用户起的名字。 */
  label: boundedText(SHOT_TABLE_READ_LIMITS.columnLabelCharacters),
  custom: z.literal(true).optional(),
});

const shotTableReadRowSchema = z.strictObject({
  rowId: identitySchema,
  /** 用户在表里看到的那个镜号（表的 `order`）。「镜 3」= shot 3。 */
  shot: z.number(),
  startSeconds: z.number().nonnegative(),
  endSeconds: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  /** 用户在表里勾了这一行。 */
  selected: z.literal(true).optional(),
  /** 可见列的非空格子，键是 `columns[].columnId`。 */
  cells: z.record(z.string(), boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters)),
  /** 读图腿照原片这一镜写的图片提示词：说的是原片长什么样，不是新片该长什么样。 */
  imagePrompt: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters).optional(),
  /** 运镜提示词——只在和 `motion` 列不同时给（两者同源，相同就不重复占预算）。 */
  motionPrompt: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters).optional(),
  /** 这一镜没读出来（读图失败）；原因在 failureReason。 */
  unread: z.literal(true).optional(),
  failureReason: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters).optional(),
});

const seconds = z.number().nonnegative();
/** 字段的意思见 `filmRhythm.ts`。 */
const rhythmSchema = z.strictObject({
  secondsPerShot: seconds,
  secondsPerShotByThird: z.tuple([seconds, seconds, seconds]),
  shotsInFirst3Seconds: z.int().nonnegative(),
  shotsInOpening: z.array(z.strictObject({ seconds, shots: z.int().nonnegative() })).max(3),
  spokenPerSecond: seconds.optional(),
  longestSilence: z.strictObject({ startSeconds: seconds, endSeconds: seconds }).optional(),
  shotsWithScreenText: z.int().nonnegative(),
});

export const canvasReadShotTableSchema = z.strictObject({
  /** 拆解的生命周期，词表 = 分镜表文档自己的那一份。 */
  status: deconstructionShotTableSchema.shape.source.shape.status,
  sourceNodeId: identitySchema,
  durationSeconds: z.number().nonnegative().optional(),
  /** 表顶上那句话（拆失败 / 半成的原因）。 */
  notice: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters).optional(),
  /** 拆解进行中那句更细的进度。 */
  progress: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters).optional(),
  columns: z.array(shotTableReadColumnSchema).max(SHOT_TABLE_READ_LIMITS.columns),
  /** 表里一共多少行（rows 可能因为上限没放全）。 */
  rowCount: z.int().nonnegative(),
  /** 从整张表算出来的节奏（不受 rows 放没放全影响）；还没拆出镜头就没有。 */
  rhythm: rhythmSchema.optional(),
  /** 表内原片解读。镜号从完整行表查，和技能里的通用搭法分开。 */
  film: z.object({
    hook: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters),
    partCount: z.number().int().nonnegative(),
    parts: z.array(z.object({
      firstShot: z.number().finite(), lastShot: z.number().finite(),
      title: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters),
      how: boundedText(SHOT_TABLE_READ_LIMITS.fieldCharacters),
    }).strict()).max(SHOT_TABLE_READ_LIMITS.rows),
  }).strict().optional(),
  /** 用户勾选的镜号，按表序。 */
  selectedShots: z.array(z.number()).max(SHOT_TABLE_READ_LIMITS.selectedShots),
  /** 照着这张表写的新镜头里，用户说「不拍了」的那几个节点。没有就缺席。 */
  droppedNodeIds: z.array(identitySchema).max(SHOT_TABLE_READ_LIMITS.selectedShots).optional(),
  rows: z.array(shotTableReadRowSchema).max(SHOT_TABLE_READ_LIMITS.rows),
  /** 有行没放进 rows，或有格子 / 列被截断。 */
  truncated: z.literal(true).optional(),
});

export type CanvasReadShotTable = z.infer<typeof canvasReadShotTableSchema>;
type ReadRow = CanvasReadShotTable["rows"][number];
type FactRow = ShotTableDocument["rows"][number];

function capText(value: string, max: number, flag: { cut: boolean }): string {
  if (value.length <= max) return value;
  flag.cut = true;
  return `${value.slice(0, max - 1)}…`;
}

function projectRow(row: FactRow, columns: readonly CanvasReadShotTable["columns"][number][], selected: boolean, prompts: boolean, flag: { cut: boolean }): { row: ReadRow; cost: number } {
  const max = SHOT_TABLE_READ_LIMITS.fieldCharacters;
  let cost = 0;
  const take = (value: string | undefined): string | undefined => {
    if (!value || !value.trim()) return undefined;
    const text = capText(value, max, flag);
    cost += text.length;
    return text;
  };
  const cells: Record<string, string> = {};
  for (const column of columns) {
    const text = take(row.cells[column.columnId]);
    if (text !== undefined) cells[column.columnId] = text;
  }
  const imagePrompt = prompts ? take(row.imagePrompt) : undefined;
  const motionPrompt = prompts && row.motionPrompt && row.motionPrompt !== row.cells.motion ? take(row.motionPrompt) : undefined;
  const failureReason = row.visionFailed && row.failureReason ? take(stripNomiErrorCode(row.failureReason)) : undefined;
  return {
    cost,
    row: {
      rowId: row.rowId,
      shot: row.order,
      startSeconds: row.startSeconds,
      endSeconds: row.endSeconds,
      durationSeconds: row.durationSeconds,
      ...(selected ? { selected: true as const } : {}),
      cells,
      ...(imagePrompt !== undefined ? { imagePrompt } : {}),
      ...(motionPrompt !== undefined ? { motionPrompt } : {}),
      ...(row.visionFailed ? { unread: true as const } : {}),
      ...(failureReason !== undefined ? { failureReason } : {}),
    },
  };
}

/**
 * 分镜表节点的 meta → Agent 读到的那一块。读不出表（老格式 / 坏数据）→ undefined：分镜表那一侧 fail closed，
 * 这里不猜（`readShotTable` 失败的表在界面上也是「表找不到」）。
 */
export function projectShotTableForAgent(meta: unknown, tableNodeId = "", canvas: readonly RemadeNodeFacts[] = []): CanvasReadShotTable | undefined {
  const table = readShotTable(meta);
  if (!table) return undefined;
  const flag = { cut: false };
  const limits = SHOT_TABLE_READ_LIMITS;

  const visible = table.columns.filter((column) => column.visible).slice().sort((a, b) => a.order - b.order);
  if (visible.length > limits.columns) flag.cut = true;
  const columns = visible.slice(0, limits.columns).map((column) => ({
    columnId: column.columnId,
    label: column.kind === "custom" ? capText(column.labelKey, limits.columnLabelCharacters, flag) : column.columnId,
    ...(column.kind === "custom" ? { custom: true as const } : {}),
  }));

  // 勾选只认还在表里的行（界面同一条判据：ShotTableNode 的 selectedIds）。
  const selectedIds = new Set(table.view.selectedRowIds);
  const isSelected = (row: FactRow) => selectedIds.has(row.rowId);
  const selectedRows = table.rows.filter(isSelected);
  if (selectedRows.length > limits.selectedShots) flag.cut = true;

  // 整张带着提示词放不下：没勾选的镜先不带（见 SHOT_TABLE_READ_LIMITS 的 textCharacters）。
  const whole = table.rows.slice(0, limits.rows).reduce((sum, row) => sum + projectRow(row, columns, isSelected(row), true, { cut: false }).cost, 0);
  const notes = readShotTableFilm(meta, table);
  const hook = notes && capText(notes.hook, limits.fieldCharacters, flag);
  const partCost = notes?.parts.reduce((sum, part) => sum + part.title.length + part.how.length, 0) ?? 0;
  const lean = whole + (hook?.length ?? 0) + partCost > limits.textCharacters;
  if (lean) flag.cut = true;

  // 勾选的镜先放，整片只预留一句。先保逐镜内容，再用余量放完整的段。
  const admitted = new Map<string, ReadRow>();
  let budget = limits.textCharacters;
  const admit = (rows: FactRow[], selected: boolean) => {
    for (const row of rows) {
      if (admitted.size >= limits.rows) break;
      const projected = projectRow(row, columns, selected, !lean || selected, flag);
      if (projected.cost > budget) return false;
      budget -= projected.cost;
      admitted.set(row.rowId, projected.row);
    }
    return true;
  };
  const allSelected = admit(selectedRows, true);
  let film: CanvasReadShotTable["film"];
  if (notes && hook && hook.length <= budget) {
    film = { hook, partCount: notes.parts.length, parts: [] };
    budget -= hook.length;
  }
  // 勾选的全放下了才轮到没勾选的：短的不插进放不下的勾选镜前面。
  if (allSelected) admit(table.rows.filter((row) => !isSelected(row)), false);
  if (admitted.size < table.rows.length) flag.cut = true;

  if (notes && film) {
    const numbers = new Map(table.rows.map(row => [row.rowId, row.order]));
    for (const part of notes.parts) {
      const firstShot = numbers.get(part.firstRowId);
      const lastShot = numbers.get(part.lastRowId);
      if (firstShot === undefined || lastShot === undefined || film.parts.length >= limits.rows) break;
      const title = capText(part.title, limits.fieldCharacters, flag);
      const how = capText(part.how, limits.fieldCharacters, flag);
      if (title.length + how.length > budget) break;
      budget -= title.length + how.length;
      film.parts.push({ firstShot, lastShot, title, how });
    }
  }
  if (notes && film?.parts.length !== notes.parts.length) flag.cut = true;

  const nodeById = (id: string) => canvas.find((node) => node.id === id);
  const dropped = canvas.filter((node) => shotLearnedFrom(node.meta)?.tableNodeId === tableNodeId && isDroppedShot(node, nodeById)).map((node) => node.id);

  const source = table.source;
  const rhythm = filmRhythm(table.rows);
  const notice = source.errorMessage?.trim() ? capText(stripNomiErrorCode(source.errorMessage), limits.fieldCharacters, flag) : undefined;
  const progress = source.status === "running" && source.progressDetail?.trim()
    ? capText(source.progressDetail, limits.fieldCharacters, flag) : undefined;

  return {
    status: source.status,
    sourceNodeId: source.sourceNodeId,
    ...(source.durationSeconds !== undefined ? { durationSeconds: source.durationSeconds } : {}),
    ...(notice !== undefined ? { notice } : {}),
    ...(progress !== undefined ? { progress } : {}),
    columns,
    rowCount: table.rows.length,
    ...(rhythm ? { rhythm } : {}),
    ...(film ? { film } : {}),
    selectedShots: selectedRows.slice(0, limits.selectedShots).map((row) => row.order),
    ...(dropped.length ? { droppedNodeIds: dropped.slice(0, limits.selectedShots) } : {}),
    rows: table.rows.flatMap((row) => admitted.get(row.rowId) ?? []),
    ...(flag.cut ? { truncated: true as const } : {}),
  };
}

// ── 应用内 Agent 的紧凑文本（look_at_canvas）：同一份 canonical 字段的另一种排版，不另读 meta。──

/** 一张表在 look_at_canvas 文本里最多占多少字（整份画布文本上限 12 000，见 `canvasReadCompact.ts`）。 */
export const SHOT_TABLE_COMPACT_CHARACTERS = 8_000;

const STATUS_WORDS: Record<CanvasReadShotTable["status"], string> = {
  idle: "还没拆", running: "拆解中", ready: "已拆完", failed: "拆解失败", interrupted: "拆解中断", cancelled: "拆解已取消",
};

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function shotRanges(shots: readonly number[]): string {
  const sorted = [...shots].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const start = sorted[index];
    let end = start;
    while (index + 1 < sorted.length && sorted[index + 1] === end + 1) end = sorted[++index];
    parts.push(end === start ? `镜 ${start}` : `镜 ${start}–${end}`);
  }
  return parts.join(", ");
}

/** 勾选的镜放不下时，留下的那一格最多这么长。 */
const LEAN_FIELD_CHARACTERS = 200;
/** full = 有什么给什么；cells = 不带两段提示词；数字 = 保留画面、对白和镜头用途，每格最多这么多字。没勾选的镜从左往右试，全表同一档。 */
type RowDetail = "full" | "cells" | 60 | 40 | 24;
const ROW_DETAILS: readonly RowDetail[] = ["full", "cells", 60, 40, 24];

function clippedFields(fields: ReadonlyArray<readonly [string, string | undefined]>, max: number): string[] {
  return fields.flatMap(([key, text]) => {
    const value = oneLine(text ?? "");
    return value ? [`${key}: ${value.length > max ? `${value.slice(0, max - 1)}…` : value}`] : [];
  });
}

/** 每一行都有的开头：镜号、起止秒、勾没勾、读没读出来。 */
function rowHead(row: ReadRow): string[] {
  return [
    `镜 ${row.shot} (${row.rowId}) ${row.startSeconds}–${row.endSeconds}s`,
    ...(row.selected ? ["已勾选"] : []),
    ...(row.unread ? [`没读出${row.failureReason ? `（${oneLine(row.failureReason)}）` : ""}`] : []),
  ];
}

/** 勾选的镜整行放不下时留的那一行：照着这一镜拍最要紧的一段。 */
function leanSelectedLine(row: ReadRow): string {
  const look = row.imagePrompt ? ["imagePrompt", row.imagePrompt] as const : ["visual", row.cells.visual] as const;
  // 有「这一镜的作用」就两样都带，各一半长度。
  const picked = row.cells.purpose ? [["purpose", row.cells.purpose] as const, look] : [look];
  return [...rowHead(row), ...clippedFields(picked, LEAN_FIELD_CHARACTERS / picked.length), "其余格子略"].join(" · ");
}

function rowLine(row: ReadRow, labels: ReadonlyMap<string, string>, detail: RowDetail): string {
  if (typeof detail === "number") return [...rowHead(row), ...clippedFields([
    ["visual", row.cells.visual], ["dialogue", row.cells.dialogue], ["purpose", row.cells.purpose],
  ], detail)].join(" · ");
  return [
    ...rowHead(row),
    ...Object.entries(row.cells).map(([columnId, value]) => `${labels.get(columnId) ?? columnId}: ${oneLine(value)}`),
    ...(detail === "full" && row.imagePrompt ? [`imagePrompt: ${oneLine(row.imagePrompt)}`] : []),
    ...(detail === "full" && row.motionPrompt ? [`motionPrompt: ${oneLine(row.motionPrompt)}`] : []),
  ].join(" · ");
}

function rhythmLine(rhythm: NonNullable<CanvasReadShotTable["rhythm"]>, table: CanvasReadShotTable): string {
  const [opening, middle, ending] = rhythm.secondsPerShotByThird;
  return [
    `节奏: ${table.durationSeconds !== undefined ? `全长 ${table.durationSeconds} 秒，` : ""}平均 ${rhythm.secondsPerShot} 秒换一镜（开头 ${opening}、中间 ${middle}、结尾 ${ending}），${[{ seconds: 3, shots: rhythm.shotsInFirst3Seconds }, ...rhythm.shotsInOpening].map(({ seconds, shots }) => `前 ${seconds} 秒 ${shots} 镜`).join("、")}`,
    rhythm.spokenPerSecond !== undefined ? `说话每秒 ${rhythm.spokenPerSecond} 个字` : "表里没有对白",
    ...(rhythm.longestSilence ? [`最长一段没人说话在 ${rhythm.longestSilence.startSeconds}–${rhythm.longestSilence.endSeconds}s`] : []),
    `${rhythm.shotsWithScreenText} 镜屏幕上有字`,
  ].join("；");
}

/** 照着一条片子拍新的，学什么、不拿什么。只有这一处说，工具说明和技能都不再各写一遍。 */
const HOW_TO_LEARN_FROM_IT = "镜号就是用户在表里看到的编号。照着它拍新片时，学镜头次序、每镜多长、每一镜的景别和机位、它把那句话演成了什么动作、话怎么一步步递进、产品第几镜才出来；"
  + "人、场景、台词、牌子、商标、功效说法都换成用户自己的，不把它的 imagePrompt 当起草提示词。用户只说复刻哪几镜、没给自己的东西，才以那一镜的 imagePrompt（没有就用 visual）起草。产品第几秒出来，看它第一次出现在哪一镜的 visual 里，用那一镜的起始秒。";

/**
 * 一张分镜表的紧凑文本，长度 ≤ maxCharacters。勾选的行先占预算，其余按表序；没放下的镜号明着列出来，
 * 并告诉模型怎么拿到它们（让用户勾选——勾选的行永远先放）。
 */
export function formatShotTableForAgent(input: { id: string; title: string; table: CanvasReadShotTable }, maxCharacters: number): string {
  const { table } = input;
  const labels = new Map(table.columns.map((column) => [column.columnId, column.custom ? `${column.label}(自定义列)` : column.label]));
  const header = [
    `分镜表「${oneLine(input.title).slice(0, 80)}」(${input.id})`,
    STATUS_WORDS[table.status],
    `共 ${table.rowCount} 镜`,
    `用户勾选: ${table.selectedShots.length ? shotRanges(table.selectedShots) : "无"}`,
    `列: ${table.columns.map((column) => labels.get(column.columnId)).join(", ") || "无"}`,
  ].join(" · ");
  const lines = [header];
  if (table.notice) lines.push(`表顶提示: ${oneLine(table.notice)}`);
  if (table.progress) lines.push(`进度: ${oneLine(table.progress)}`);
  if (table.rhythm) lines.push(rhythmLine(table.rhythm, table));
  if (table.droppedNodeIds) lines.push(`用户划掉、不拍的新镜头: ${table.droppedNodeIds.join(", ")}（别再请他生成；要不要找回由他在表里点）`);
  if (table.rows.length) lines.push(HOW_TO_LEARN_FROM_IT);

  const omittedNote = (shots: readonly number[]) => `…未列出 ${shots.length} 镜: ${shotRanges(shots)}（要读它们：请用户在表里勾选，勾选的镜永远先列出）`;
  const beyondCap = table.rowCount - table.rows.length;
  const beyondNote = `…另有 ${beyondCap} 镜超出读取上限没有列出（同样请用户勾选）`;
  const fixed = lines.join("\n");
  // 预留「未列出」那两行的最坏长度，保证它们永远写得下。
  const reserve = omittedNote(table.rows.map((row) => row.shot)).length + 1 + (beyondCap > 0 ? beyondNote.length + 1 : 0);
  let budget = maxCharacters - fixed.length - reserve;
  const kept = new Map<string, string>();
  const keep = (row: ReadRow, line: string): boolean => {
    if (line.length + 1 > budget) return false;
    budget -= line.length + 1;
    kept.set(row.rowId, line);
    return true;
  };
  // 勾选的镜一行一行给到最全，放不下才精简；宁可每镜少说几格，也别让勾选的镜整行消失。
  for (const row of table.rows.filter((row) => row.selected)) {
    if (!keep(row, rowLine(row, labels, "full")) && !keep(row, leanSelectedLine(row))) break;
  }
  // 没勾选的镜同一个详略：整张放得下就全给，放不下先一起去掉提示词，再一起精简。各行各退的话，开头写得细、后半截只剩镜号，
  // 照着拍时最要紧的转折和产品出场恰好在后半截。
  const others = table.rows.filter((row) => !row.selected);
  const summary: string[] = [];
  if (table.film) {
    const { hook, partCount, parts } = table.film;
    const opening = `原片看点: ${oneLine(hook)}（共 ${partCount} 段）`;
    if (opening.length + 1 <= budget) {
      summary.push(opening);
      budget -= opening.length + 1;
      const minimum = others.reduce((sum, row) => sum + rowLine(row, labels, 24).length + 1, 0);
      for (const part of parts) {
        const range = part.firstShot === part.lastShot ? String(part.firstShot) : `${part.firstShot}–${part.lastShot}`;
        const line = `分段 · 镜 ${range} · ${oneLine(part.title)} · ${oneLine(part.how)}`;
        if (line.length + 1 > budget - minimum) break;
        summary.push(line);
        budget -= line.length + 1;
      }
    }
  }
  const detail = ROW_DETAILS.find((level) =>
    others.reduce((sum, row) => sum + rowLine(row, labels, level).length + 1, 0) <= budget) ?? 24;
  for (const row of others) if (!keep(row, rowLine(row, labels, detail))) break;
  const out = [fixed, ...summary, ...table.rows.flatMap((row) => kept.get(row.rowId) ?? [])];
  const omitted = table.rows.filter((row) => !kept.has(row.rowId)).map((row) => row.shot);
  if (omitted.length) out.push(omittedNote(omitted));
  if (beyondCap > 0) out.push(beyondNote);
  const text = out.join("\n");
  return text.length <= maxCharacters ? text : `${text.slice(0, Math.max(0, maxCharacters - 1))}…`;
}
