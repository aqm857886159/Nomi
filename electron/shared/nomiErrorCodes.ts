import type { NomiErrorCode } from "./observability/errorTaxonomy";

// Nomi 自有错误的**机器可读码**（electron-free：主进程 throw、渲染层 classify 都要引，且要能被
// 打包后的裸 Node MCP launcher require，故零 electron/node 顶层导入）。
//
// 为什么要它（root-cause，替换「按中文文案子串分类」那一族）：
//   主进程某处 throw 一句中文人话（如「素材超过所有上传通道的大小上限」），渲染层 classifyError 靠
//   对这句人话做子串匹配把它归成 asset-too-large。两端用**同一句中文人话**当协议——那句一旦被
//   i18n 化 / 改词，分类当场断，而单测多半还绿（喂的就是写死的中文）。典型的「本地看不出、线上换语言才炸」。
//
// 解法与 vendorHttp.ts 的 VENDOR_ERROR_IPC_MARKER 同构：在 message 里嵌一段**稳定的码标记**，
// 它不随人话翻译而变。throw 端 tagNomiError(code, humanMessage) 前缀标记；classify 端
// matchNomiErrorCode(raw) 只认码；展示端 stripNomiErrorCode(raw) 把标记剥掉、只留人话。
// 标记走 message 字符串，因此能穿透 Electron IPC 的 rejection（和 vendor marker 一样，IPC 只剩 message）。

export type { NomiErrorCode } from "./observability/errorTaxonomy";

/**
 * 每个码的话是不是**只在提交之前才成立**（穷举：新增一个码不回答这一问，typecheck 就红）。
 *
 * true = 码的话是「请求还没发出去 / 服务商没被请求到 / 可以放心重新生成」。这些码的生产者（素材本地化、
 * vendorHttp 出站守卫……）被提交和查询共用、不知道自己在哪个阶段，所以取回出口（taskResultQuery.retrievalStageError）
 * 按这张表把它们改挂成取回阶段码：任务已经提交、钱已经花了之后，任何界面都不许再说「没发出去、重新生成吧」
 * （⑬，用户 2026-10-22 拍板）。false = 取回阶段的码，或两个阶段说法都成立（本机处理、服务商地址跳转）。
 */
export const NOMI_ERROR_ONLY_BEFORE_SUBMIT: Readonly<Record<NomiErrorCode, boolean>> = {
  'model-config': true,
  'asset-too-large': true,
  'asset-upload-failed': true,
  'asset-invalid': true,
  // 主进程在 runTask 碰任何网络之前拒发（referenceResidueGuard）：只有提交前这一个生产者，话是「没发出去、重新点生成」。
  'reference-not-in-use': true,
  // 请求构造阶段拒发（只有提交前这一个生产者：create 操作的参数翻译），话是「没发出去、换个比例再生成」。
  'aspect-ratio-unsupported': true,
  'outbound-blocked-credential-origin': true,
  'credential-redirect': false,
  'output-unreadable': false,
  'submission-unknown': true,
  'output-retrieval-failed': false,
  // 发送前守卫：请求还没发出去，每一道守卫自己说得出为什么（2026-12-23）。
  'api-key-missing': true,
  'model-not-published': true,
  'reference-limit-exceeded': true,
  'reference-unsendable': true,
  'custom-script-failed': true,
  'custom-script-stalled-local': true,
  // 回话已经到手、重放脚本停不下来：请求早发出去了。
  'custom-script-stalled': false,
  'model-disabled': true,
  'model-paused': true,
  // 拆参考片：选的模型看不了图 / 听不了对白，或者一个能用的都没有。
  'unfit-model': true,
  // 报过价以后价变了：后面的没有再发。
  'price-changed': true,
  'request-header-invalid': true,
  'network-not-ready': true,
  'connector-invalid': true,
  'reference-missing': true,
  'local-processing': false,
  'retrieval-query': false,
  'retrieval-parse': false,
  'retrieval-download': false,
  'retrieval-timeout': false,
  'retrieval-unavailable': false,
}

