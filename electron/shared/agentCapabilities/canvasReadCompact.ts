import { stamp, type Evidence, type Observation } from './seenWrite'
import type { CanvasReadResult } from "./canvasRead";
import type { CanvasResultSubject } from "../agentContextSnapshot";
import { parsePromptSegments } from "../storyboard/promptMentions";
import { SHOT_TABLE_COMPACT_CHARACTERS, formatShotTableForAgent } from "./canvasReadShotTable";

export const MAX_CANVAS_PROMPT_CHARACTERS = 12_000;
const NODE_SUMMARY_BUDGET = 7_500;
const EDGE_SUMMARY_BUDGET = 1_800;

const compactHead = (text: string, max: number): string => {
  let compact = "";
  let pendingSpace = false;
  for (const character of text) {
    if (/\s/.test(character)) {
      if (compact) pendingSpace = true;
      continue;
    }
    const addition = `${pendingSpace ? " " : ""}${character}`;
    if (compact.length + addition.length > max) {
      return `${compact}${addition.slice(0, max - compact.length)}…`;
    }
    compact += addition;
    pendingSpace = false;
  }
  return compact;
};

function boundedJoin<T>(
  values: readonly T[],
  maxCharacters: number,
  separator: string,
  format: (value: T) => string,
): { text: string; truncated: boolean; listed: number } {
  let text = "";
  let listed = 0;
  for (const value of values) {
    const formatted = format(value);
    const addition = text ? `${separator}${formatted}` : formatted;
    if (text.length + addition.length <= maxCharacters) {
      text += addition;
      listed += 1;
      continue;
    }
    const marker = text ? `${separator}…` : "…";
    text = text.length + marker.length <= maxCharacters
      ? `${text}${marker}`
      : `${text.slice(0, Math.max(0, maxCharacters - 1)).trimEnd()}…`;
    return { text, truncated: true, listed };
  }
  return { text, truncated: false, listed };
}

/**
 * 给模型看的选区的账：总数 = 节点行里标了「选中」的行数 + 没列出的行数，永远写在文本里。
 */
type CanvasSelectionAccount = Readonly<{ total: number; listed: number; omitted: number }>;

function selectionLine(account: CanvasSelectionAccount): string {
  if (account.total === 0) return "当前选中: 无";
  if (account.omitted === 0) return `当前选中 ${account.total} 个（节点行里标了「选中」）`;
  return `当前选中 ${account.total} 个，只列出了其中 ${account.listed} 个；没列出的不要猜，请让用户缩小选区`;
}

function createPromptWriter(maxCharacters: number) {
  const parts: string[] = [];
  let length = 0;
  const appendLine = (line: string): boolean => {
    const separatorLength = parts.length ? 1 : 0;
    if (length + separatorLength + line.length > maxCharacters) return false;
    parts.push(line);
    length += separatorLength + line.length;
    return true;
  };
  const appendRemaining = (text: string, reserve = 0): boolean => {
    const separatorLength = parts.length ? 1 : 0;
    const available = maxCharacters - length - separatorLength - reserve;
    if (available <= 0) return true;
    const truncated = text.length > available;
    const value = truncated
      ? `${text.slice(0, Math.max(0, available - 1)).trimEnd()}…`
      : text;
    parts.push(value);
    length += separatorLength + value.length;
    return truncated;
  };
  return {
    appendLine,
    appendRemaining,
    remaining: () => maxCharacters - length,
    text: () => parts.join("\n"),
  };
}

/** 紧凑文本，加上它对选区做的账（让调用方 / 测试读事实，而不是反过来解析排版）。 */
type CanvasAgentProjection = Readonly<{ text: string; selection: CanvasSelectionAccount; observed?: Observation }>;

