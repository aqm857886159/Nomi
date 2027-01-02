// 一次成功的写动词「接下来用户会看到什么」——**这一行有两个读者，而它们要读到的不是同一段字**。
//
// · **模型**读的是工具结果正文末尾那一行 `User sees: …`（`renderLaneToolNextAction`）。宿主替它写好
//   「用户那边现在是什么样」，它就不必自己编「已经生成好了」——这是 §6.2 那条不变量的全部意义。
// · **用户**读的是面板上那一行收据。那一行不该印这句话：它是英文、用第三人称讲用户自己
//   （"the user can undo it with Cmd+Z"），而且它讲的那件事面板已经**画**出来了（撤销钮、确认卡）。
//   原样印出去 = 同一件事说两遍，其中一遍还不是用户文案（它住主进程，i18n 词表管不到它）。
//
// 所以这个文件把「那一行长什么样」做成**唯一渲染点**，并同时给出它的**结构来源**
// （`details.nextAction`，由 `laneTools.mts` 写进工具结果）。渲染层据此按结构去尾，
// 而不是去认 "User sees:" 这个前缀——渲染格式改了，去尾跟着改，不会漏。
//
// 本文件**一个运行时依赖都没有**（`kind` 是 `import type`，编译后一行不剩）：投影与渲染层都要 import 它，
// 而投影那一层的文件头写明了为什么它不能拖进 pi/zod（#614 白屏）。
import type { ChangeKind } from "../agentCapabilities/changeId";
import type { VerbNextAction } from "../agentCapabilities/modelFacingTools";

/**
 * 写动词成功时的返回信封（设计正本 §6.2）：用户接下来会看到什么。`userSees` 是宿主写的一句人话，
 * **给模型转述用**，不是给用户读的文案。
 */
/**
 * 末行里那几个「引用」：宿主把模型**下一步要填的那个值**递回去。所以每个名字都必须是某个动词
 * schema 上真的有的字段——它是一句指令（「把这个填进去」），不是一个标签。
 *
 * 2026-10-04 画布和时间轴的可逆写入现在都回传 `changeId`，模型侧 `undo` 也收同一个字段；
 * `写镜头工具` 的草稿 id 被印成 `jobId`，而下一步 `写镜头工具` / `generate` 要求
 * 填 `operationId`。模型读到一个名字、必须填另一个，中间没有任何提示——两条都不是翻译层的问题，
 * 是**模型面自己**的问题。`cardId` 则是第三种：全仓没有任何地方写过它，也没有任何动词收它。
 *
 * 名单在这里，是为了让「这个名字有没有动词真的收」成为一条可机器核的断言
 * （`laneExtendedTools.test.ts` 的三条），而不是每加一个引用都靠人记得去对一遍注册表。
 */
export const LANE_TOOL_NEXT_ACTION_REFS = ["changeId", "operationId", "jobId"] as const;

/**
 * 这一步做成了什么。聊天里那一行只照它写，只有 `done` 写「完成」；必填，新动作不给就编译不过。
 * 不写进给模型的末行：那边 `userSees` 已经说了。
 */
export type LaneActionOutcome =
  | "done" | "started" | "unchanged" | "not_started" | "nothing_running" | "partly_stopped" | "not_stopped" | "unknown";

declare const builtHere: unique symbol;

export interface LaneToolNextAction {
  /** 只有 `laneNextAction` 造得出：各工具写不出这个对象字面量（类型上的记号，运行时和存盘里都没有这一格）。 */
  readonly [builtHere]: true;
  readonly kind: VerbNextAction;
  readonly outcome: LaneActionOutcome;
  readonly userSees: string;
  /** 给 `undo` 用；`reversible_local` 的写动词必有。名字与 `undo` 收的字段、与契约声明的返回字段同一个词。 */
  readonly changeId?: string;
  /** 草稿 id：`写镜头工具` 与 `generate` 都按这个名字收它。 */
  readonly operationId?: string;
  /** 同一份草稿的哪一回出价。只给面板认「这一行下面挂哪几镜」，没有动词收它，所以不写进末行。 */
  readonly presentationId?: string;
  /** 已经在跑的那一笔：`check_job` / `cancel_job` 按这个名字收它（双域，见 `verbs/verbDualDomain.ts`）。 */
  readonly jobId?: string;
  /** 撤的是哪一面。给面板那一行用（模型多半没点名，参数里看不出来），不写进末行。 */
  readonly undone?: ChangeKind;
}

