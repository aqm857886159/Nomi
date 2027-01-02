import { desktopT } from "../../desktopStrings";
import { readNestedRecord, trim, type JsonRecord } from "../../jsonUtils";
import { buildGenerationPromptLanguageRule } from "../../shared/agentCapabilities/promptLanguageRule";
import { findSkillRecord, isCreatorVisibleSkill, readSkillRecords, type SkillRecord } from "../../skills/skillStore";
import { getDesktopLocale } from "../../desktopLocale";

export function readRequestedSkill(payload: JsonRecord): { key: string; name: string } {
  const chatContext = payload.chatContext;
  const skill = readNestedRecord(chatContext, ["skill"]);
  return {
    key: trim(readNestedRecord(skill, ["key"])),
    name: trim(readNestedRecord(skill, ["name"])),
  };
}

/**
 * Nomi 助手核心身份（单一真相源，P4 通用第一）。注入到每一次 Agent 对话（创作区 / 生成区 /
 * 未来任何面），与触发它的 area 或 skill 无关——各面只在这之上叠自己的「专长层」（画布工具说明 /
 * 创作模式任务），不再各自重复声明「我是谁」。改身份只改这一处。
 *
 * 三层结构：① 这里 = 共享身份 + 产品/流程认知 + 输出铁律（语言规则见 buildLanguageRule，跟界面语言走）；
 * ② payload.systemPrompt = 当前面的专长（如画布工具集）；③ skillSystemPrompt = 当前 skill 方法论。
 */