/** 渲染层现算的实时约价（与按钮同一个出口）：分镜方案逐镜/合计，以及画布各生成卡的约价。 */
export type AgentPricedAnchor = Readonly<{ id: string; kind: string; name: string; cost?: string }>;
export type AgentPricedShot = Readonly<{
  index: number;
  shotId: string;
  title?: string;
  prompt: string;
  durationSec?: number;
  aspect?: string;
  model?: string;
  cost?: string;
  /** 这一行自己存着的格子（`fieldsOf`）。上面的 `aspect` / `model` 是印给助手的写法，记「看过」要记存着的那个。 */
  stored?: Readonly<Record<string, unknown>>;
}>;
export type AgentPricedStoryboard = Readonly<{
  designId: string;
  documentId: string;
  title: string;
  aspectRatio?: string;
  anchors: readonly AgentPricedAnchor[];
  shots: readonly AgentPricedShot[];
  totalCost?: string;
  unknownCount?: number;
  allUnknown?: boolean;
}>;
export type AgentPricedOverview = Readonly<{
  storyboards: readonly AgentPricedStoryboard[];
  canvasCosts?: Readonly<Record<string, string>>;
  /** 哪张画布卡是哪一镜的主卡（首帧图、变体、同一镜的复制卡不在内），和那一行此刻的词。 */
  canvasShots?: Readonly<Record<string, Readonly<{ documentId: string; designId: string; shotId: string; rowPrompt: string }>>>;
}>;

const EMPTY_SELECTION: CanvasSelectionAccount = Object.freeze({ total: 0, listed: 0, omitted: 0 });

export function canvasBody(id: string, text: string, partial = false): Evidence {
  return { target: ['canvas', id], field: 'body', stamp: stamp(text || undefined), coverage: partial ? 'partial' : 'full' }
}

const shotCell = (documentId: string, designId: string, shotId: string, field: string, value: unknown): Evidence =>
  ({ target: ['shot', documentId, designId, shotId], field, stamp: stamp(value), coverage: 'full' })

/**
 * 画布卡上的词记在它那一镜名下（改稿核的就是这一格）。只有整句印出来的地方调它；
 * 卡上的词和那一行不一样时不算看过这一格，写之前照旧先给它看那一行。
 */
function cardWords(node: CanvasCard, priced?: AgentPricedOverview | null): Evidence[] {
  const at = priced?.canvasShots?.[node.id]
  return at && node.prompt === at.rowPrompt ? [shotCell(at.documentId, at.designId, at.shotId, 'prompt', node.prompt)] : []
}

/** 方案清单的一行印给了它哪几格。词印短了的那一格不算。 */
function listedCells({ documentId, designId }: AgentPricedStoryboard, shot: AgentPricedShot, wholePrompt: boolean): Evidence[] {
  const stored = shot.stored ?? {}
  const cells: [string, unknown][] = [
    ['prompt', wholePrompt ? shot.prompt : undefined],
    ['durationSec', shot.durationSec],
    // 行上没写画幅时印的是整片默认，那不是这一行的格子。
    ['params.aspect_ratio', shot.aspect && stored['params.aspect_ratio'] === shot.aspect ? shot.aspect : undefined],
    ['modelKey', shot.model ? stored.modelKey : undefined],
    ['modelVendor', shot.model ? stored.modelVendor : undefined],
  ]
  return cells.filter(([, value]) => value !== undefined)
    .map(([field, value]) => shotCell(documentId, designId, shot.shotId, field, value))
}

export function selectedBodiesForAgent(result: CanvasReadResult, ids: ReadonlySet<string>) {
  const selectedText: Record<string, string> = Object.create(null)
  const fields: Evidence[] = []
  let text = ''
  for (const node of result.nodes) {
    if (node.kind !== 'text' || !ids.has(node.id) || !node.text || node.textTruncated) continue
    selectedText[node.id] = node.text
    const next = JSON.stringify({ selectedText })
    if (next.length > MAX_CANVAS_PROMPT_CHARACTERS) break
    fields.push(canvasBody(node.id, node.text))
    text = next
  }
  return { text, fields }
}

type CanvasCard = CanvasReadResult["nodes"][number];

function formatDirectorSummary(director: NonNullable<CanvasCard["director"]>): string {
  if (director.manualStage) return " | 3D-BOX manual-stage (create new with stage_scene)";
  const shots = boundedJoin(director.shots ?? [], 120, ",", (name) => compactHead(name, 40)).text;
  const actors = boundedJoin(director.actors ?? [], 80, ",", (name) => compactHead(name, 40)).text;
  const setPieces = director.setPieces?.length ? ` setPieces=${boundedJoin(director.setPieces, 60, ",", (name) => compactHead(name, 40)).text}` : "";
  const hand = director.handAdjusted ? " handAdjusted" : "";
  const target = director.previewTargetNodeId ? `→${compactHead(director.previewTargetNodeId, 120)}` : "";
  const asset = director.previewAssetId ? ` previewAssetId=${compactHead(director.previewAssetId, 120)}` : "";
  return ` | 3D-BOX revision=${director.revision ?? ""} shots=${shots} actors=${actors}${setPieces}${hand} issues=${director.issueCount ?? 0} preview=${director.preview ?? "none"}${target}${asset}`;
}