/** 发送前守卫给出的原因：花钱卡按这张表认「为什么没发出去」，和节点卡读同一个码。 */
export const PRE_SEND_REASON_CODES: ReadonlySet<string> = new Set<NomiErrorCode>([
  'api-key-missing', 'model-not-published', 'model-disabled', 'model-paused', 'reference-limit-exceeded', 'reference-unsendable',
  'reference-missing', 'custom-script-failed', 'custom-script-stalled-local', 'request-header-invalid', 'network-not-ready', 'connector-invalid', 'asset-invalid', 'asset-upload-failed', 'asset-too-large',
])

const MARKER_PREFIX = 'NOMI_ERR::'
const MARKER_SUFFIX = '::'
// 码只用 [a-z-]，标记形如 `NOMI_ERR::asset-too-large:: <人话>`；正则据此从任意位置抠出码。
const MARKER_RE = /NOMI_ERR::([a-z-]+)(?:\?([^:\s]*))?::/

/** throw 端：给人话消息前缀一段稳定码标记。返回的字符串照旧可读（标记在最前，人话紧随）。 */
export function tagNomiError(code: NomiErrorCode, humanMessage: string, params?: Readonly<Record<string, string>>): string {
  // 插值跟着码走在同一段标记里（编码后不含冒号和空白），于是 IPC、任务账、节点存盘带的都是同一份。
  const suffix = params ? `?${encodeURIComponent(JSON.stringify(params))}` : ''
  return `${MARKER_PREFIX}${code}${suffix}${MARKER_SUFFIX} ${humanMessage}`
}

/**
 * 把一段文本按同一个改写过一遍，标记里编码着的插值先解开再改写（抹除核用：编码后的路径 / 链接 / 密钥按形状认不出来）。
 * 插值没被改就原字节不动；读不出（被长度上限截断）整段换成 `unreadable`。
 */
