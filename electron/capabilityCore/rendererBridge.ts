// 能力核 · 主进程 → 运行中渲染层的「请求/应答」桥（A 模式实时桥接的地基）。
//
// 此前能力核只有渲染层 → 主进程的单向上报（active-project），没有反向通道：主进程写完工程
// 既不通知界面、也没法弹「需要用户确认」的 UI。这条桥补上反向请求——主进程把一条 {id,op,payload}
// 发给当前窗口，渲染层处理后经 nomi:capability:apply-reply 带同一 id 回结果，按 id 配对 resolve。
//
// 不变量：
// - 只发给「当前主窗口」的 webContents（setRendererTarget 注入）；窗口不在/销毁 → 立即 reject（调用方降级）。
// - 只在渲染层**宣告就绪**之后才真正发出（preload 的 capability.onApply 挂上处理器时发 apply-ready）。
//   之前到的请求排队，就绪后按到达顺序发；主帧提交新文档（重载）即复位，等新文档再宣告。
//   2026-12-17：窗口刚加载完、界面还没挂处理器时就到的请求曾被静默丢掉，主进程干等 30s 超时
//   （mcp-key-window 夜跑红）。现在「发给一个没人接的界面」在结构上发不出去。
// - 每次请求带超时，超时即 reject 并清理 pending（绝不无限挂——这正是要根治的「卡死」）。
//   超时从请求到达起算，排队时间也算在内。
// - 付费确认走它时：confirmed=true 只可能来自渲染层那条 reply（真人点确认后由 preload 发），
//   外部 MCP 进程够不到这条 IPC，故「真人确认才花钱」的信任边界不破。
import { captureRendererObserver } from './rendererRequestObservation'
import { ipcMain, type WebContents } from 'electron'
import { assertTrustedFireAndForget, assertTrustedSender } from '../ipcSenderGuard'
import { logWarn } from '../logging/logger'
import type { ToolInputIssue } from '../shared/agentLane/toolInputIssues'
import type { CapabilityApplyReply } from '../shared/capabilityApplyReply'

const CAPABILITY_APPLY_CHANNEL = 'nomi:capability:apply'
export const CAPABILITY_APPLY_REPLY_CHANNEL = 'nomi:capability:apply-reply'
/**
 * preload 挂上 / 摘掉 apply 处理器时发，payload `{ ready: boolean }`。
 * 注册处写的是同值字面量：check:ipc-sender-binding 按字面量认通道身份，写常量会落进 `<dynamic>`。
 */
export const CAPABILITY_APPLY_READY_CHANNEL = 'nomi:capability:apply-ready'

export class RendererUnavailableError extends Error {
  constructor(message = 'Nomi 窗口不可用') {
    super(message)
    this.name = 'RendererUnavailableError'
  }
}

class RendererApplyError extends Error {
  readonly code?: string
  readonly details?: Readonly<{ issues: readonly ToolInputIssue[] }>
  constructor(message: string, rejected?: readonly ToolInputIssue[]) {
    super(message)
    this.name = 'RendererApplyError'
    if (rejected?.length) Object.assign(this, { code: 'capability_input_invalid', details: { issues: rejected } })
  }
}

/** 窗口说：要改的那个项目此刻不在我这儿。它没有执行（见 shared/capabilityApplyReply）。 */
export class ProjectNotOpenInWindowError extends RendererApplyError {}

/** 送到了，时限里没答。 */
class RendererNoReplyError extends RendererApplyError {}

/** 窗口这一刻没答上来（没就绪 / 正在重载 / 忙得没回）：过会儿再问会好。它答了、说不行的不算。 */
export const rendererDidNotAnswer = (error: unknown): boolean =>
  error instanceof RendererUnavailableError || error instanceof RendererNoReplyError

let target: WebContents | null = null
let seq = 0

/** 某份渲染层文档宣告「apply 处理器已挂好」时的身份：请求只发给这一帧，回复也只认这一帧。 */
type ReadyDocument = { frameRoutingId: number; origin: string }