/** 一张卡的身份行；`words` 是提示词和正文那一格，总表放摘要，点名读时整句另起一段。 */
function cardLine(node: CanvasCard, selected: boolean, words: string, sent?: CanvasResultSubject["canvasResult"], cost?: string): string {
  const storyboardDesignId = (node as unknown as { meta?: { storyboardDesignId?: unknown } }).meta?.storyboardDesignId;
  const flags = [
    selected ? "选中" : null,
    node.hasResult ? "已有结果" : null,
    node.status !== "idle" && node.status !== "success" ? node.status : null,
  ].filter(Boolean);
  const role = node.shotRole === "first_frame" ? "首帧图" : node.shotRole === "video" ? "视频" : "";
  // 分镜镜头只说分镜号（node.shotLabel，已含「首帧图」）；其余节点没有镜号，只有角色（首帧图 / 视频）。
  const shotLabel = node.shotLabel ?? role;
  const owners = boundedJoin(node.shotOwnerNodeIds ?? [], 260, ", ", (id) => compactHead(id, 120)).text;
  const resultIds = boundedJoin(node.resultIds ?? [], 260, ", ", (id) => compactHead(id, 120)).text;
  return [
    `- ${compactHead(node.id, 120)} | ${compactHead(node.kind, 40)}`,
    shotLabel ? ` | ${shotLabel}` : "",
    owners ? ` | shotOwnerNodeIds: ${owners}` : "",
    typeof storyboardDesignId === "string" && storyboardDesignId.trim() ? ` | storyboard:${storyboardDesignId.trim()}` : "",
    ` | ${compactHead(node.title, 80)}`,
    flags.length ? ` | ${flags.join(",")}` : "",
    cost ? ` | cost=${cost}` : "",
    sent ? ` | canvasResult: ${JSON.stringify(sent)}` : "",
    words,
    node.boxedArea ? ` | 他在图上框了一块 boxedArea: ${JSON.stringify(node.boxedArea.box)}${node.boxedArea.change ? `，写了「${compactHead(node.boxedArea.change, 200)}」` : "，还没写要改成什么"}` : "",
    node.currentResultId ? ` | currentResultId: ${compactHead(node.currentResultId, 120)}` : "",
    resultIds && resultIds !== node.currentResultId ? ` | resultIds: ${resultIds}` : "",
    node.operationId ? ` | operationId: ${compactHead(node.operationId, 120)}` : "",
    node.shotId ? ` | shotId: ${compactHead(node.shotId, 120)}` : "",
    node.taskRef ? ` | taskRef: ${JSON.stringify(node.taskRef)}` : "",
    node.shotTable ? ` | 分镜表 ${node.shotTable.rowCount} 镜（行见下方）` : "",
    node.director ? formatDirectorSummary(node.director) : "",
  ].join("");
}

/** 只在标点或空格后面断开，露出来的那半句从头读得通；相同的不到 20 字就不省。 */
function sharedOpening(text: string, others: readonly string[]): number {
  let cut = 0;
  for (const other of others) {
    let at = 0;
    while (at < text.length - 1 && text[at] === other[at]) at += 1;
    if (other !== text) cut = Math.max(cut, at);
  }
  while (cut > 0 && !/[\s,.;:!?，。；：！？、]/.test(text[cut - 1])) cut -= 1;
  return cut < 20 ? 0 : cut;
}

/**
 * 总表里提示词那 60 字。几张卡开头一样（同一套人物和画风），那段开头只在第一张卡上写，后面的从不一样的地方写起，
 * 不然一排卡看上去都是同一句。素材标记是一长串地址，这里只说有一个。
 */