export function mapNomiErrorText(text: string, map: (plain: string) => string, unreadable: string): string {
  const params = (encoded: string): string => {
    try {
      let changed = false
      const next = Object.entries(JSON.parse(decodeURIComponent(encoded)) as Record<string, unknown>).map(([key, value]) => {
        const mapped = typeof value === 'string' ? map(value) : value
        changed ||= mapped !== value
        return [key, mapped]
      })
      return changed ? encodeURIComponent(JSON.stringify(Object.fromEntries(next))) : encoded
    } catch {
      return unreadable
    }
  }
  // 奇数段是捕获到的插值。
  return text.split(/(?<=NOMI_ERR::[a-z-]+\?)([^:\s"\\]+)/).map((part, index) => (index % 2 ? params(part) : map(part))).join('')
}

/** 标记里带的插值；没有 / 读不出 = 空。 */
export function nomiErrorParams(message: string): Record<string, string> {
  const encoded = MARKER_RE.exec(String(message || ''))?.[2]
  if (!encoded) return {}
  try {
    return JSON.parse(decodeURIComponent(encoded)) as Record<string, string>
  } catch {
    return {}
  }
}

/** 「这一次问不了」那一句（查询方抛、账本存都用它）：固定英文，不带任何外部原文。给人看的话在词表里，按码选。 */
export const RETRIEVAL_UNAVAILABLE_MESSAGE = tagNomiError('retrieval-unavailable', 'Nomi cannot ask the provider about this accepted task right now')

/**
 * 已删掉的码在老数据里怎么读（节点 / 任务账本里存着带标记的原话，升级后还会被读到）。
 * - `outbound-blocked`：取回那一步被地址判据拦下，任务已付费、结果还在供应商那边 → 读成 retrieval-download
 *   （可找回、免费重新取回；那一层删掉后重新取回就能取到）。
 * - `outbound-blocked-submit`：付费请求在发出前被地址判据拦下，没花钱、没有任务号 → 不给码（null），
 *   按普通失败显示、可以直接重新生成（那一层删掉后重新生成就能发出去）。
 */
const RETIRED_CODES: Readonly<Record<string, NomiErrorCode | null>> = {
  'outbound-blocked': 'retrieval-download',
  'outbound-blocked-submit': null,
}

function isKnownNomiErrorCode(code: string): code is NomiErrorCode {
  return Object.prototype.hasOwnProperty.call(NOMI_ERROR_ONLY_BEFORE_SUBMIT, code)
}

/** classify 端：从 message 里解出 Nomi 错误码；没有标记 / 认不出的码 → null（走 legacy 兜底）。 */
export function matchNomiErrorCode(message: string): NomiErrorCode | null {
  const m = MARKER_RE.exec(String(message || ''))
  if (m) {
    const code = m[1]
    if (isKnownNomiErrorCode(code)) return code
    return Object.prototype.hasOwnProperty.call(RETIRED_CODES, code) ? RETIRED_CODES[code] : null
  }
  // Frozen pre-code serialization templates from catalogTaskResolve. Decode only
  // whole historical records here; new producers must tag their translated prose.
  // This is a bounded old-data migration, not substring classification.
  const legacyCatalogRecord = /^(?:当前没有已连接的供应商提供「[^」]+」模型。请重新连接原供应商，或在该节点上改选一个已连接供应商的模型。|供应商「[^」]+」已断开，且该节点未记录模型。请重新连接，或在该节点上改选已连接供应商的模型。)$/
  if (legacyCatalogRecord.test(message)) return 'model-config'
  // 单镜 Run 落盘的两句旧话（没带码）：任务号还在、只差再查一次。节点上已经存着它们的旧项目也要按「取回」说话，不给重试。
  return /^(?:生成结果未能安全落入项目，请查看任务并处理|供应商返回了未识别的任务状态，需要人工核对)$/u.test(String(message || '')) ? 'retrieval-query' : null
}

/** 展示端：剥掉码标记，只留人话（技术详情里的 raw 若要保留原样则不调它）。 */
export function stripNomiErrorCode(message: string): string {
  const text = String(message || '')
  const m = MARKER_RE.exec(text)
  if (!m) return text
  return (text.slice(0, m.index) + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim()
}

/**
 * 「结果取回」族：带这些码的失败一律落可找回（任务已受理，免费重新取回），不进红色失败、不重新提交。
 * 不另立一张码表：族 = 上面 NomiErrorCode 里 `retrieval-` 开头的那几个——
 * 码的唯一定义仍是 NomiErrorCode，新增一个 retrieval-* 阶段码自动归族。
 */
export function isRetrievalStageCode(code: NomiErrorCode | null): code is Extract<NomiErrorCode, `retrieval-${string}`> {
  return code !== null && code.startsWith('retrieval-')
}

/** 停止试跑的提示（渲染层）和取回时脚本停不下来的卡（主进程）说的是同一句话。 */
export const MAY_STILL_BE_BILLED = {
  "zh-CN": "请求如果已经发出，服务商可能照常计费。",
  en: "If the request was already sent, the provider may still charge for it.",
} as const

const LAYER_SPLIT_WIRE_MISSING_DETAIL = {
  'zh-CN': '当前接入的这一家拆不了图层，发出去只会是一次普通改图。请换成能拆图层的模型（如 APIMart 的 Seedream 5.5）。',
  en: "provider you are using can't split layers, so it would only run a normal edit. Switch to a model that can split layers (such as Seedream 5.5 on APIMart).",
} as const

export const LAYER_SPLIT_WIRE_MISSING_HINT = {
  'zh-CN': LAYER_SPLIT_WIRE_MISSING_DETAIL['zh-CN'],
  en: `The ${LAYER_SPLIT_WIRE_MISSING_DETAIL.en}`,
} as const

export const LAYER_SPLIT_WIRE_MISSING = {
  'zh-CN': `这次没有发出：${LAYER_SPLIT_WIRE_MISSING_DETAIL['zh-CN']}`,
  en: `This request was not sent: the ${LAYER_SPLIT_WIRE_MISSING_DETAIL.en}`,
} as const
