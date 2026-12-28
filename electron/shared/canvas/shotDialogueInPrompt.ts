import { NODE_EXECUTION_KIND_BY_NODE_KIND } from "./nodeExecutionKinds";

// 0.21 及以前的分镜把台词单独存在镜头的 `meta.dialogue` 里，后来编辑框不再有这一格，只在发送时悄悄接到提示词后面。
// 台词就写在提示词里（用户 2026-09-06 定，不另开一格）：读老项目时把那句并进视频镜的提示词末尾，看得见、改得了；
// 原话挪到「字幕」那一格，排进时间轴时照旧带出字幕，自己写过字幕的不动。图片镜只挪字幕，写进提示词会把字画进图里。
// 只改读出来的内容，不写盘；原话有了去处才收走 `dialogue`，所以只并一次。

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

// 只认整行原话、旧发送格式和明确的说话引语。「走进灯光下」或招牌上的「走」都不是对白。
function hasDialogue(prompt: string, line: string, suffix: string): boolean {
  const text = `\n${prompt.trim()}\n`.replace(/\r\n/g, "\n");
  const spoken = line.replace(/\r\n/g, "\n");
  if (text.includes(`\n${spoken}\n`) || text.includes(`\n${suffix.replace(/\r\n/g, "\n")}\n`)) return true;
  for (const match of text.matchAll(/(?:说|喊|问|答|叫|对白)[：:，,\s]*(?:「([^」]*)」|“([^”]*)”|"([^"]*)")/gu)) {
    if ((match[1] ?? match[2] ?? match[3]) === spoken) return true;
  }
  return false;
}

/** 一个节点。单独用只有一处：旧版崩溃留下的那几笔日志接回画布时，里面还带着老样子的节点。 */
export function nodeWithDialogueInPrompt<T>(node: T): T {
  if (!isBag(node) || !isBag(node.meta) || !("dialogue" in node.meta)) return node;
  const { dialogue, ...meta } = node.meta;
  const line = words(dialogue);
  if (!line) return { ...node, meta };
  const video = NODE_EXECUTION_KIND_BY_NODE_KIND[String(node.kind)] === "video";
  const subtitle = words(meta.subtitle);
  // 非视频不能把字画进图里，字幕又已有别的原文时，保留旧字段才能两句都留下。
  if (!video && subtitle && subtitle !== line) return node;
  const prompt = typeof node.prompt === "string" ? node.prompt : "";
  const suffix = `对白：${line}`;
  return {
    ...node,
    // 字和以前发送时接上的一样。以前只有会出声的方式才接这句，静音的方式不接；现在两种都写进提示词，看得见、改得了。
    ...(video && !hasDialogue(prompt, line, suffix) ? { prompt: [prompt.trimEnd(), suffix].filter(Boolean).join("\n\n") } : {}),
    meta: subtitle ? meta : { ...meta, subtitle: line },
  };
}

function mapSame(list: unknown, change: (item: unknown) => unknown): unknown {
  if (!Array.isArray(list)) return list;
  const next = list.map(change);
  return next.some((item, index) => item !== list[index]) ? next : list;
}

/** 整份项目：没有老台词的原样返回同一个对象。存成模板的镜头一起并。 */
export function withShotDialogueInPrompt<T extends { payload?: unknown }>(project: T): T {
  const payload = project.payload;
  if (!isBag(payload) || !isBag(payload.generationCanvas)) return project;
  const canvas = payload.generationCanvas;
  const nodes = mapSame(canvas.nodes, nodeWithDialogueInPrompt);
  const workflowTemplates = mapSame(canvas.workflowTemplates, (template) => {
    if (!isBag(template)) return template;
    const entries = mapSame(template.nodes, (entry) => {
      const node = isBag(entry) ? nodeWithDialogueInPrompt(entry.node) : undefined;
      return isBag(entry) && node !== entry.node ? { ...entry, node } : entry;
    });
    return entries === template.nodes ? template : { ...template, nodes: entries };
  });
  if (nodes === canvas.nodes && workflowTemplates === canvas.workflowTemplates) return project;
  return { ...project, payload: { ...payload, generationCanvas: { ...canvas, nodes, ...(workflowTemplates === canvas.workflowTemplates ? {} : { workflowTemplates }) } } };
}