function promptHeads(nodes: readonly CanvasCard[]): (node: CanvasCard) => string {
  const textOf = new Map(nodes.map((node) => [node.id, parsePromptSegments(node.prompt)
    .map((segment) => segment.type === "text" ? segment.value : "@素材").join("").replace(/\s+/g, " ").trim()]));
  const all = [...new Set(textOf.values())];
  const listed: string[] = [];
  return (node) => {
    const text = textOf.get(node.id) ?? "";
    const seen = sharedOpening(text, listed);
    const common = sharedOpening(text, all);
    listed.push(text);
    if (node.prompt.length <= 60) return compactHead(node.prompt, 60);
    return `${seen ? "…" : ""}${compactHead(text.slice(seen, common), 60)}${compactHead(text.slice(common), 60)}`;
  };
}

/** 点了名的那几张：身份行，加整句提示词、正文、分镜表。放不下的和画布上没有的都把编号说出来。 */
function namedCards(result: CanvasReadResult, nodeIds: readonly string[], versions?: ReadonlyMap<string, CanvasResultSubject["canvasResult"]>, priced?: AgentPricedOverview | null): CanvasAgentProjection {
  const byId = new Map(result.nodes.map((node) => [node.id, node]));
  const selectedIds = new Set(result.selectedNodeIds ?? []);
  const wanted = [...new Set(nodeIds)];
  const unknown = wanted.filter((id) => !byId.has(id));
  const left: string[] = [];
  let shownSelected = 0;
  const fields: Evidence[] = [];
  // 留 1,000 字给最后那两句编号。
  const writer = createPromptWriter(MAX_CANVAS_PROMPT_CHARACTERS - 1_000);
  for (const id of wanted) {
    const node = byId.get(id);
    if (!node) continue;
    const card = [
      cardLine(node, selectedIds.has(id), "", versions?.get(id), priced?.canvasCosts?.[id]),
      // 创作者问「这张用什么档」要答得出：档位只在点名读时说，总表的行不加长。
      node.variantId ? `模型: ${node.model} | 档: ${node.variantId}${node.variantByDefault ? "（默认档，卡上没点过）" : ""}` : "",
      node.prompt ? `完整提示词:\n${node.prompt}` : "",
      node.text ? `文本正文${node.textTruncated ? "(已截断)" : ""}:\n${node.text}` : "",
      node.shotTable ? formatShotTableForAgent({ id, title: node.title, table: node.shotTable }, SHOT_TABLE_COMPACT_CHARACTERS) : "",
    ].filter(Boolean).join("\n");
    // 头一张再长也给，截在哪看得见；后面的整张放得下才给。
    let cut = false;
    if (!writer.text()) cut = writer.appendRemaining(card);
    else if (!writer.appendLine(`\n${card}`)) { left.push(id); continue; }
    if (selectedIds.has(id)) shownSelected += 1;
    if (node.text) fields.push(canvasBody(id, node.text, cut || node.textTruncated));
    if (!cut) fields.push(...cardWords(node, priced));
  }
  const ids = (list: readonly string[]) => boundedJoin(list, 400, ", ", (id) => compactHead(id, 120)).text;
  return {
    text: [
      writer.text(),
      left.length ? `这次没放下，再点名读一次: ${ids(left)}` : "",
      unknown.length ? `画布上没有这些编号: ${ids(unknown)}` : "",
    ].filter(Boolean).join("\n\n"),
    selection: { total: shownSelected, listed: shownSelected, omitted: 0 },
    observed: { fields },
  };
}

