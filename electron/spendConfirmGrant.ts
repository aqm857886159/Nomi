// 「问一次人 → 铸一颗令牌」的**唯一那条链**（2026-09-12 抽出）。
//
// ── 它在解决哪个真实摩擦 ──
//
// 主进程里自己问人、自己铸令牌的花钱动作，今天只剩用户在画布上点一下就跑起来的一整批调用（视频拆解）。
// 外部 agent 那一条（`capabilityCore/gateway.ts` 的 confirmSpend）随 core.generateOnProject 一起删了（2026-10-05）。
// 问人这一段必须一模一样：
//
//   prepareSpendQuote（把这次会真正发出的**每一次**调用摆成一行）
//     → 弹卡问人（`spend.confirm`，卡永不因空闲超时）
//     → takeSpendQuote（同一张报价再也铸不出第二颗令牌）
//     → mintSpendGrant（确认过的报价由主进程一次性取回并绑定到令牌）
//
// 让第二个调用方自己再写一遍，两条链就会各自漂移，而漂移的地方是**钱**。所以这里只有一个函数。
//
// ── 批量语义（2026-09-12 用户拍板「确认一次，这一批跑完」）──
//
// `lines` 是**这次动作会发出的每一次付费调用**，一行一次：拆解 12 镜 = 12 行画面 + 1 行转写。
// 用户看到的是**这一批的总价**，点一次；`assertAndConsumeQuotedSpend` 随后逐次扣减，
// 扣完为止——不会为第 2 镜再弹一张卡，也不会让第 14 次调用白跑。
import { mintSpendGrant } from './spendGrant'
import { prepareSpendQuote, takeSpendQuote } from './spendQuote'
import { requestRendererDecision } from './capabilityCore/rendererBridge'
import type { SpendQuoteInput } from './shared/contracts/spendQuote'

export type SpendConfirmationRequest = {
  /** 这次付费挂在哪个节点上（令牌按节点记预算，防「批准 A 借令牌生成 B」）。 */
  nodeId: string
  projectId?: string
  projectName?: string
  /** 卡上那句「要生成什么」（`image`/`video`/`audio`/`text`/`deconstruct`）。 */
  intent: string
  /** 卡上「模型」那行显示谁（批量取第一行即可，同一批本来就同源）。 */
  vendor: string
  modelKey: string
  prompt?: string
  /** 这次动作会真正发出的每一次付费调用，一行一次。 */
  lines: SpendQuoteInput[]
  /**
   * 一次动作里分几条腿、各用哪个模型（拆解 = 读图 + 转写，2026-10-18 拆解前选模型）。给了，卡上每条腿一行；
   * 不给，卡上就是上面 vendor / modelKey 那一行（生成类动作只有一条腿）。
   */
  legs?: ReadonlyArray<{ role: 'vision' | 'transcribe'; vendor: string; modelKey: string }>
  /**
   * 这一批调用不超过这个数时不弹卡：用户点的那一下、或者他叫助手去拆的那一句，本身就是确认。超过才弹，卡上说清次数。
   * 不给 = 每次都弹。只给「他自己要的、调用次数开跑前才知道」的动作用（拆解：2026-10-18 用户拍板「短片不弹，长片才弹」，
   * 助手替他拆走同一条路、同一个数）。
   * 令牌照铸、报价照取：跳过的只是问人那一步，主进程的逐次扣减与上限一样不少。
   */
  askWhenCallsAbove?: number
  /**
   * 每个节点允许发起几次 vendor 请求。缺省 = `spendGrant` 的默认（1 首发 + 2 自动重试），
   * 审片环的重生就吃这份余量。**批量调用方必须显式给 `lines.length`**：一行一次，
   * 报价里没有的那一次不该有预算。
   */
  maxAttemptsPerNode?: number
}

/**
 * 弹卡问人，点了确认就铸一颗覆盖 `lines` 全部调用的令牌；没点/窗口没了 → `null`（fail-closed）。
 * **不吞错**：渲染层不可用会抛 `RendererUnavailableError`，由调用方决定是拒发还是报给用户。
 */
export async function confirmSpendAndMintGrant(request: SpendConfirmationRequest): Promise<string | null> {
  // 内部不变量断言（用户读不到）：没有要花的钱就不该铸令牌。
  if (!request.lines.length) throw new Error('confirmSpendAndMintGrant: lines is empty')
  const quote = prepareSpendQuote(request.lines)
  const askUser = request.askWhenCallsAbove === undefined || quote.lines.length > request.askWhenCallsAbove
  const reply = !askUser ? { confirmed: true } : (await requestRendererDecision('spend.confirm', {
    projectId: request.projectId,
    projectName: request.projectName,
    nodeId: request.nodeId,
    intent: request.intent,
    vendor: request.vendor,
    modelKey: request.modelKey,
    prompt: request.prompt ?? '',
    quote,
    // 这张卡覆盖几次调用。批量确认的卡必须说出这个数——用户点的是「这一批」，
    // 而卡上只有一个总价时，他无从知道这一下批掉了 1 次还是 13 次。
    callCount: quote.lines.length,
    ...(request.legs ? { legs: request.legs } : {}),
  })) as { confirmed?: boolean } | null
  if (reply?.confirmed !== true) return null
  // 真人点确认（或点「拆解」那一下、且在免问次数内）才到这里；消费仍在 runTask 的硬闸（信任边界不破）。
  return mintSpendGrant({
    nodeIds: [request.nodeId],
    ...(request.maxAttemptsPerNode ? { maxAttemptsPerNode: request.maxAttemptsPerNode } : {}),
    quote: takeSpendQuote(quote.quoteId),
  })
}
