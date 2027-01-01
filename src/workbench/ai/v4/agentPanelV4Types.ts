// Agent 面板 v4 · 积木与状态的词表
//
// 真相源是 `docs/design/2026-09-06-agent-panel-v4.md`（用户 2026-09-06 拍板）：
// **只有 8 个积木**（用户气泡 · 助手文本 · 一行收据 · 任务卡 · 介入槽 · 队列行 · 收起坞 · composer），
// 其余全是这 8 个的**状态**。所以这里的每个 union 都挂在某一个积木上，不另立第九种东西。
//
// 权限档**不新造词**：画布上的「每步问 / 自动改 / 全自动」直接就是仓库合同
// `ProjectAgentApprovalPolicy.mode` 的三个值，spend 由 mode derive（定稿表 §2）。
// 早先那版把三档做成中文字面量 union（'每步问' | '自动改' | '全自动'），
// 既违反 R15（可见文字必须走 i18n），又凭空多了一份要和合同对齐的词表。
import type { ReactNode } from 'react'
import type { ProjectAgentApprovalPolicy } from '../../../../electron/shared/agentCapabilities/capabilityApprovalPolicy';
import type { PlanRow } from '../../shared/PlanRows'
import type { LaneRetry } from '../../../../electron/shared/agentLane/laneContracts'
import type { TimelineClip } from '../../timeline/timelineTypes'
import type { LaneActionOutcome } from '../../../../electron/shared/agentLane/laneToolNextAction'
import type { LaneAssistantFault } from '../../../../electron/shared/agentLane/laneAssistantFault'
import type { LaneToolPublicFailure } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'
import type { LaneTidyAt } from '../../../../electron/shared/agentLane/laneContracts'
import type { NomiProblemIdentity } from '../../../../electron/shared/observability/errorTaxonomy'
import type { V4AskQuestion } from './agentPanelV4AskModel'
import type { V4QuestionOption } from './agentPanelV4Question'
import type { SendCostAmountUnit } from '../../generationCanvas/spend/sendCostFormat'
import type { PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { PointedAsSent } from '../../../../electron/shared/pointedContext'

/** AI Elements Tool 的七态协议（vendor/aiElementsContract.ts 是它的外部参照）。 */
export type V4ToolStatus =
  | 'input-streaming'
  | 'input-available'
  | 'approval-requested'
  | 'approval-responded'
  | 'output-available'
  | 'output-denied'
  | 'output-error'

/** 助手文本三态（定稿 Vocabulary 板 ②）：流式光标 · 完成（hover 出动作）· 已中断。 */
export type V4AssistantStatus = 'streaming' | 'complete' | 'interrupted'

/** 介入槽的内容体（定稿 Vocabulary 板 ⑤）：一个组件，kind 不同。 */
export type V4InterventionKind =
  | 'approval-irreversible'
  | 'approval-reversible'
  | 'reject-reason'
  | 'spend'
  | 'question'
  | 'plan'
  | 'credential'
  | 'deviation'
  /**
   * 「本该出现一张确认卡，但它没有渲染出来」（2026-09-12）。
   *
   * 它不是一种审批档，是**那条链断了的样子**。宿主投影、工具结果、系统提示词里那句
   * 「此动作会向用户确认」——任何一处**声称**有一张卡在等用户，而槽里什么都没画出来，
   * 就渲这一张，把断在哪里写在脸上。以前那些地方一律 `return undefined`，于是用户
   * 看到的是「模型说请在确认卡里批准」+ 一片空白，只能去猜是不是坏了（2026-09-11 真实反馈）。
   */
  | 'missing-card'

/**
 * 一行收据 / 任务卡 / 思考行的 icon 家族（定稿 Process 板「icon ↔ 动词」表）。
 * icon 标的是**动的那个对象**（文稿 / 时间轴 / 节点 / 图 / 视频 / 音频），不是工具名。
 */
export type V4ActionFamily =
  | 'think'
  | 'document'
  | 'timeline'
  | 'canvas'
  | 'search'
  | 'write'
  | 'image'
  | 'video'
  | 'audio'
  | 'edit'
  | 'transition'
  | 'skill'
  | 'plan'
  | 'export'
  | 'attachment'
  | 'layout'
  | 'spend'
  | 'credential'
  | 'question'

/** composer 的三种视图上下文（空闲 / 运行中排队 / 带引用 chip）。 */
export type ComposerMode = 'idle' | 'running' | 'reference'

/** 权限三档 = 合同里的 approvalPolicy.mode，不是第二份词表。 */
export type PermissionTier = ProjectAgentApprovalPolicy['mode']

/** composer 底栏可弹的四个层，一次只开一个（推理档位 2026-12-05 并进模型菜单，不再单开一层）。 */
export type ComposerPopover = 'model' | 'skill' | 'permission' | 'context'

type V4ChipKind = 'file' | 'skill' | 'prompt' | 'clip' | 'node'
export type V4Chip = Readonly<{ reference?: { url: string; kind:'image'|'video'|'audio'; index?:number }; id?: string; kind: V4ChipKind; label: string; canvasNodeId?: string; versionNo?: number; deleted?: true; description?: string; cover?: string; preview?: { url: string; type: 'image' | 'video' }; illustration?: boolean }>

/** 当前引用绑定主人动作；历史 V4Chip 只读，不携带取消选中。 */
export type V4ComposerReference = V4Chip & Readonly<{
  id: string
  onRemove: () => void
  onClearAll?: () => void
  /** 选中的是时间轴上的一段：画它采用的那一版、裁短后的起点。只给选区取图，不进历史消息和发送快照。 */
  timelineClip?: TimelineClip
}>

export type ToolReceipt = Readonly<{
  /** Exact call identity for row actions; never an authorization record. */
  toolCallId?: string
  /** Host identity for turn timing; never displayed. */
  turnId?: string
  /** 人话动词 + 对象，例如「读取时间轴」。 */
  label: string
  action: V4ActionFamily
  /** 剪辑工具写入，不含读取或通用撤销。图标按具体动作分组，不能用于识别这类回执。 */
  timelineEdit?: true
  status: V4ToolStatus
  /** 跑完了、做成了什么。只有 `done` 写「完成」；旧对话和没给结果的动作缺席，那一行就不写词。 */
  outcome?: LaneActionOutcome
  stopOutcome?: import('../../../../electron/shared/agentLane/laneContracts').LaneStopOutcome
  /** 行中摘要（「3 段 · 9.0s」）。 */
  summary?: string
  /** 还在跑时报的一句进度（「在听 xx，约还要 40 秒」）。写在收起的那一行上，不用点开。 */
  progress?: string
  /** 行尾用时或原因。 */
  trailing?: string
  /** 展开体：给人看的回包正文（没有原始入参 / JSON，见 laneViewModel）。只有「还有内容可看」才带 ›。 */
  output?: string
  /** 结构化工具失败信封（含 code / issues / problem / recoveryAction），透传给折叠误差条。 */
  failure?: LaneToolPublicFailure
  expanded?: boolean
  /** 这一行自己说了改动的结果，单独留在对话里，不折进「用了 N 个工具」。 */
  ownRow?: boolean
  /** 可撤销的改动在行尾多一个「撤销」。 */
  undoable?: boolean
  /** 时间轴改动：行尾多一个「查看」，跳到剪辑面的第一处改动。 */
  jumpable?: boolean
  /** 这次时间轴改动已经撤掉了：行留在原处，只剩灰字。 */
  undone?: boolean
  /** Agent 改完创作者又改过：点「撤销」不替他退，行下面显示这一句。 */
  undoHint?: string
  /** 时间轴改动，要的都照做了：一共改了几处。选中一段时，这一行在属性下面只画成「撤销这 N 处」。 */
  changes?: number
  /**
   * 这一行是**答完的反问**（`laneViewModel` 是唯一产地）。
   *
   * 协议上它仍然是 `output-denied`（lane 只有准 / 不准，带话的 deny 是今天唯一能把一句话
   * 原样送回模型的路），但用户没有拒绝任何东西——他回答了一个问题。所以这一行不红、
   * 不打 ×，读作「已回答 · <他的答案>」。加一个 `V4ToolStatus` 成员会让那个 union 偏离
   * 它登记在案的外部参照（AI Elements 七态），而这一行要改的本来就只是**怎么读**。
   */
  answered?: true
  rereadAfterHandEdit?: true
  /**
   * 宿主确定性给出的一句提示（不是模型说的）：今天只有 3D-BOX 补丁覆盖了用户手调时的
   * 「这次改动覆盖了你在镜头 2 的手调，可撤销」（useDirectorPatchNotices 是唯一产地）。
   * 它画在这一行流水**外面**，收起的过程行也照样看得见。
   */
  notice?: string
  /**
   * 这一行是 `generate` 交出去的那一次出价（工具结果信封里的单号和回号，`laneViewModel` 是唯一产地）。
   * 这一行下面挂这一次生成的那一组镜头（一行一个，实时读节点，点了照样定位；SpendAskSplit 板 chat.rows / chat.receipt），
   * 画在流水行外面、不随过程行收起：出价开着时是等确认的那一批，关了以后同一组下面加一行「✓ 已发出 N 段」。
   */
  generation?: GenerationOffer
  /** 这一行写成（或改过）的那份分镜。这一回合末尾挂着指到它的那一条（`StoryboardPointer`）。 */
  storyboard?: WrittenStoryboard
}>

/** 一次出价：哪一单（`operationId`）的哪一回（`presentationId`）。同一单可以分几回问；升级前的对话没记哪一回，就当最后一回。 */
export type GenerationOffer = Readonly<{ operationId: string; presentationId?: string; stopped?: true }>

/** 写进哪一份。`documentId` = 他说那句话时看着的原稿；缺席 = 在画布 / 剪辑页说的，写出来的是画布上的草稿镜头。 */
export type WrittenStoryboard = Readonly<{ operationId: string; documentId?: string }>

/**
 * 计划卡的一行。`group`：这一行所属的一组（「参考卡 2 张」「镜头 4 个」）——相邻行 group 不同时在它前面印一条小标题。
 * `aside`：同一行右端的灰色小字（模型名），不另起一行——单行一项，6 项不用滚。
 * 分镜表「生成剩余」的确认框用它们分阶段（参考卡先、镜头后）；别处不传 = 不分组，长相与以前一字不差。
 */
export type { PlanRow }

export type InterventionData = Readonly<{
  kind: V4InterventionKind
  /** Concrete quote or gate approval that empty-editor Enter can consume. */
  spendConfirmationId?: string
  title: string
  /** 槽头右端的小字（「不可逆」「可撤销」「付费」「≈ ¥0.48」）。 */
  badge?: string
  summary?: string
  /** 原样待执行的系统命令，一直摆在卡上。 */
  command?: string
  scope?: string
  params?: readonly string[]
  /**
   * 反问的选项。**模型自己写**（标签 + 一句说明 + 可标推荐），形状与解析在
   * `agentPanelV4Question.ts`——那是这条交互的对外契约，不为某一种问题写死。
   */
  options?: readonly V4QuestionOption[]
  /**
   * 多题时的题目表（Approval Card 的「一张卡、若干题、一次一题」）。
   *
   * **缺席 = 一题**，由 `askCardQuestions()` 从 `title` / `options` / `summary` 摊成长度 1，
   * 页码因此自动不显示。今天永远缺席：对外契约（`electron/shared/agentCapabilities/askUser.ts`
   * 的 `askUserInputSchema`）一次只收一题，没有生产者写得出第二题。留着这个字段是因为
   * 卡的整件里本来就有多题，把它从组件里砍掉等于下次要多题时重拼一张卡。
   */
  questions?: readonly V4AskQuestion[]
  selectedOption?: number
  /**
   * 卡挂载时那一行里已经有的字。**缺席 = 空**，这也是生产侧唯一的取值。
   *
   * 它存在是为了让「正在打字」这一态在设计实验室里**画得出来**：那一行的值是组件自己的
   * state（它还没提交，不该进 store），而实验室是静态取景，没有手去敲键盘。同一个理由下
   * `reject-reason` 早就是一个独立 kind（把渐进披露的第二步固定下来），这一条是同一套做法。
   * 不拿它给用户预填答案——替他把话写好，他就只能顺着改（D1）。
   */
  answerDraft?: string
  plan?: readonly PlanRow[]
  /** 付费确认条操作行左侧的整批预估合计（与画布确认卡 / 批量条共用 `PriceTotalsEstimate`，同价整批也始终展示）。 */
  cost?: PriceTotals
  /** 这一下大约多少钱（单次改图等无批量汇总时写在「取消 / 生成」那一行左边，与 `cost` 二选一渲染）。 */
  estimate?: Readonly<{ text: string; unit: SendCostAmountUnit }>
  /**
   * 付费卡的逐镜价格折叠（SpendCardQ1 板 card.per-shot，D5）：已知镜价不同、或混有算不出价的镜时出现，展开每镜一行
   * （镜号 · 模型 · 比例 · 时长 + 那一镜的价）+ 仅含已知项的小计（复用 `priceTotalsForDisplay` + `priceTotalsText`，不标成总价 / Total）。
   * 全部算不出或仅本机跑（无已知价）时整块不出。
   * 已知镜的字就是发送键上那一格（`sendCostText`）；算不出镜印 `—`（`unit: 'none'`，绝不写 0）。
   */
  price?: Readonly<{
    perItem: readonly Readonly<{ label: string; amount: string; unit: SendCostAmountUnit }>[]
    /** 折叠口那句话（「逐镜 · 3 镜」）。 */
    perItemLabel: string
    /** 仅含已知项的小计（`generationCommon.batchPlan.estCost` + `priceTotalsText` 产出，不标成总价 / Total）。 */
    subtotal: Readonly<{
      label: string
      amount: string
    }>
    /** 混有价未知项时接在小计后面的说明（「，另有 N 项没有价格」/「, N more without price」）。 */
    summary?: string
  }>
  /** 付费卡按钮那一行左边：从谁的账户扣、还剩多少，余额不够时还差多少（`spendCardAccount` 产出）。这一下扣多少写在主按钮上。 */
  account?: Readonly<{ text: string; hint: string; url?: string; short?: string }>
  /**
   * 槽头不画那颗 icon。
   *
   * 2026-09-10 用户拍板：切「全自动」那张确认卡标题左边的对勾要删掉。
   * 它是 `approval-reversible` 档统一的「可撤销」记号，而这张卡的标题是一句**问句**
   * （「切到全自动？」）——问句前面顶着一个 ✓ 读起来像「已经切好了」，
   * 记号和它要说的事正好相反。
   */
  hideIcon?: true
  /** 「不要」之后渐进披露的拒绝原因输入。 */
  reasonPlaceholder?: string
  confirmLabel?: string
  /** 主按钮按这一句占住宽度：两格换来换去、换成「去充值」，两颗按钮都不跳，卡也不会因为折行长高。 */
  confirmReserve?: string
  /**
   * 主按钮上的图标：`locate` = 这一下是去画布上那个节点（付费卡「去改镜 N」「去看镜 N」，板 card.failure.go-edit）；
   * `external` = 这一下打开浏览器（余额不够时的「去充值」）。
   */
  confirmIcon?: 'locate' | 'external'
  /** 第二动作（「改一下」「换模型」「去配置」）。 */
  alternateLabel?: string
  /**
   * 决定栏那颗文字否定钮换个说法（付费卡失败时是「先不发了」：收回剩下的出价，板 card.failure.decline）。
   * 缺席 = 「取消」。它做的事不变：拒绝 / 收回 / 停下。
   */
  dismissLabel?: string
  /**
   * 卡上的动作已经交出去、正在一段一段走（付费卡「正在发出 k/N 段」，板 card.progress）：动作行不再摆主按钮，
   * 只印这一句（怎么停下）+「取消」；标题前是转圈，卡不装成还在等人点（外框回到普通纸面）。
   */
  progress?: Readonly<{ hint: string }>
  /**
   * 这张卡在说一件没成的事（付费卡某一镜没发出去 / 参数被拒 / 结果不确定，板 card.failure）：标题前一个警示图标、外框换警示色。
   * 失败留在卡里，不弹第二张卡、不只靠一条会飘走的提示。
   */
  failed?: true
  /**
   * 卡上有一下动作正在路上（付费卡「生成」还没回来）：主按钮置灰——这一两秒里再点它本来就不会生效，
   * 置灰是让「不生效」看得见，而不是点了没反应。否定钮不在其中：它任何时候都能停。
   */
  actionsDisabled?: true
}>

/** 翻页器那一格（反问卡多题时的 `‹ 2/4 ›`）。只有一项时调用方不传，整行不渲染。 */
export type V4PagerState = Readonly<{ index: number; total: number }>

/**
 * 对话流里的一条 = 一个积木。壳不认识内容，只按 `kind` 派发。
 *
 * 这里**没有** `suggestion`（2026-09-21 按 P1 删）：它曾是「缺参数」想象中的第二个家
 * ——助手文本 + 一排 chip，长在对话流里。但缺参数 2026-09-12 起就走介入槽的反问卡了
 * （`interventionKindOf`），这一支从此**零生产者**：类型在、组件在、`AgentPanelV4Panel`
 * 里的分支也在，只是全仓没有任何一行代码构造得出它。反问已经有家了，这是第二份。
 */
export type V4FlowItem = { readonly identity?: string } & (
  // `aboutClipId` = 说这句话时在片子里选着的那一段，气泡最前面写它叫什么。
  // `pointed`：这句话里指着的几样，发的那一刻各是什么样。片子后来怎么改，标签都照它写。
  | { kind: 'user'; text: string; chips?: readonly V4Chip[]; aboutClipId?: string; pointed?: PointedAsSent }
  // 一回合**一个**气泡：模型一轮回复在传输上是「一条消息里的若干块」（text / tool-call / text…），
  // 一块一个气泡等于把一个人说的一段话切成三句话（`laneViewModel.mergeAssistantTextPerTurn` 是唯一产地）。
  // `skill` = 这一轮挂着的技能名，印在气泡头上当凭据；缺席 = 这一轮没挂技能，不是「不知道」。
  // `picturesUnseen` = 这一轮有图它没看到，气泡下面照实写出来、旁边能换型号。
  | { kind: 'assistant'; text: string; status: V4AssistantStatus; continuationEntryId?: string; retryInputEntryId?: string; skill?: string; picturesUnseen?: 'refused' | 'unsupported' }
  | { kind: 'thinking'; label: string; meta: string; text?: string; streaming?: boolean; retry?: LaneRetry }
  | { kind: 'tool'; receipt: ToolReceipt }
  // 前面的对话在这里整理成了要点（拍板图 05 / 13）。`text` 是给他看的那份，原话照旧在它上面。
  // `source` = 能改时的原文（没遮密钥、没截短）；`entryId` 是存回去时认的那一条。
  | { kind: 'tidied'; text: string; entryId: string; source?: string }
  // 同一个工具连着调 N 次时，N 行收据折成的那一行（`agentPanelV4Collapse.ts` 是唯一产地）。
  // 它**不是**第九个积木：展开体里逐条渲染的就是普通的一行收据。
  | {
      kind: 'tool-group'
      label: string
      action: V4ActionFamily
      status: V4ToolStatus
      /** 每一条都是同一个结果时才有。 */
      outcome?: LaneActionOutcome
      count: number
      /** 行尾那句「全部失败 / 3 次失败 / 全部完成」。 */
      trailing: string
      /** 第一条失败的原因短句。全成功时没有。 */
      reason?: string
      receipts: readonly ToolReceipt[]
    }
  // 一轮落定后仍没做成的那一步：原因写全、带「重来」。同一步连着没成几次也只这一行（count）。
  | { kind: 'tool-failed'; receipt: ToolReceipt & { summary: string }; count: number }
  // 反复试的过程里，模型说给自己听的那几段。收起态就是助手文本的一个状态。
  | {
      kind: 'process'; label: string; segments: readonly string[]; running?: boolean; toolCount?: number; retries?: number; elapsed?: string
      /** 哪一步没成（「生成没成」）：只算**还没解决**的失败，回合落定后才有。写在收起的那一行上，过程行不自己展开。 */
      failed?: string
      /** 他叫停或关了软件，停在这儿：`label` 就是停在哪、怎么接着来那一句。不是失败。 */
      stopped?: true
      /** 回合**进行中**、这一步正在重来时，展开过程行才看见的那句灰字。 */
      retryNote?: string
      details?: readonly { item: V4FlowItem; index: number }[]
    }
  | {
      kind: 'error'; reason: string; action?: string; turnId?: string
      /** 错误已被自动重试化解：画成一行灰字，不是红卡。 */
      recovered?: true
      /** 服务商原始报文（只给 effect 记日志用，不进界面）与 pi 的「瞬时」判断。 */
      raw?: string
      transient?: true
      /** 看门狗 / pi 自己判的那几类（不是服务商原话）；在就不记「认不出」日志。 */
      fault?: LaneAssistantFault
    }
)

export type QueueRowData = Readonly<{
  title: string
  /** 已经发出去、还排着的那句：里头指到的东西当时叫什么。 */
  pointed?: PointedAsSent
  status: 'queued' | 'running' | 'complete' | 'draft'
  /** 行尾动作（插队 / 删 / 立即中断）。 */
  actions?: readonly string[]
  actionsDisabled?: boolean
  destructiveAction?: string
}>

type ChatEstimate = 'unknown' | 'local' | Readonly<{ amount: string }>

/**
 * 这段对话装了多少（圈）、花了多少、怎么整理。数是主进程 `laneContextMeter` 量的，`laneViewModel` 只换成能印的字。
 * 缺一项就是没有这个数，那一处不画，不拿 0 顶。
 */
export type ContextUsage = Readonly<{
  /** 占了百分之几，最多 100。缺 = 模型没写能装多少。 */
  percent?: number
  /** 刚整理完、供应商还没报新的数：前面写「≈」。 */
  estimated?: true
  /** 现在装了多少（「33.7K」）。缺 = 这段还没聊过，本片仍可能有保留的对话。 */
  used?: string
  /** 关了自动、又真装满了：先别发，等他整理。 */
  full?: true
  /** 三类各占百分之几，加起来等于 `percent`。 */
  parts?: Readonly<{ film: number; talk: number; other: number }>
  /** 上一句、当前对话、本片保留的对话分别预估。没有读数的范围不显示。 */
  turnCost?: ChatEstimate
  cost?: ChatEstimate
  projectCost?: ChatEstimate
  tidyAt: LaneTidyAt
  /** 现在整理一次多少钱。`nothing` = 还没有可整理的旧消息。 */
  tidyCost: 'nothing' | 'unknown' | 'free' | Readonly<{ amount: string }>
}>

/**
 * 两档 → 合同的 `mode`（2026-10-12 用户拍板：请求批准 / 直接生成；旧「每步问 / 自动改 / 全自动」已删，
 * 旧值的迁移只在主进程 `normalizeAgentApprovalPolicySettings` 一处）。
 *
 * 档位只是「词 → 合同」的映射；谁来判「花钱要不要问」不在这里：带 Run 的入口只有
 * `directGenerationBrakes.spendDecisionByPolicy`（档位 + 两个刹车）。这里没有第二个答案。
 */
export const PERMISSION_POLICIES: Readonly<Record<PermissionTier, ProjectAgentApprovalPolicy>> = {
  request: { mode: 'request' },
  direct: { mode: 'direct' },
}

/** 档位顺序（面板上从左到右）。 */
export const PERMISSION_TIERS: readonly PermissionTier[] = ['request', 'direct']

/** 默认「请求批准」。 */
export const DEFAULT_PERMISSION_TIER: PermissionTier = 'request'

/**
 * 剪辑页右边只有一张卡：什么都没选，头上写片子多长，下面是对话；选中一段，换成 `side`（那一段的属性，自带头），
 * 对话流和它的头藏在后面不卸载，读到哪、展开了什么都还在，这次说的话在属性下面露着。
 */
export type V4PanelCard = Readonly<{
  title: string
  detail?: string
  /** 头右边那颗「×」：选中好几段时退回整条片子。 */
  close?: Readonly<{ label: string; onClose: () => void }>
  side?: ReactNode
  /** 下面那一问一答只露这张卡打开以后说的。 */
  onlyNewTalk?: boolean
  placeholder: string
}>

/** 对话流里某一条的动作。`index` 是流内序号——调用方用它换回宿主的 itemId。 */
export type V4FlowHandlers = Readonly<{
  onCopy?: (text: string) => void
  onRetry?: (index: number) => void
  onContinue?: (index: number) => void
  onUndoTool?: (toolCallId: string) => void
  onShowTool?: (toolCallId: string) => void
  onErrorAction?: (index: number) => void
  /** 对话太长那条错误上的「新对话」。 */
  onNewThread?: (index: number) => void
  /** 失败行上的「反馈」。宿主接了才画那颗钮（#789 的规矩：画出来的必须接得上）。 */
  onFeedback?: (index: number, reason: string, problem: NomiProblemIdentity, turnId?: string) => void
  /** 存他改过的要点。存成了才返回 true。 */
  onSaveNotes?: (entryId: string, text: string) => Promise<boolean>
  /** 他正在改要点（这时先别整理）。 */
  onEditNotes?: (editing: boolean) => void
}>

export type V4QueueHandlers = Readonly<{
  onAction?: (rowIndex: number, action: string) => void
  onDestructiveAction?: (rowIndex: number) => void
}>