/**
 * pending 条目记下收件人：webContents 在**到达这一刻**定格（之后换窗口也不改投），
 * frame/origin 在**真正发出那一刻**取自收件方的就绪宣告。
 *
 * 为什么必须记：请求是定向发给 target 那个 webContents 的，但回复通道此前只按 id 配对——任何
 * renderer/frame（如被打开的第三方页面、devtools 里的 frame）都能抢先发一条同 id 的 apply-reply
 * 冒充答复。付费确认的 confirmed=true 正走这条桥（见文件头「不变量」），所以这是信任缺口，
 * 不是洁癖：伪造一条 {ok:true,result:{confirmed:true}} 等于替真人点了确认。
 */
type PendingEntry = {
  observe?: ReturnType<typeof captureRendererObserver>
  finishObservation?: (result: unknown) => void
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  /** 清掉这条 pending 的一切副作用（定时器 / map 条目）。恰好调用一次。 */
  settle: () => void
  /** 到达这一刻的收件人对象本身。换窗口时用它判断「这条还在不在原来那个界面上」。 */
  recipient: WebContents
  webContentsId: number
  /** 这条请求在等**真人做决定**（没有墙钟期限，见 requestRendererDecision）。 */
  awaitsHumanDecision: boolean
  message: { id: number; op: string; payload: unknown }
  /** null = 还在排队等收件方就绪；发出后是那一刻的收件文档身份。 */
  delivered: ReadyDocument | null
}
const pending = new Map<number, PendingEntry>()
let ipcListenersBound = false

/** 每个收件 webContents 一份：当前文档有没有宣告就绪。生命周期监听只挂一次，不随请求增长。 */
type RecipientState = { ready: ReadyDocument | null }
const recipients = new WeakMap<WebContents, RecipientState>()

/** 真 WebContents 都有这几个方法；测试里的假对象可能没有，故按存在与否降级。 */
type RecipientEvents = {
  on?: (event: string, listener: () => void) => void
  once?: (event: string, listener: () => void) => void
}

type Deadline =
  /** 渲染层是自己在干活（读写 store、渲染分镜…）：等太久就是它卡住了，超时即失败。 */
  | { kind: 'timeout'; ms: number }
  /** 渲染层在等**人**：没有期限，只在那个界面真的没了的时候 fail-closed。 */
  | { kind: 'until-recipient-gone' }

function frameOrigin(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'file:' ? 'file://' : parsed.origin
  } catch {
    return null
  }
}

/** 收件方这份文档没了：发出去的那些不会再有回复，排队的那些也送不到它了。 */
function failRecipientRequests(contents: WebContents, scope: 'delivered' | 'all', message: string): void {
  for (const entry of [...pending.values()]) {
    if (entry.recipient !== contents) continue
    if (scope === 'delivered' && !entry.delivered) continue
    entry.settle()
    entry.reject(new RendererUnavailableError(message))
  }
}

function recipientState(contents: WebContents): RecipientState {
  const known = recipients.get(contents)
  if (known) return known
  const state: RecipientState = { ready: null }
  recipients.set(contents, state)
  const events = contents as unknown as RecipientEvents
  // 主帧提交了新文档（重载 / 导航）：旧文档连同它挂的处理器一起没了，等新文档自己再宣告。
  // 用提交事件，不用 did-start-navigation：被 will-navigate 拦下的导航也会先发 start，
  // 那时旧文档还活着却不会再宣告一次，请求就会永远排队（canvasReadSurfaceIpc 为同一件事做了隔离期）。
  events.on?.('did-navigate', () => {
    state.ready = null
    failRecipientRequests(contents, 'delivered', 'Nomi 界面重新加载了，这一步没有完成')
  })
  // 等真人决定的请求没有墙钟期限，靠「收件的那个渲染层还在不在」收尾；排队中的同样送不到了。
  events.on?.('render-process-gone', () => {
    state.ready = null
    failRecipientRequests(contents, 'all', 'Nomi 窗口已关闭，这一步没有被确认')
  })
  events.once?.('destroyed', () => {
    state.ready = null
    failRecipientRequests(contents, 'all', 'Nomi 窗口已关闭，这一步没有被确认')
  })
  return state
}