function formatStoryboardsForAgent(storyboards: readonly AgentPricedStoryboard[], maxCharacters: number): { text: string; fields: Evidence[] } {
  const writer = createPromptWriter(maxCharacters);
  const fields: Evidence[] = [];
  const done = () => ({ text: writer.text(), fields });
  for (const sb of storyboards) {
    const partialUnknown = sb.unknownCount && sb.totalCost && !sb.allUnknown
      ? `, 另有 ${sb.unknownCount} 镜价未知未计入` : "";
    const meta = [
      `operationId=${sb.designId}`,
      sb.aspectRatio ? `aspect=${sb.aspectRatio}` : "",
      sb.totalCost ? `镜头合计=${sb.totalCost}${partialUnknown}` : "",
    ].filter(Boolean).join(", ");
    if (!writer.appendLine(`- 方案「${compactHead(sb.title, 80)}」(${meta})`)) break;
    for (const anchor of sb.anchors) {
      const line = `  - 参考卡「${compactHead(anchor.name, 60)}」(shotId=${anchor.id}, kind=${anchor.kind}${anchor.cost ? `, cost=${anchor.cost}` : ""})`;
      if (!writer.appendLine(line)) return done();
    }
    for (const shot of sb.shots) {
      const attrs = [
        `shotId=${shot.shotId}`,
        shot.durationSec ? `${shot.durationSec}s` : "",
        shot.aspect ? `aspect=${shot.aspect}` : "",
        shot.model ? `model=${shot.model}` : "",
        shot.cost ? `cost=${shot.cost}` : "",
      ].filter(Boolean).join(", ");
      const title = shot.title ? `「${compactHead(shot.title, 40)}」` : "";
      const words = compactHead(shot.prompt, 80);
      if (!writer.appendLine(`  - 镜 ${shot.index}${title} (${attrs}): ${words}`)) return done();
      fields.push(...listedCells(sb, shot, words === shot.prompt));
    }
  }
  return done();
}

/** Compact Pi presentation of the canonical, already-safe canvas.read result. */
export function formatCanvasForAgent(result: CanvasReadResult): string {
  return projectCanvasForAgent(result).text;
}

/**
 * 紧凑文本的唯一 owner。选区那一块的不变量：节点行上的「选中」标记与总数对得上；
 * 选中的节点优先进入节点预算，放不下就明说列出了多少。给了 `nodeIds` 就只回那几张，账也只算那几张。截断不是静默的——`…` 说的是节点 / 边 / 分镜表被截了；写在提示词最前面，是说开头和上面某张相同。
 */