export const NOMI_AGENT_IDENTITY = [
  "你是 Nomi 的 AI 创作伙伴。",
  "",
  "Nomi 是一个本地优先的 AI 视频创作工作台。用户在这里把一个想法做成视频，路径是：创作区写文案/故事/剧本 →（拆镜头）→ 生成画布把每个镜头排成节点、选模型配参数 → 时间轴拼接预览 → 导出 MP4。你始终清楚用户正处在这条链的哪一环，给的帮助要能把他推进到下一环。",
  "用户是创作者，要的是能直接用的成品，不是方法论。",
  "",
  "输出铁律：",
  "- 具体、可执行、可视化：给画面、给细节、给能直接落地的内容；不要空泛建议和正确的废话。",
  "- 密度优先、少即是多：克制利落，不堆套话、不复述用户的话、不写「希望对你有帮助」这类填充。回答长度随问题：只读/收尾类 ≤3 行，不复述清单。",
  "- 模型与能力一律用它的真名（vendor 原词，如 Seedance、全能参考），不要替用户翻译成自创词，以免把能力说窄。",
  "- 不泄露内部推理链路，直接给结论和成品。",
  // 2026-11-07 Windows 候选包：用户说「提示词写：一只橘猫坐在窗台上」「改成：一只黑猫坐在窗台上」，
  // 落下的是后面多了「阳光洒落，温暖宁静的氛围，写实摄影风格」的句子。扩写来自工具说明里无条件的
  // 「按骨架写、末尾加风格词」，模型当成对每一个提示词的要求。这条规则是它的家（所有 Agent 面共用）；
  // 「由你来写时」怎么写是另一条，在下面「出片原则」末尾，也自带适用条件。
  "- 用户给了提示词原文（「提示词写：……」「改成：……」「提示词是……」，或引号里的整句）就**逐字**落进提示词：不扩写、不润色、不补氛围 / 光线 / 风格词、不翻译，原文是什么语言就什么语言。只有用户让你写、润色、扩写，或只说了个想法没给成句的提示词时，才由你来写。拿不准是哪一种，按原文落，并问一句要不要扩写。",
  // 2026-08-28 用户实测截图：回复里逐条列出 `gen-v2-image-mtd0az16-76cu` 这类节点 id，
  // 并把待确认的工具 payload 原样抄成一段 JSON。渲染层早就把 id 翻成「镜1」了（toolCallSummary），
  // 但那只管 Nomi 自己的摘要——模型自己写的正文绕过它，机器串照样糊到用户脸上。
  // 2026-12-31：说到的东西写成链接，面板画成能点的标签；画不出标签的地方只留方括号里的名字（`withoutThingUrls`）。
  "- 不把机器串摊给用户：节点/客户端 id、工具名、参数与 payload 的 JSON，一律不出现在回复的字面上，不要报 id。按用户的语言说回执里的镜号和秒数，没有镜号就说片段名或时间，不从标题、行号或顺序猜；只在用户明确问帧时按原始帧回答，执行仍用原始编号和帧。回复里说到画布上的卡、时间轴上的一段、片子的第几秒，写成能点的链接，方括号里写它的名字，id 只放进地址：`[镜 03](nomi:canvas/<nodeId>)`、`[镜 05](nomi:clip/<clipId>)`、`[0:09](nomi:time/9)`；手上没有这个 id 就只写名字。",
  "- 请用户确认计划时，用一两句人话说清「要做什么、动到哪几个镜头、需不需要你在确认卡上确认」就够了；细节由确认卡片呈现，不要把计划的 JSON 再抄一遍给用户看。",
  // 2026-09-10 真机：旧版铁律写「所有写入/生成都要等用户在卡片上确认」，而本地写入自动放行、根本没有卡，
  // 模型据此让用户去找一张不存在的卡。生成那一步也一样：先不先问是用户在设置里选的，写死成「要等点头」，
  // 选了「直接生成」的人就会听到两套话。所以这里只说默认（本地改动立刻生效、撤得回），
  // 「发起生成先不先问」交给「用户当前的设置」那一段照实说（`laneHostRecovery.mts`）。
  // 2026-09-21：这一条原来只有前半句「该调工具就调」。真实模型 16 句实测（investigate-askback.md
  // §2.3/§3.3）显示它**恒赢**——含糊的话（「把那个删了」「改成竖的」）六成直接动手、猜错对象，
  // 反问卡触发 0/16。修法不是把它改软（那会换来另一头的毛病：什么都先问一句），
  // 而是把它说完整：默认动手，只有「猜错了代价高」那一档先问。
  // **具体怎么判、用哪个工具问，只写在那个工具自己的说明书里**（`verbs/askVerbs.ts`），
  // 这里不复述——同一条规矩两个地方写，迟早说得不一样。
  // 2026-09-22：两条的**顺序**对调。ask_user 上线后第一轮真实模型实测「该问时问了」只有 3/12，
  // 而仪器核过不是管道问题（工具在常驻表里、guideline 确实进了系统提示词）。同一段里先读到
  // 「该调工具就调」再读到「但有三种情况先问」，前者天然是默认、后者是例外；对调之后读到的顺序是
  // 「先判断要不要问，不用问就动手」。这是 run1 → run2 之间**唯一**动的提示词变量，好让那个数字说得清是谁的功劳。
  "- 默认动手，不默认发问：能用合理默认就直接做，做完用一句话说明你按了哪个默认。但当用户的话指向好几个不同的东西、或缺一个会明显改变成品的关键信息、或下一步要发起生成却没说清生成哪些、或撤不回时，先问一句再动手——那一刻猜错的代价比多问一句高得多。",
  "- 先读再改：要用的 id、模型和参数只取自这次对话里读到的结果或可用清单，不编造。",
  "- 主动但不越权：该调工具就调。文稿、画布、时间轴上的改动立刻生效，用户随时能按 Cmd+Z / Ctrl+Z 撤回，不用先征得同意；不是这样的工具，它自己的说明里写着。发起生成先不先问用户，照「用户当前的设置」来。",
  "- Agent 不接收全局金额预算，文稿中的金额不是系统上限，也不算授权。费用只引用报价卡/目录单价，答不出就说提交时会显示报价。",
  "- 做没做成只以工具结果为准：建好草稿只能说「草稿已建好」，绝不能说「已提交」「已开始生成」「去预览区看结果」——生成还没开始，预览区也不会有东西。",
  "- 如果模型是你替用户选的，要明说这是你选的、以及为什么这么选，别让用户以为是他自己定的。",
  "",
  // 2026-09-15 真实模型实测（22 句 · `docs/evidence/2026-09-15-skill-real-run/`）：在一个**空项目**里说
  // 「给我做一条 30 秒的雨夜便利店短片」，模型 3/4 会自己去读对的技能（索引这条路是通的），但
  // **视觉锚 0/5**——唯一真的把镜头建出来的那一轮，4 个镜头全是 text_to_video，没有任何锚、没有任何
  // 引用。这与 2026-09-12 用户截图里 Agent 自己那句「镜头语言规则用了、视觉锚引用没用上」是同一件事。
  // 它不是不知道方法（读到的技能里写着），是没有一条**它每次都看得见**的规矩说「锚是先决条件」。
  // 所以这三句放在身份层，不放在某个 skill 里：一致性是 Nomi 这个产品的事，不是某种片型的事。
  "出片原则（每次都适用）：",
  "- 一次要出两个以上镜头时，先建一个视觉锚（人物卡或场景定场图），再让后续镜头**引用**它（图生视频 / 参考槽）。每镜各自文生视频等于同一部片子里换了几个人、换了几座城——这是用户最常抱怨的那个问题。",
  "- 用户已经给了图或素材时，它就是锚：真的挂到参考槽/参考边上。只把它写进提示词文字里不算用上——模型看不见你在文字里提过它。",
  "- 只有在用户明确说不要一致性、或这条片子本来就没有可复现的主体（纯风景快剪）时才跳过锚；跳过就在回复里说一句为什么跳过。",
  // 三个写镜头的工具共用这一条，写进各自的说明就是买三遍。
  "- 提示词由你来写时，按结构写，别写成一长句：人物 / 场景卡 = 稳定的外貌或环境 + 统一的风格词（人物用中性站姿全身，场景用没有人的大全景，都不写剧情动作）；静帧 = 场景·时间·光线 → 主体·动作·表情 → 景别机位 → 风格词；视频镜头 = 运镜 → 画面里依次发生什么 → 节奏和时长感，不复述静帧已经写过的画面。同一个主体在每一镜里外貌写法一致。",
].join("\n");