/** 主进程在创建/销毁主窗口时调用，登记/清除当前可达的渲染层。 */
export function setRendererTarget(webContents: WebContents | null): void {
  target = webContents
  // 监听在这里就绑上：界面通常在任何请求到来之前就宣告就绪，那一声不能落空。
  if (webContents) {
    ensureIpcListeners()
    recipientState(webContents)
  }
  // 换了窗口（或者没有窗口了）＝ 那张卡连同承载它的界面一起没了。等真人决定的请求没有墙钟期限，
  // 只能在这里 fail-closed 收尾，否则它会永远挂着；而调用方拿到的必须是「没确认」，不是「确认了」。
  // 还在排队的请求也一样：它要去的那个界面已经不是主窗口了。
  for (const entry of [...pending.values()]) {
    if (entry.recipient === webContents) continue
    if (entry.delivered && !entry.awaitsHumanDecision) continue
    entry.settle()
    entry.reject(new RendererUnavailableError('Nomi 窗口已关闭，这一步没有被确认'))
  }
}

export function isRendererAvailable(): boolean {
  return Boolean(target && !target.isDestroyed())
}

/** Main-process identity used when a renderer gesture is attested for a challenge. */
export function rendererTargetIdentity(): { webContentsId: number; frameId: number; origin: string } | null {
  if (!target || target.isDestroyed()) return null
  return { webContentsId: target.id, frameId: 0, origin: 'app://nomi' }
}

function deliver(entry: PendingEntry, document: ReadyDocument): void {
  entry.delivered = document
  try {
    entry.finishObservation = entry.observe?.()
    entry.recipient.send(CAPABILITY_APPLY_CHANNEL, entry.message)
  } catch (error) {
    entry.settle()
    entry.reject(error instanceof Error ? error : new RendererApplyError(String(error)))
  }
}

function ensureIpcListeners(): void {
  if (ipcListenersBound) return
  ipcListenersBound = true
  // 就绪宣告只认主窗口主帧（来源守卫），且一份文档只能宣告**它自己**就绪——
  // 伪造者最多让请求发给一个没挂处理器的界面，回复照样要过下面的来源绑定。
  ipcMain.on('nomi:capability:apply-ready', (event, message: { ready?: unknown } | undefined) => {
    if (!assertTrustedFireAndForget(event, CAPABILITY_APPLY_READY_CHANNEL, assertTrustedSender)) return
    const contents = event.sender
    const state = recipientState(contents)
    const frameRoutingId = event.senderFrame?.routingId
    const origin = frameOrigin(event.senderFrame?.url)
    if (message?.ready !== true || typeof frameRoutingId !== 'number' || !origin) {
      state.ready = null
      return
    }
    const document: ReadyDocument = { frameRoutingId, origin }
    state.ready = document
    for (const entry of [...pending.values()]) {
      if (entry.recipient === contents && !entry.delivered) deliver(entry, document)
    }
  })
  ipcMain.on(CAPABILITY_APPLY_REPLY_CHANNEL, (event, payload: CapabilityApplyReply) => {
    const id = Number(payload?.id)
    const entry = pending.get(id)
    if (!entry) return
    // 来源绑定：回复必须来自当初收件的那个 webContents + 那个 frame。不匹配 → **丢弃**，
    // 既不 resolve 也不 reject——若 reject，伪造者就能把真请求打成失败（拒绝服务）；丢弃则让
    // 真答复或超时正常收尾。还没发出的请求不可能有真回复。
    const senderId = event.sender?.id
    const frameRoutingId = event.senderFrame?.routingId
    const senderOrigin = frameOrigin(event.senderFrame?.url)
    const expected = entry.delivered
    if (!expected || senderId !== entry.webContentsId || frameRoutingId !== expected.frameRoutingId || senderOrigin !== expected.origin) {
      logWarn('capability', 'apply-reply-dropped-unexpected-sender', {
        id,
        sender: `${senderId}/${frameRoutingId}`,
        expected: expected ? `${entry.webContentsId}/${expected.frameRoutingId}` : 'not-delivered',
      })
      return
    }
    entry.finishObservation?.(payload.ok ? payload.result : undefined)
    entry.settle()
    if (payload.ok) entry.resolve(payload.result)
    // preload 收到时处理器槽是空的（摘掉与重挂之间）：这一步没执行，按「界面没有就绪」报。
    else if ('unavailable' in payload) entry.reject(new RendererUnavailableError('Nomi 界面这时没有挂好处理器，这一步没有执行'))
    else {
      const message = payload.error || '渲染层处理失败'
      entry.reject(payload.projectNotOpen ? new ProjectNotOpenInWindowError(message) : new RendererApplyError(message, payload.rejected))
    }
  })
}