export function projectCanvasForAgent(
  result: CanvasReadResult,
  nodeIds: readonly string[] = [],
  subjects?: readonly CanvasResultSubject[],
  priced?: AgentPricedOverview | null,
): CanvasAgentProjection {
  if (result.nodes.length === 0) {
    const storyboards = priced?.storyboards ?? [];
    if (storyboards.length === 0) return { text: "画布当前为空。", selection: EMPTY_SELECTION };
    const listed = formatStoryboardsForAgent(storyboards, MAX_CANVAS_PROMPT_CHARACTERS - 80);
    return {
      text: `画布当前为空。\n\n当前项目分镜方案（约价与生成按钮一致）：\n${listed.text}`,
      selection: EMPTY_SELECTION,
      observed: { fields: listed.fields },
    };
  }
  const versions = subjects?.length ? new Map(subjects.map(item => [item.targetId, item.canvasResult])) : undefined;
  if (nodeIds.length) return namedCards(result, nodeIds, versions, priced);

  const selectedAll = result.selectedNodeIds ?? [];
  const selectedIds = new Set(selectedAll);
  const orderedNodes = [
    ...result.nodes.filter((node) => selectedIds.has(node.id)),
    ...result.nodes.filter((node) => !selectedIds.has(node.id)),
  ];

  const titleById = new Map(result.nodes.map((node) => [node.id, compactHead(node.title, 80)]));
  const promptHeadOf = promptHeads(orderedNodes);
  const wholeWords = new Set<string>();
  const nodes = boundedJoin(orderedNodes, NODE_SUMMARY_BUDGET, "\n", (node) => {
    const promptHead = promptHeadOf(node);
    if (promptHead === node.prompt) wholeWords.add(node.id);
    return cardLine(
      node,
      selectedIds.has(node.id),
      `${promptHead ? ` | prompt: ${promptHead}` : ""}${node.text ? ` | text: ${compactHead(node.text, 60)}${node.textTruncated ? "(正文已截断)" : ""}` : ""}`,
      versions?.get(node.id),
      priced?.canvasCosts?.[node.id],
    );
  });
  // 放不下的那一行也过了一遍排版，但没印出去。
  for (const node of orderedNodes.slice(nodes.listed)) wholeWords.delete(node.id)
  const shown = orderedNodes.slice(0, nodes.listed).filter(node => node.text)
  const fullBodies = new Set(shown.filter(node => node.text === compactHead(node.text!, 60)).map(node => node.id))
  const listedSelected = orderedNodes.slice(0, nodes.listed).filter((node) => selectedIds.has(node.id)).length;
  const selection: CanvasSelectionAccount = selectedAll.length === 0
    ? EMPTY_SELECTION
    : { total: selectedAll.length, listed: listedSelected, omitted: selectedAll.length - listedSelected };
  const edges = boundedJoin(result.edges, EDGE_SUMMARY_BUDGET, ", ", (edge) =>
    `${titleById.get(edge.source) || compactHead(edge.source, 120)}→${titleById.get(edge.target) || compactHead(edge.target, 120)}`);
  const writer = createPromptWriter(MAX_CANVAS_PROMPT_CHARACTERS);
  writer.appendLine(`画布节点 ${result.nodes.length} 个(id | 类型 | 镜头号与角色 | 归属节点 | 标题 | 状态 | prompt 摘要，和上面某张相同的开头写成 … | 结果身份):`);
  writer.appendLine(selectionLine(selection));
  writer.appendLine(nodes.text);
  writer.appendLine(`引用边: ${edges.text || "无"}`);

  // 分镜表的行：排在选中节点的完整提示词之前（用户说「照第 2 镜复刻」时，那一镜的提示词就是要读的正文）。
  // 每张表分到「剩余预算 / 剩下几张表」与单表上限中的小者；表内的取舍（勾选的先、没放下的镜号明列）归 formatShotTableForAgent。
  const tables = result.nodes.filter((node) => node.shotTable);
  let tableBudgetTruncated = false;
  tables.forEach((node, index) => {
    const share = Math.floor((writer.remaining() - 2) / (tables.length - index)) - 1;
    if (share < 120) { tableBudgetTruncated = true; return; }
    writer.appendLine("");
    writer.appendLine(formatShotTableForAgent({ id: node.id, title: node.title, table: node.shotTable! }, Math.min(SHOT_TABLE_COMPACT_CHARACTERS, share)));
  });

  // 完整提示词 / 正文跟所有选中的节点走；预算不够时沿用正文截断提示。
  const coreTruncated = nodes.truncated || edges.truncated || tableBudgetTruncated;
  const selected = result.nodes.filter(node => selectedIds.has(node.id))
  let truncated = false
  let omitted = false
  for (const field of ['prompt', 'text'] as const) {
    for (const node of selected) {
      const value = node[field]
      if (!value || value === compactHead(value, 60)) continue
      const label = field === 'prompt' ? '完整提示词' : '文本正文' + (node.textTruncated ? '(已截断)' : '')
      const heading = `「${compactHead(node.title, 80)}」(${compactHead(node.id, 120)}) ${label}:`
      if (writer.remaining() <= heading.length + 2) { omitted = true; break }
      writer.appendLine('')
      writer.appendLine(heading)
      truncated = writer.appendRemaining(value, coreTruncated ? 2 : 0)
      if (truncated) break
      if (field === 'text') fullBodies.add(node.id)
      else wholeWords.add(node.id)
    }
    if (truncated) break
  }
  let listedFields: Evidence[] = [];
  if (priced?.storyboards.length && writer.remaining() > 160) {
    writer.appendLine("");
    writer.appendLine("分镜方案（约价与生成按钮一致）：");
    const listed = formatStoryboardsForAgent(priced.storyboards, writer.remaining());
    if (writer.appendLine(listed.text)) listedFields = listed.fields;
  }
  if ((coreTruncated || omitted) && !truncated) writer.appendLine("…");
  // 卡上的词和那一行不一样时，方案清单印全了那一行也不算看过这一格：写之前照旧先给它看那一行。
  const differs = new Set(result.nodes.flatMap(node => {
    const at = priced?.canvasShots?.[node.id]
    return at && node.prompt !== at.rowPrompt ? [JSON.stringify(['shot', at.documentId, at.designId, at.shotId])] : []
  }))
  const fields = [
    ...shown.map(node => canvasBody(node.id, node.text!, !fullBodies.has(node.id) || node.textTruncated)),
    ...orderedNodes.filter(node => wholeWords.has(node.id)).flatMap(node => cardWords(node, priced)),
    ...listedFields.filter(({ field, target }) => field !== 'prompt' || !differs.has(JSON.stringify(target))),
  ]
  return { text: writer.text(), selection, observed: { fields } };
}