/** 他这台电脑上撤销要按的键。 */
export function undoShortcut(platform: string): "Cmd+Z" | "Ctrl+Z" {
  return platform === "darwin" ? "Cmd+Z" : "Ctrl+Z";
}

/** 说给人听的卡名。只收卡、只吐名字：没有名字的只报几镜，编号从这里出不来。 */
export function laneCardNames(cards: readonly { readonly title?: string | undefined }[]): string {
  const named = cards.flatMap((card) => (card.title?.trim() ? [card.title.trim()] : []));
  const unnamed = cards.length - named.length;
  return [...named, ...(unnamed ? [`${unnamed} ${named.length ? "more " : ""}shot${unnamed === 1 ? "" : "s"}`] : [])].join(", ");
}

/** 做成了的这一步怎么撤。做成了就必须答一种，`none` = 没有可撤的，或那一句已经自己交代清楚。 */
export type LaneUndo =
  | { readonly by: "key"; readonly platform: string }
  | { readonly by: "undo_tool" }
  | { readonly by: "turn_undo" }
  | { readonly by: "none" };

type LaneNextActionRefs = Partial<Pick<LaneToolNextAction, "kind" | "changeId" | "operationId" | "presentationId" | "jobId" | "undone">>;
export type LaneNextActionInput = LaneNextActionRefs & { readonly userSees: string } & (
  /** 可撤的（`by` 不是 none）：`userSees` 是那件事本身、不带句号，怎么撤由这里接上；`after` 接在撤销那句后面。 */
  | { readonly outcome: "done"; readonly undo: LaneUndo; readonly after?: string }
  | { readonly outcome: Exclude<LaneActionOutcome, "done">; readonly undo?: never; readonly after?: never }
);

function sentenceWithUndo(fact: string, undo: LaneUndo | undefined): string {
  switch (undo?.by) {
    case "key": return `${fact}; the user can undo it with ${undoShortcut(undo.platform)}.`;
    case "undo_tool": return `${fact}. It is reversible; call undo to take it back.`;
    case "turn_undo": return `${fact}. It is reversible: one undo takes back everything you changed on the timeline this turn.`;
    default: return fact;
  }
}

/** 「做成了没有、怎么撤」这一句的唯一造句处。 */
export function laneNextAction(input: LaneNextActionInput): LaneToolNextAction {
  const { undo, after, userSees, kind = "none", ...rest } = input;
  const sentence = sentenceWithUndo(userSees, undo);
  return { ...rest, kind, userSees: after ? `${sentence} ${after}` : sentence } as unknown as LaneToolNextAction;
}

/** 信封 → 模型看到的尾行。**唯一渲染点**，`User sees:` 不夹带内部编号，后续工具参数另起一行给程序用。 */
export function renderLaneToolNextAction(next: LaneToolNextAction): string {
  const refs = LANE_TOOL_NEXT_ACTION_REFS.flatMap((key) => (next[key] ? [`${key}=${next[key]!}`] : []));
  return refs.length > 0
    ? `User sees: ${next.userSees}\nTool arguments for follow-up calls (internal, not shown in UI): ${refs.join(", ")}`
    : `User sees: ${next.userSees}`;
}

/**
 * 工具结果 `details` 里那份信封的读回。`laneTools.mts` 把它与渲染好的尾行**同时**写进结果
 * （`details.nextAction` + 正文末行），所以读回它 = 拿到那一行的结构来源。
 * 形状不对就当没有：这里不能抛——一条历史转录里的任何东西都可能是旧版本写的。
 */
export function laneToolNextActionOf(details: unknown): LaneToolNextAction | undefined {
  if (!details || typeof details !== "object" || Array.isArray(details)) return undefined;
  const candidate = (details as { nextAction?: unknown }).nextAction;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return undefined;
  const record = candidate as Record<string, unknown>;
  if (typeof record.kind !== "string" || typeof record.userSees !== "string") return undefined;
  return record as unknown as LaneToolNextAction;
}