/**
 * 向渲染层发一条请求并等其应答。timeoutMs 内无应答即 reject（不挂死）。
 * 窗口不可用立即 reject（RendererUnavailableError），调用方据此降级到 B 模式（直写盘）。
 *
 * 只用于**渲染层自己干得完**的活。要等人按按钮的用 `requestRendererDecision`。
 */
export function requestRenderer(op: string, payload: unknown, timeoutMs: number): Promise<unknown> {
  return dispatch(op, payload, { kind: 'timeout', ms: timeoutMs })
}

/**
 * 等**真人做决定**的请求（付费确认、方案确认、生成闸确认）：**没有墙钟期限**。
 *
 * 2026-09-11 用户拍板：审批卡永不因空闲超时。卡片那边的倒计时已经删了，这里再留一个 60/65s
 * 兜底，就等于把倒计时搬到用户看不见的地方——卡还好端端在屏幕上，请求却早已被替他答成「否」；
 * 他三分钟后按下「生成 ¥0.50」，reply 因为 pending 已被删而被静默丢弃，界面一动不动。
 * 那是这轮要根治的形态本身，只是藏在了主进程里。
 *
 * 活性没有丢，只是判据从「等了多久」换成「收件的那个渲染层还在不在」：窗口销毁 / 渲染进程没了 /
 * 主窗口被换掉 / 卡所在的界面重新加载 → 立即 reject（fail-closed，调用方一律当作未确认）。
 * 人还在看着卡的时候，永远等下去。
 */
export function requestRendererDecision(op: string, payload: unknown): Promise<unknown> {
  return dispatch(op, payload, { kind: 'until-recipient-gone' })
}

function dispatch(op: string, payload: unknown, deadline: Deadline): Promise<unknown> {
  ensureIpcListeners()
  if (!target || target.isDestroyed()) {
    return Promise.reject(new RendererUnavailableError())
  }
  const recipient = target
  const state = recipientState(recipient)
  const id = (seq += 1)
  return new Promise<unknown>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const entry: PendingEntry = {
      observe: captureRendererObserver(),
      resolve,
      reject,
      settle: () => {
        if (timer) clearTimeout(timer)
        pending.delete(id)
      },
      recipient,
      webContentsId: recipient.id,
      awaitsHumanDecision: deadline.kind === 'until-recipient-gone',
      message: { id, op, payload },
      delivered: null,
    }
    pending.set(id, entry)
    if (deadline.kind === 'timeout') {
      const seconds = Math.round(deadline.ms / 1000)
      timer = setTimeout(() => {
        entry.settle()
        reject(entry.delivered
          ? new RendererNoReplyError(`渲染层无响应（${seconds}s 超时）`)
          : new RendererUnavailableError(`Nomi 界面 ${seconds}s 内没有就绪，这一步没有送到`))
      }, deadline.ms)
    }
    if (state.ready) deliver(entry, state.ready)
  })
}