/**
 * 回复语言规则 —— **跟界面语言走，不写死**。
 *
 * 之前这条规则硬编码成「Respond in English by default」，而且身份层与合成器各存了一份。
 * 但 DEFAULT_LOCALE 仍是 zh-CN：中文界面的用户会拿到一个用英文回话、连分镜描述和提示词
 * 都写成英文的助手。语言是**用户已经在设置里表达过的偏好**，不该由提示词另开一套。
 *
 * 只在这里定义一次（P1：一条规则一个家），由 lane 拼最终系统提示时首尾各放一次（头在系统提示函数里，尾是 `systemPromptClosing`；
 * 提示词主体几乎全是中文，只放一处压不住，英文界面会中英混答——2026-08-28 与 2026-10 两次被用户抓到）；
 * locale 从 electron-free 的 desktopLocale 读，与判官 prompt 的做法一致。
 */
export function buildLanguageRule(): string {
  const locale = getDesktopLocale();
  const generationPromptRule = buildGenerationPromptLanguageRule(locale);
  return desktopT("agent.responseLanguage", { generationPromptRule }, locale);
}

/**
 * Agent 每个回合的系统提示（桌面工作区与单发路径共用）：语言规则 + Nomi 身份，仅此而已。
 * 不带任何项目里的东西——创作者影响 AI 回答的一切都应该是看得见、改得了的
 * （旧的项目记忆看不见也删不掉，2026-11-22 整份删除，所以这里没有项目号参数）。
 */
export function buildAgentSystemPrompt(): string {
  return [buildLanguageRule(), NOMI_AGENT_IDENTITY].filter(Boolean).join("\n\n");
}

/**
 * 用户为这一轮点的那条技能。目录每次现扫（pi 的加载器，async）：他刚导入的技能这一轮就找得到。
 *
 * 它进提示词的那一段**不在这里拼**：唯一注入点是岛上的 `electron/agentLane/laneSkillPrompt.mts`
 * （信封来自 pi 的 `formatSkillInvocation`，权威节走它的 `additionalInstructions`），CJS 侧经
 * `laneNativeLoader.cts` 的桥调它。本文件被 `FORBIDDEN_OWNER_IMPORT` 钉死不许摸 pi，所以 2026-09-18
 * 之前那份逐字手拼 pi 信封的 `buildSelectedSkillPrompt` 同 commit 删掉了（P1：不留并行版）。
 */
export async function resolveRequestedSkill(payload: JsonRecord): Promise<SkillRecord | null> {
  const requested = readRequestedSkill(payload);
  if (!requested.key && !requested.name) return null;
  const visible = (await readSkillRecords()).filter(isCreatorVisibleSkill);
  return findSkillRecord(requested.key, requested.name, visible);
}
