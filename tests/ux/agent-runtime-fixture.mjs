// Only the remote vendor is synthetic. Walks still use the real SDK, IPC, renderer and storage.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

import { encryptFixtureKey } from './_launchApp.mjs'
import { IMAGE_TOKENS } from '../../evals/agent-editing/budget.mjs'


/**
 * 「供应商说成功、给的字节却有毛病」的两种样本（全功能走查用）。它们对「坏」的定义必须和宿主的落地判据是同一个
 * （electron/assets/generatedMediaDecode.ts：解码器把第一帧拿出来、宽高为正 = 能解码），否则夹具和宿主各说各话：
 *   · corruptResult —— JPEG 魔数后面全是随机字节，解码器一帧都出不来（真·读不出来）。旧夹具给的是「截掉后半段的 JPEG」，
 *     可截断的 JPEG 解码器仍解得出上半张图，宿主按定义判它能解码——它就不再是「读不出来」的样本了，监视器却还把这一笔记成失败。
 *   · trailingBytesResult —— 一张完整的 PNG，IEND 之后多了 100 个字节。真编码器 / 加水印 / CDN 补丁的产物里常见，
 *     图完好可显示；旧判据（-xerror）把它整张拒收。
 */
function undecodableJpegBytes() {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(Array.from({ length: 5000 }, (_, index) => (index * 131 + 7) & 255))])
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, checksum])
}

function pngWithTrailingBytes() {
  const width = 256
  const height = 256
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // 位深
  header[9] = 2 // RGB
  const stride = width * 3 + 1
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * stride + 1 + x * 3
      rows[at] = x
      rows[at + 1] = y
      rows[at + 2] = (x + y) & 255
    }
  }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0)),
  ])
  return Buffer.concat([png, Buffer.alloc(100, 0x41)])
}

export const FIXTURE_VENDOR = 'agent-runtime-loopback'
/** 这家在目录里的显示名——界面（失败提示）点名它用的是这个，不是上面那个 key。 */
export const FIXTURE_VENDOR_NAME = 'Agent Runtime Loopback'
export const FIXTURE_TEXT_MODEL = 'agent-runtime-text'
export const FIXTURE_IMAGE_MODEL = 'agent-runtime-image'
/** 模型面上的完整名字（`add_shots` 的 `model` 原样抄它；格式与 `modelHandleOf` 同一份：modelId@vendor）。 */
export const FIXTURE_IMAGE_HANDLE = `${FIXTURE_IMAGE_MODEL}@${FIXTURE_VENDOR}`
// v4 的模型弹层每行只印**显示名**（`labelZh || modelKey`），没有 per-row 挂点，
// 所以走查按名字选模型。名字与下面的 catalog 共用同一个常量，两边不会各写一份。
export const FIXTURE_TEXT_MODEL_LABEL = 'Fixture 文本'
export const FIXTURE_IMAGE_MODEL_LABEL = 'Fixture 图片'
export const FIXTURE_API_KEY = 'sk-agent-runtime-fixture'
/**
 * 第二家回环供应商（全功能走查用，`extraImageVendor: true` 才种）：同一个档案（agnes-image）、同一个 modelKey，
 * 另一家、另一把钥匙。「这家失败了，要不要切到那家」这条提示只有在目录里真有另一家时才会出现。
 */
export const FIXTURE_IMAGE_VENDOR_B = 'agent-runtime-loopback-b'
export const FIXTURE_IMAGE_MODEL_B_LABEL = 'Fixture 图片 B'
export const FIXTURE_API_KEY_B = 'sk-agent-runtime-fixture-b'
// ── 真实生成供应商那一档（`generationProvider: 'apimart'`）──
//
// `generationProviderBootstrap.ts` 全仓**只**把 apimart 装成可提交的生成供应商，别的供应商一律
// `providerReady:false`。所以在 `agent-runtime-loopback` 这个自造供应商上按下付费卡的确认键，
// 宿主必然在供应商就绪那一步停下——**Agent 面板那颗确认键从来没有在任何一条真机走查里真的生成过**
// （2026-09-21 查明：main / PR #828 / 本分支三处 bootstrap 是同一个 blob，不是谁改坏的）。
// 这一档把走查接到**真实那条生产路径**上：内置 apimart 档案 + 内置 curated mapping +
// `NOMI_E2E_PRODUCTION_FIXTURE` 那个只认 loopback 的口子，供应商换成本机这台夹具服务器。
// 于是「确认 → 封印 → 铸收据 → 决门 → 真的发出去 → 产物落回节点」整条链在**真实界面上**可断言。
export const FIXTURE_APIMART_VENDOR = 'apimart'
export const FIXTURE_APIMART_MODEL = 'gpt-image-2'
export const FIXTURE_APIMART_MODEL_LABEL = 'GPT Image 2'
/**
 * 真的估不出价的那个 APIMart 图片模型：入仓公开价目里它按 token 计价（`billing: "token"`），价目主人答
 * 「估不出 · 按 token 计」。GPT Image 2 有按张的公开价，没填目录价也估得出——「估不出照发」那条走查要测的
 * 是真的估不出，所以用它；同一个生成地址、同一台 loopback 夹具。
 */
export const FIXTURE_APIMART_TOKEN_MODEL = 'gemini-nano-banana-2.1'
export const FIXTURE_APIMART_API_KEY = 'agent-runtime-apimart-fixture'
/**
 * 非 APIMart 的那一档（BL-1 验收面）：内置 Higgsfield。
 * 选它是因为它**处处与 APIMart 不同**——鉴权方案词是 `Key` 不是 `Bearer`、create 路径是模型 slug
 * 本身、受理回的是 `request_id` 而不是 `data[0].task_id`、轮询是 `/requests/<id>/status`、
 * 产物键是 `images[0].url`。执行器要是还留着任何一处写死的 APIMart 形状，这条走查就过不去。
 */
export const FIXTURE_NON_APIMART_VENDOR = 'higgsfield'
export const FIXTURE_NON_APIMART_MODEL = 'higgsfield-ai/soul/v2/standard'
/**
 * 目录里的一行价目（基价 0.30，无规格加价）。
 *
 * 它代表的是「**用户这台机器的目录里填了价**」那一档，不是当年那种为了绕过价格闸编出来的 ¥0
 * （见 `_mcpL2Fixture.mjs` 2026-09-21 的注释）：0 是三种可能里唯一会被读成「免费」的那一种，
 * 非零基价没有这个歧义。`NOMI_WALK_UNPRICED_MODEL=1` 时整行不种，于是这台机器和今天干净装机
 * 一模一样（内置 204 个生成模型一条价都没有）。
 */
const APIMART_FIXTURE_PRICING = Object.freeze({
  cost: 0.3, enabled: true,
  // 规格加价挂在这个档案真正暴露的参数上（`resolution` 三档 1K/2K/4K）：
  // 「在卡上改一个参数 → 宿主按目录重新算钱」这条只有靠它才取得到证。
  specCosts: [{ specKey: 'resolution:2K', cost: 0.2, enabled: true }],
})
/** 本机假供应商听写回的那一句。 */
export const FIXTURE_TRANSCRIPT = '这是重新听写出来的一句。'
export const FIXTURE_USAGE = Object.freeze({
  prompt_tokens: 11, completion_tokens: 7, total_tokens: 18,
  prompt_tokens_details: Object.freeze({ cached_tokens: 3 }),
})

/**
 * `usage: 'measured'` 那一档报的用量：按**这一次请求真正发出来的内容**估，不是固定的 11 个 token。
 *
 * 为什么要它（全功能走查的铁律 8「不白烧 token」）：固定用量下 pi 的压缩判据（它读上一条回复的
 * provider usage）永远觉得上下文只有十几个 token，长对话在夹具里**永远不会压缩**——走查量到的
 * 就不是用户那台机器上的样子。估的对象是模型真正收到的 `messages + tools`，按真实分词器的量级估：
 * 中日韩字符每字约 1 个 token，其余字符约 4 个 1 个 token。只按「字符数 / 4」估（pi 自己的保守估计
 * `compaction.js estimateTokens` 就是这么算的）会把中文剧本少算三四倍——而真供应商报回来的是真分词数。
 */
export function estimateFixtureTokens(text) {
  const value = String(text ?? '')
  const cjk = (value.match(/[　-鿿가-힯＀-￯]/g) ?? []).length
  return cjk + Math.ceil((value.length - cjk) / 4)
}

const DATA_IMAGE_BASE64_RE = /^data:image\/[\w.+-]+;base64,/i

function stripInlineImagesForTokens(value, state) {
  if (Array.isArray(value)) return value.map((item) => stripInlineImagesForTokens(item, state))
  if (!value || typeof value !== 'object') return value
  if (value.type === 'image_url' && typeof value.image_url?.url === 'string' && DATA_IMAGE_BASE64_RE.test(value.image_url.url)) {
    state.images += 1
    return { ...value, image_url: { ...value.image_url, url: 'data:image' } }
  }
  if (value.inlineData && typeof value.inlineData === 'object' && typeof value.inlineData.data === 'string') {
    state.images += 1
    return { ...value, inlineData: { ...value.inlineData, data: '' } }
  }
  const out = {}
  for (const [key, item] of Object.entries(value)) out[key] = stripInlineImagesForTokens(item, state)
  return out
}

function promptTokensOf(body) {
  const state = { images: 0 }
  const payload = stripInlineImagesForTokens(
    { messages: body?.messages ?? body?.input ?? body?.contents ?? [], tools: body?.tools ?? [] },
    state,
  )
  return estimateFixtureTokens(JSON.stringify(payload)) + state.images * IMAGE_TOKENS
}

export function measuredFixtureUsage(body, reply) {
  const prompt = promptTokensOf(body)
  const batch = reply?.type === 'batch' ? JSON.stringify(reply.calls) : ''
  const spoken = batch + `${reply?.reasoning ?? ''}${reply?.text ?? ''}${reply?.type === 'tool' ? `${reply.name}${JSON.stringify(reply.args)}` : ''}`
  const completion = Math.max(1, estimateFixtureTokens(spoken))
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion, prompt_tokens_details: { cached_tokens: 0 } }
}

const NOW = '2026-08-26T00:00:00.000Z'

/** Text-only matching helper: never copies image data URLs into expectation diagnostics. */
export function flattenRequestText(body) {
  // Gemini 原生请求（/v1beta/models/<模型>:streamGenerateContent）：文字在 contents[].parts[].text。
  if (Array.isArray(body?.contents)) {
    return [body.systemInstruction, ...body.contents].flatMap((content) => content?.parts ?? []).map((part) => part?.text).filter(Boolean).join('\n')
  }
  const messages = body?.messages ?? body?.input
  if (typeof messages === 'string') return messages
  return (Array.isArray(messages) ? messages : []).flatMap((message) => {
    if (typeof message?.content === 'string') return [message.content]
    return (Array.isArray(message?.content) ? message.content : [])
      .filter((part) => ['text', 'input_text', 'output_text'].includes(part?.type) && typeof part.text === 'string')
      .map((part) => part.text)
  }).filter(Boolean).join('\n')
}

// 两个生成端点都由模型名指定能力。样片转高清等合法请求可以不重发提示词。
export function mediaCreateViolation(method, body) {
  if (method !== 'POST') return 'Generation requires POST'
  if (typeof body?.model !== 'string' || !body.model.trim()) return 'Generation requires a model'
  return null
}

function imageMapping(taskKind, vendorKey = FIXTURE_VENDOR) {
  return {
    id: `${FIXTURE_IMAGE_MODEL}-${taskKind}${vendorKey === FIXTURE_VENDOR ? '' : `-${vendorKey}`}`,
    vendorKey, modelKey: FIXTURE_IMAGE_MODEL, taskKind,
    name: `Fixture ${taskKind}`, enabled: true,
    create: {
      method: 'POST', path: '/v1/images/generations',
      headers: { Authorization: 'Bearer {{user_api_key}}', 'Content-Type': 'application/json' },
      body: {
        model: '{{model.modelKey}}', prompt: '{{request.prompt}}', size: '{{request.params.size}}',
        extra_body: {
          response_format: 'url',
          ...(taskKind === 'image_edit' ? { image: '{{request.params.image}}' } : {}),
        },
      },
      response_mapping: { image_url: 'data.0.url' }, defaultParams: { size: '1024x1024' },
    },
    createdAt: NOW, updatedAt: NOW,
  }
}

/**
 * apimart 的钥匙必须是**真的 safeStorage 密文**，不能是 `enc:'plain'`。
 *
 * 为什么：`catalogModelAvailability` 判「这行模型能不能用」时会去解这家的钥匙，plain 只算
 * `needs_resave`——于是主进程那边生成跑得好好的，渲染层却认定模型不可用，画布上冒出一句
 * 「Agent 选的模型当前不可用」。**同一件事两个答案**，而两边读的本来就是同一个判据函数。
 * 加密身份 = app 名（macOS 上是 Keychain 里的 `<appName> Safe Storage`）：开发态走查跑的是
 * 仓库目录，app 名就是 package.json 的 `nomi`；`--packaged` 那档是 `Nomi`。传错只会得到
 * `locked`（不是 `ok`），所以这里由调用方按真实启动形态给。
 */
function encryptApimartKey({ rootDir, userDataDir, appName }) {
  return encryptFixtureKey({ rootDir, userDataDir, appName, plaintext: FIXTURE_APIMART_API_KEY })
}

/**
 * 内置 apimart 档案原样搬进这台夹具的目录（`vendors`/`models`/`mappings` 一个字不改——
 * 改 `baseUrlHint` 会**正确地**踩中直连 key 的 scope 闸，供应商地址只能走那个 loopback 口子）。
 * 只做一件加法：给要生成的那个模型种一行价目（未知价档不种）。
 */
async function builtinApimartSlice(priced) {
  const { require: tsxRequire } = await import('tsx/cjs/api')
  const { currentCatalogVersion } = await import('./_launchApp.mjs')
  const { applyBuiltinSeeds } = tsxRequire('../../electron/catalog/seedBuiltins.ts', import.meta.url)
  const seeded = applyBuiltinSeeds(
    { version: currentCatalogVersion(), vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, NOW,
  ).state
  return {
    version: seeded.version,
    vendors: seeded.vendors,
    models: seeded.models.map((model) => (
      model.vendorKey === FIXTURE_APIMART_VENDOR && model.modelKey === FIXTURE_APIMART_MODEL && priced
        ? { ...model, pricing: { ...APIMART_FIXTURE_PRICING } }
        : model
    )),
    mappings: seeded.mappings,
  }
}

async function modelCatalog(baseURL, { locale, generationProvider, apimartKey, extraImageVendor = false, seeded = null, contextWindow = null }) {
  const common = { vendorKey: FIXTURE_VENDOR, enabled: true, createdAt: NOW, updatedAt: NOW }
  const priced = process.env.NOMI_WALK_UNPRICED_MODEL !== '1'
  const builtinVendorKey = generationProvider === 'higgsfield' ? FIXTURE_NON_APIMART_VENDOR : FIXTURE_APIMART_VENDOR
  // `seeded`：App 自己在空资料上第一次启动时建的那份目录（新装的人），原样用，不另造一份。
  const builtin = seeded ?? (generationProvider === 'apimart' || generationProvider === 'higgsfield'
    ? await builtinApimartSlice(priced)
    : null)
  return {
    version: builtin?.version ?? 8,
    // 顺序有意义：`resolveOnboardingAgentFromCatalog` 按目录顺序取**第一个**可用的文本大脑。
    // 内置 apimart 排在前面，走查的 SDK 就会去连 apimart 的真实地址而不是这台 loopback 夹具
    // （表现是 `textRequests: 0`、整条走查干等到超时）。夹具这家必须排第一。
    vendors: [{
      key: FIXTURE_VENDOR, name: FIXTURE_VENDOR_NAME, enabled: true, baseUrlHint: baseURL,
      authType: 'none', authHeader: null, authQueryParam: null, providerKind: 'openai-compatible',
      createdAt: NOW, updatedAt: NOW,
    }, ...(extraImageVendor ? [{
      key: FIXTURE_IMAGE_VENDOR_B, name: 'Agent Runtime Loopback B', enabled: true, baseUrlHint: baseURL,
      authType: 'none', authHeader: null, authQueryParam: null, providerKind: 'openai-compatible',
      createdAt: NOW, updatedAt: NOW,
    }] : []), ...(builtin?.vendors ?? [])],
    models: [
      { ...common, modelKey: FIXTURE_TEXT_MODEL, labelZh: locale === 'en' ? 'Fixture Text' : FIXTURE_TEXT_MODEL_LABEL, kind: 'text', published: true, meta: { supportsImageInput: true, ...(contextWindow ? { contextWindow } : {}) } },
      // 价目是**目录里的一行**，不是走查编的数：`pricing.cost` 是基价，`specCosts` 是命中某个
      // 参数选择时的加价（`shotPricing.ts` 的唯一判据）。付费确认卡上的价格由主进程按它算出来，
      // 所以没有这一行，卡就只能诚实地印「暂时算不出价格」——那样「改参数 → 价格变」这条
      // 走查根本无从取证。加价键选 size 是因为它就是这个夹具模型真正暴露的那个参数。
      { ...common, modelKey: FIXTURE_IMAGE_MODEL, labelZh: locale === 'en' ? 'Fixture Image' : FIXTURE_IMAGE_MODEL_LABEL, kind: 'image', published: true,
        meta: { archetypeId: 'agnes-image' },
        // NOMI_WALK_UNPRICED_MODEL=1：**不种这一行**，于是这个夹具模型和今天内置目录里 204 个
        // 生成模型处境一模一样（一条 pricing 都没有）。未知价开闸走查要的就是这台「干净装机」。
        ...(process.env.NOMI_WALK_UNPRICED_MODEL === '1'
          ? {}
          : { pricing: { cost: 0.3, enabled: true, specCosts: [{ specKey: 'size:1536x1024', cost: 0.2, enabled: true }] } }) },
      ...(extraImageVendor ? [{ ...common, vendorKey: FIXTURE_IMAGE_VENDOR_B, modelKey: FIXTURE_IMAGE_MODEL, labelZh: locale === 'en' ? 'Fixture Image B' : FIXTURE_IMAGE_MODEL_B_LABEL, kind: 'image', published: true, meta: { archetypeId: 'agnes-image' } }] : []),
      ...(builtin?.models ?? []),
    ],
    mappings: [
      ...(builtin?.mappings ?? []),
      ...['text_to_image', 'image_edit'].map((taskKind) => imageMapping(taskKind)),
      ...(extraImageVendor ? ['text_to_image', 'image_edit'].map((taskKind) => imageMapping(taskKind, FIXTURE_IMAGE_VENDOR_B)) : []),
    ],
    apiKeysByVendor: {
      [FIXTURE_VENDOR]: { ...common, apiKey: FIXTURE_API_KEY, enc: 'plain' },
      ...(extraImageVendor ? { [FIXTURE_IMAGE_VENDOR_B]: { ...common, vendorKey: FIXTURE_IMAGE_VENDOR_B, apiKey: FIXTURE_API_KEY_B, enc: 'plain' } } : {}),
      // 主进程那条生成路走的是 `NOMI_E2E_PRODUCTION_FIXTURE` 的 key；这一行是给**渲染层的
      // 可用性判据**看的（见 `encryptApimartKey` 的注释），两边必须对同一家给同一个答案。
      ...(builtin && apimartKey
        ? { [builtinVendorKey]: { vendorKey: builtinVendorKey, enabled: true, createdAt: NOW, updatedAt: NOW, apiKey: apimartKey, enc: 'safeStorage' } }
        : {}),
    },
  }
}

function validateReply(reply, allowHold = true) {
  if (reply?.reasoning !== undefined && typeof reply.reasoning !== 'string') throw new TypeError('reasoning must be text')
  if (reply?.type === 'text' && typeof reply.text === 'string') return
  // 一字一字往外吐的正文（性能场景「Agent 流式输出时操作画布」用）：chunkChars 个字一帧、每 intervalMs 毫秒一帧，吐完正常收尾。
  if (reply?.type === 'stream' && typeof reply.text === 'string' && reply.text
    && Number.isInteger(reply.chunkChars) && reply.chunkChars > 0
    && Number.isFinite(reply.intervalMs) && reply.intervalMs > 0) return
  // 思考型模型（DeepSeek V4 / R1 一类）：先每 intervalMs 毫秒吐一帧 reasoning_content、共 thinkFrames 帧，之后才吐正文、收尾。
  // 用来量「首字闸会不会把想得久的好模型当成死连接」——正文迟到的时长 = thinkFrames × intervalMs。
  if (reply?.type === 'think-then-text' && typeof reply.text === 'string' && reply.text
    && Number.isInteger(reply.thinkFrames) && reply.thinkFrames > 0
    && Number.isFinite(reply.intervalMs) && reply.intervalMs > 0) return
  // 供应商整条回 HTTP 错误（带原始 JSON 体）：用来走「服务商报错 → Agent 面板那一行」。
  if (reply?.type === 'http-error' && Number.isInteger(reply.status) && reply.status >= 400 && JSON.stringify(reply.json) !== undefined) return
  if (allowHold && reply?.type === 'hold' && (reply.text === undefined || typeof reply.text === 'string')) return
  if (reply?.type === 'batch' && Array.isArray(reply.calls) && reply.calls.length > 1) {
    for (const call of reply.calls) validateReply({ ...call, type: 'tool' })
    if (new Set(reply.calls.map(call => call.id)).size !== reply.calls.length) throw new TypeError('Duplicate call identity')
    return
  }
  if (reply?.type === 'tool' && typeof reply.id === 'string' && reply.id
    && typeof reply.name === 'string' && reply.name && reply.args !== undefined
    && (reply.text === undefined || typeof reply.text === 'string')) {
    // 真模型的工具参数是一段段到的（左边边写边长靠的就是它）：带 chunkChars 就按这个节奏吐。
    const paced = reply.chunkChars === undefined && reply.intervalMs === undefined
      || Number.isInteger(reply.chunkChars) && reply.chunkChars > 0 && Number.isFinite(reply.intervalMs) && reply.intervalMs > 0
    if (paced && JSON.stringify(reply.args) !== undefined) return
  }
  throw new TypeError('Expected a text/stream/tool reply, or a hold with optional text')
}

function canWrite(response) {
  return !response.destroyed && !response.writableEnded
}

function jsonResponse(response, status, value) {
  if (!canWrite(response)) return
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(value))
}

function frame(state, delta, finishReason = null, usage) {
  return `data: ${JSON.stringify({
    id: state.id, object: 'chat.completion.chunk', created: 1, model: state.model,
    choices: usage ? [] : [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  })}\n\n`
}

function streamHeaders(response) {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive',
  })
}

function beginStream(state) {
  if (state.started) return ''
  state.started = true
  streamHeaders(state.response)
  return frame(state, { role: 'assistant', content: '' })
}

// 单发文本：流的终态和非流式 JSON 用同一份消息和用量，按实际请求的路径选协议。
function sendResponsesText(state, reply) {
  if (reply.type !== 'text' || reply.reasoning) throw new Error('Responses fixture only supports plain text replies')
  const { response, id, model } = state
  const usage = state.usage?.(reply) ?? FIXTURE_USAGE
  const item = {
    id: `msg_${id}`, type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: reply.text, annotations: [] }],
  }
  const base = { id, object: 'response', model }
  const completed = {
    ...base, status: 'completed', output: [item],
    usage: {
      input_tokens: usage.prompt_tokens, input_tokens_details: usage.prompt_tokens_details,
      output_tokens: usage.completion_tokens, total_tokens: usage.total_tokens,
    },
  }
  if (!state.stream) return jsonResponse(response, 200, completed)
  streamHeaders(response)
  let sequence = 0
  const event = (type, fields) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...fields })}\n\n`)
  event('response.created', { response: { ...base, status: 'in_progress', output: [] } })
  event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } })
  event('response.output_text.delta', { output_index: 0, content_index: 0, item_id: item.id, delta: reply.text })
  event('response.output_item.done', { output_index: 0, item })
  event('response.completed', { response: completed })
  response.end()
}

function geminiChat(body, ids) {
  const messages = []
  const pending = []
  let count = 0
  for (const { role, parts } of body.contents) {
    const calls = []
    const content = parts.map(part => part.text).filter(Boolean).join('\n')
    for (const { functionCall: call, functionResponse: result } of parts) {
      if (call) {
        const id = call.id ?? ids[count] ?? `gemini-${count}`
        count++
        pending.push({ id, name: call.name })
        calls.push({ id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } })
      }
      if (result) {
        const index = pending.findIndex(c => result.id ? c.id === result.id : c.name === result.name)
        const id = index < 0 ? undefined : pending.splice(index, 1)[0].id
        if (!id) throw new Error('Unmatched Gemini functionResponse: ' + result.name)
        const value = result.response.output ?? result.response.error ?? result.response
        messages.push({ role: 'tool', tool_call_id: id, content: typeof value === 'string' ? value : JSON.stringify(value) })
      }
    }
    if (role === 'model') messages.push({ role: 'assistant', content, tool_calls: calls })
    else if (content || !parts.some(part => part.functionResponse)) messages.push({ role: 'user', content })
  }
  const tools = (body.tools ?? []).flatMap(tool => tool.functionDeclarations ?? []).map(fn => ({ type: 'function', function: fn }))
  return { messages, tools, count }
}

// pi 在 Gemini 3 以前省略调用 ID。按本次演练的调用顺序还原剧本里的 read、edit-0 等键。
export function answerRehearsalChat(id, model, respond) {
  const ids = []
  return (body, response, route) => {
    const gemini = route === undefined ? Array.isArray(body.contents) : !!route
    const chat = gemini ? geminiChat(body, ids) : body
    const reply = respond(chat)
    if (gemini) {
      ids.length = chat.count
      if (reply.type === 'tool') ids.push(reply.id)
      if (reply.type === 'batch') ids.push(...reply.calls.map(call => call.id))
    }
    sendReply({ response, id, model: route?.model ?? body.model ?? model, gemini, stream: route?.stream ?? true, usage: () => measuredFixtureUsage(body, reply) }, reply)
  }
}

function sendGeminiReply(state, reply) {
  if (!['text', 'tool', 'batch'].includes(reply.type) || reply.reasoning) throw new Error('Unsupported Gemini fixture reply')
  const parts = reply.type === 'text' || reply.text ? [{ text: reply.text }] : []
  const calls = reply.type === 'batch' ? reply.calls : reply.type === 'tool' ? [reply] : []
  for (const { id, name, args } of calls) parts.push({ functionCall: { id, name, args } })
  const usage = state.usage?.(reply) ?? FIXTURE_USAGE
  const chunk = {
    responseId: state.id, modelVersion: state.model,
    candidates: [{ index: 0, content: { role: 'model', parts }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: usage.prompt_tokens, candidatesTokenCount: usage.completion_tokens, totalTokenCount: usage.total_tokens },
  }
  if (!state.stream) return jsonResponse(state.response, 200, chunk)
  streamHeaders(state.response)
  state.response.end(`data: ${JSON.stringify(chunk)}\n\n`)
}

export function sendReply(state, reply) {
  if (!canWrite(state.response)) return
  if (reply.type === 'http-error') { jsonResponse(state.response, reply.status, reply.json); return }
  if (state.gemini) return sendGeminiReply(state, reply)
  if (state.responses) return sendResponsesText(state, reply)
  let wire = beginStream(state)
  if (reply.reasoning) wire += frame(state, { reasoning_content: reply.reasoning })
  if (reply.type === 'hold') {
    state.response.write(wire + frame(state, { content: reply.text }))
    return
  }
  if (reply.type === 'think-then-text') {
    state.response.write(wire)
    let frames = 0
    const timer = setInterval(() => {
      if (!canWrite(state.response)) { clearInterval(timer); return }
      if (frames < reply.thinkFrames) {
        state.response.write(frame(state, { reasoning_content: `想${frames}` }))
        frames += 1
        return
      }
      clearInterval(timer)
      const usage = typeof state.usage === 'function' ? state.usage(reply) : FIXTURE_USAGE
      state.response.end(`${frame(state, { content: reply.text })}${frame(state, {}, 'stop')}${frame(state, {}, null, usage)}data: [DONE]\n\n`)
    }, reply.intervalMs)
    state.response.once('close', () => clearInterval(timer))
    return
  }
  if (reply.type === 'stream') {
    state.response.write(wire)
    let offset = 0
    const timer = setInterval(() => {
      if (!canWrite(state.response)) { clearInterval(timer); return }
      if (offset < reply.text.length) {
        state.response.write(frame(state, { content: reply.text.slice(offset, offset + reply.chunkChars) }))
        offset += reply.chunkChars
        return
      }
      clearInterval(timer)
      const usage = typeof state.usage === 'function' ? state.usage(reply) : FIXTURE_USAGE
      state.response.end(`${frame(state, {}, 'stop')}${frame(state, {}, null, usage)}data: [DONE]\n\n`)
    }, reply.intervalMs)
    state.response.once('close', () => clearInterval(timer))
    return
  }
  if (reply.type === 'tool' && reply.chunkChars) {
    if (reply.text) wire += frame(state, { content: reply.text })
    state.response.write(wire + frame(state, { tool_calls: [{ index: 0, id: reply.id, type: 'function', function: { name: reply.name, arguments: '' } }] }))
    const args = JSON.stringify(reply.args)
    let offset = 0
    const timer = setInterval(() => {
      if (!canWrite(state.response)) { clearInterval(timer); return }
      if (offset < args.length) {
        state.response.write(frame(state, { tool_calls: [{ index: 0, function: { arguments: args.slice(offset, offset + reply.chunkChars) } }] }))
        offset += reply.chunkChars
        return
      }
      clearInterval(timer)
      const usage = typeof state.usage === 'function' ? state.usage(reply) : FIXTURE_USAGE
      state.response.end(`${frame(state, {}, 'tool_calls')}${frame(state, {}, null, usage)}data: [DONE]\n\n`)
    }, reply.intervalMs)
    state.response.once('close', () => clearInterval(timer))
    return
  }
  if (reply.type === 'text') wire += frame(state, { content: reply.text })
  else {
    // 真实模型常在**同一条消息**里既说话又调工具（「让我修正…」+ 下一次调用）。
    // 少了这一路，走查就复现不出「工具失败之间夹着模型自言自语」那个形状——
    // 而那正是 2026-09-06 打包版上用户看到的东西。
    if (reply.text) wire += frame(state, { content: reply.text })
    const calls = reply.type === 'batch' ? reply.calls : [reply]
    wire += frame(state, { tool_calls: calls.map((call, index) => ({
      index, id: call.id, type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.args) },
    })) })
  }
  wire += frame(state, {}, reply.type === 'tool' || reply.type === 'batch' ? 'tool_calls' : 'stop')
  wire += frame(state, {}, null, typeof state.usage === 'function' ? state.usage(reply) : FIXTURE_USAGE)
  state.response.end(`${wire}data: [DONE]\n\n`)
}

/**
 * @typedef {{path:string, body:unknown, authorization:string, headers:object}} RequestRecord
 * @typedef {({type:'text', text:string}|{type:'think-then-text', text:string, thinkFrames:number, intervalMs:number}|{type:'stream', text:string, chunkChars:number, intervalMs:number}
 *   |{type:'batch', calls:Array<{id:string,name:string,args:unknown}>}
 *   |{type:'tool', id:string, name:string, args:unknown, text?:string, chunkChars?:number, intervalMs?:number}
 *   |{type:'hold', text?:string}|{type:'http-error', status:number, json:unknown}) & {reasoning?:string}} Reply
 *
 * Seed only a new, caller-isolated settings directory. Only freshInstall extends the app-created catalog.
 * expectText consumes the first unconsumed matching expectation, exactly once. Matchers are sync.
 * Its received promise resolves on request arrival; a hold does not emit headers unless text is set.
 * release(text/tool) also works before arrival and is harmless after cancellation/close/completion.
 * close owns server connections, not caller directories. Call assertClean before closing a walk.
 *
 * `freshInstall`：先不放目录。App 在空资料上第一次启动、自己把内置目录和默认建好之后，走查再调 `installCatalog()`
 * 把对话模型和钥匙加进去——「新装的人」就是这样来的，不手写默认文件。
 * `contextWindow`：目录里写明文本模型能装多少（缺省不写）；`contextLimitTokens`：超过它整条回 400。
 * `videoResultPath`：apimart 档出片地址的路径段（缺省 `/fixture/video.mp4`）。真供应商的产物地址常带一个很长的
 * basename（签名段 / 哈希段），落盘时怎么起名要靠它复现（2026-09-26 长文件名被截成 `.bin`）。
 */
export async function createAgentRuntimeFixture({ rootDir, settingsDir, locale = 'zh-CN', generationProvider = 'loopback', userDataDir, appName, videoResultPath = '/fixture/video.mp4', usage = 'fixed', extraImageVendor = false, contextLimitTokens = null, contextWindow = null, seedApimartKey = true, freshInstall = false }) {
  if (!/^\/fixture\/[^/?#]+$/.test(videoResultPath)) throw new TypeError('videoResultPath must be /fixture/<name>')
  if (!['fixed', 'measured'].includes(usage)) throw new TypeError("usage must be 'fixed' or 'measured'")
  if (!path.isAbsolute(rootDir) || !path.isAbsolute(settingsDir)) {
    throw new TypeError('Fixture rootDir and settingsDir must be absolute paths')
  }
  if (!['loopback', 'apimart', 'higgsfield'].includes(generationProvider)) {
    throw new TypeError("generationProvider must be 'loopback', 'apimart' or 'higgsfield'")
  }
  const apimartMode = generationProvider === 'apimart'
  // 非 APIMart 的那一档（BL-1 的验收面）：内置 Higgsfield，鉴权方案词是 `Key` 不是 `Bearer`，
  // 端点、轮询路径、产物键全都与 APIMart 不同——正因为处处不同，它才证得了「执行器与供应商无关」。
  const higgsfieldMode = generationProvider === 'higgsfield'
  const builtinMode = apimartMode || higgsfieldMode
  if (builtinMode && (!userDataDir || !appName)) {
    throw new TypeError(`generationProvider '${generationProvider}' needs the launch userDataDir and app name (safeStorage identity)`)
  }
  const imageBytes = await readFile(path.join(rootDir, 'resources/onboarding-demo/shot-4.jpg'))
  const imageURL = `data:image/jpeg;base64,${imageBytes.toString('base64')}`
  const corruptImageBytes = undecodableJpegBytes()
  const corruptImageURL = `data:image/jpeg;base64,${corruptImageBytes.toString('base64')}`
  const trailingBytesPngURL = `data:image/png;base64,${pngWithTrailingBytes().toString('base64')}`
  // 视频产物用一段**真的供应商出片**（2026-08-20 L3 全旅程审计里真模型生成的 mp4），不是合成色块：
  // 宿主要把它下载、校验、落进项目素材库，再投成画布节点的 nomi-local:// 结果。
  // 只在真有人来取视频时才读（非视频走查不必把近 1MB 读进内存）。
  let videoBytes
  const readVideoBytes = async () => (videoBytes ??= await readFile(path.join(rootDir, 'docs/audit/2026-08-20-l3-f1-full-journey/08-video-1787216968985.mp4')))
  /** apimart 是**异步**协议：create 回 task_id，query 轮询到 completed 才给出图的 URL。 */
  const tasks = new Map()
  let taskSequence = 0
  /** true → apimart 轮询一律回 `processing`：让「已派出、还在供应商那边」这一态停得住，走查才拍得到它。 */
  let holdTasks = false
  /**
   * 非空 → apimart 图片 / 视频 create 先不回：制作流程逐镜顺序派发，下一镜就停在「已授权、还没轮到」= 排队中；
   * 也是「提交还在供应商门口时用户按了暂停」的那个窗口（全功能走查 pb05），用放开来收，不靠计时。
   */
  let submitsHeld = null
  let releaseSubmits = () => {}
  let fixtureOrigin = ''
  const requests = []
  const images = []
  /** 视频生成的 create 请求（apimart `/v1/videos/generations`）。 */
  const videos = []
  const speeches = []
  const transcriptions = []
  /** APIMart 参考图上传（`/v1/uploads/images`），每笔带 multipart 里的文件名（uploadFileNames）。 */
  const uploads = []
  let uploadSequence = 0
  let referenceUploadsHeld = false
  let releaseReferenceUploads = () => {}
  let referenceUploadReleasePromise = null
  // 真视频要跑**几分钟**：受理之后供应商一直回 `processing`，直到走查说「供应商那边出片了」。
  // 默认就压着——一条走查若不 release，它看到的正是用户看到的「还在生成」。
  let videosHeld = true
  /** 账户里还剩多少积分（`setAccountCredits` 改）。 */
  let accountCredits = 52.3
  const unexpected = []
  /** 启动对账发来的只读模型清单请求（见 handleRequest）；走查想核时可读。 */
  const modelListProbes = []
  /** 接入页保存 key 时那一次免费的 key 有效性探测（GET /v1/balance）。 */
  const balanceProbes = []
  /** 接入页保存与发送侧读取账户资金快照（GET /v1/user/balance），独立记录鉴权头以免混入 key 探测计数。 */
  const accountBalanceProbes = []
  const expectations = []
  /**
   * 常驻应答（全功能走查用）：App 自己在后台发起、次数不定的文本调用（出图后的镜级审片等）。
   * 一次性期望（`expectText`）优先；都不匹配才轮到它们。它们**不会**被消费，也不计入 `assertClean` 的「没用上」。
   */
  const standing = []
  /**
   * 逐笔的失败注入（全功能走查用，缺省 = 老样子：受理并出片）。压着 / 放开不在这里——那是 holdSubmits / holdTasks /
   * releaseVideos 的事，一件事只有一个开关。
   * `({ kind: 'image'|'video', body, index }) => undefined | { reject: { status, json } } | { fail: { message } } | { corruptResult: true } | { trailingBytesResult: true }`
   *   · reject：受理那一步就回错（没有任务号）；
   *   · inlineResult：图片任务回内联字节，落盘后没有可复用的供应商链接，参考图必须真实上传。
   *   · fail：受理成功、轮询回 failed（apimart 形状）/ 同步那一档直接回 500；
   *   · corruptResult：受理、出图都「成功」，给的图却是读不出来的字节（JPEG 魔数 + 随机字节；apimart 异步档与回环同步档都认）；
   *   · trailingBytesResult：出图「成功」，给的是一张完整的 PNG、IEND 之后带了尾数据（回环同步档认）——宿主应当照常落地。
   */
  let mediaBehavior = null
  const sockets = new Set()
  let closed = false
  let closing

  function rejectRequest(record, response, message) {
    if (!unexpected.includes(record)) unexpected.push(record)
    if (response.headersSent) response.destroy()
    else jsonResponse(response, 400, { error: { message } })
  }

  async function handleRequest(request, response, record) {
    // 产物本体：真实出片那一步会由宿主把它下载下来落进项目目录（`generationOutputMaterializer`）。
    const uploadedImage = /^\/fixture\/upload-(\d+)\.jpg$/.exec(record.path)
    if (uploadedImage || record.path === '/fixture/image.jpg') {
      if (!canWrite(response)) return
      response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': imageBytes.length })
      response.end(imageBytes)
      return
    }
    // 供应商说「成功」、给的字节却读不出来（JPEG 魔数 + 随机字节，解码器一帧都出不来）：宿主判 decode_failed。
    // 只有 `mediaBehavior` 回了 `{ corruptResult: true }` 的那一笔任务才会拿到这个地址。
    if (record.path === '/fixture/corrupt.jpg') {
      if (!canWrite(response)) return
      response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': corruptImageBytes.length })
      response.end(corruptImageBytes)
      return
    }
    // 一条已经失效的服务商临时链接（参考素材的 .meta 里存着的 originalUrl，reference-dead-link 走查用）：发之前的试探 GET 到这里得到 410。
    // 它是常驻应答，不算意外请求；活着的那条链接用上面的 /fixture/image.jpg。
    if (record.path === '/fixture/dead-reference.png') {
      if (!canWrite(response)) return
      response.writeHead(410, { 'Content-Type': 'application/xml' })
      response.end('<Error><Code>ExpiredToken</Code></Error>')
      return
    }
    if (record.path === '/fixture/voice.wav') {
      const bytes = await readFile(path.join(rootDir, 'electron/providerAdapter/__fixtures__/certification-media/valid.wav'))
      if (!canWrite(response)) return
      response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': bytes.length })
      response.end(bytes)
      return
    }
    if (record.path === '/fixture/video.mp4' || record.path === videoResultPath) {
      const bytes = await readVideoBytes()
      if (!canWrite(response)) return
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length })
      response.end(bytes)
      return
    }
    // Higgsfield 轮询：`GET /requests/<id>/status`，产物键是 `images[0].url`（与 apimart 不对称）。
    const higgsfieldStatus = /^\/requests\/([^/?]+)\/status/.exec(record.path)
    if (higgsfieldStatus) {
      const task = tasks.get(higgsfieldStatus[1])
      if (!task) { jsonResponse(response, 404, { detail: 'unknown request' }); return }
      jsonResponse(response, 200, {
        request_id: higgsfieldStatus[1], status: 'completed',
        images: [{ url: `${fixtureOrigin}/fixture/image.jpg` }],
      })
      return
    }
    const taskQuery = /^\/v1\/tasks\/([^/?]+)/.exec(record.path)
    if (taskQuery) {
      const task = tasks.get(taskQuery[1])
      if (!task) { jsonResponse(response, 404, { code: 404, data: { status: 'failed', error: { message: 'unknown task' } } }); return }
      task.polls = (task.polls ?? 0) + 1
      if (task.behavior?.fail) {
        jsonResponse(response, 200, { code: 200, data: { id: taskQuery[1], status: 'failed', error: { message: String(task.behavior.fail.message ?? 'fixture failure') } } })
        return
      }
      if (task.kind === 'audio') {
        jsonResponse(response, 200, { code: 200, data: { id: taskQuery[1], status: 'completed', result: { audios: [{ url: `${fixtureOrigin}/fixture/voice.wav` }] } } })
        return
      }
      if (task.kind === 'video') {
        // apimart 视频：结果在 data.result.videos[0].url[0]（url 本身是数组，见 APIMART_VIDEO_QUERY_OP）。
        jsonResponse(response, 200, { code: 200, data: videosHeld && !task.released
          ? { id: taskQuery[1], status: 'processing', ...(task.progress === undefined ? {} : { progress: task.progress }) }
          : { id: taskQuery[1], status: 'completed', result: { videos: [{ url: [`${fixtureOrigin}${videoResultPath}`] }] } } })
        return
      }
      if (holdTasks) { jsonResponse(response, 200, { code: 200, data: { id: taskQuery[1], status: 'processing', progress: task.progress } }); return }
      jsonResponse(response, 200, { code: 200, data: {
        id: taskQuery[1], status: 'completed',
        result: { images: [{ id: taskQuery[1], url: [task.behavior?.inlineResult ? `data:image/jpeg;base64,${imageBytes.toString('base64')}` : `${fixtureOrigin}/fixture/${task.behavior?.corruptResult ? 'corrupt' : 'image'}.jpg`], filename: 'fixture.jpg' }] },
      } })
      return
    }
    const responses = record.path === '/v1/responses'
    const gemini = /\/models\/([^/:]+):(stream)?generateContent/i.exec(record.path)
    const textRequest = responses || Boolean(gemini) || record.path === '/v1/chat/completions'
    if (textRequest) requests.push(record)
    else if (record.path === '/v1/images/generations' || record.path.startsWith('/higgsfield-ai/')) {
      record.resultUrl = `${fixtureOrigin}/fixture/image.jpg`
      images.push(record)
    }
    else if (record.path === '/v1/videos/generations') videos.push(record)
    // APIMart 参考图上传（POST /v1/uploads/images，multipart）。上传端点现在跟着用户的 base 走，夹具口把 base
    // 指到本机，所以它会落到这里；收下字节、回一个本机取得到的图地址（走查据此证明「没出门」）。
    if (apimartMode && request.method === 'POST' && record.path === '/v1/uploads/images') {
      const parts = []
      for await (const chunk of request) parts.push(chunk)
      record.upload = true
      // 只留 multipart 头里的文件名（演练据此核「哪几张图被上传过」，如没在用的参考图一张都不该上传），字节不留。
      record.uploadFileNames = [...Buffer.concat(parts).toString('latin1').matchAll(/filename="([^"]*)"/g)].map((match) => match[1])
      record.uploadUrl = `${fixtureOrigin}/fixture/upload-${++uploadSequence}.jpg`
      uploads.push(record)
      if (referenceUploadsHeld) {
        referenceUploadReleasePromise ??= new Promise((resolve) => { releaseReferenceUploads = resolve })
        await referenceUploadReleasePromise
      }
      jsonResponse(response, 200, { url: record.uploadUrl })
      return
    }
    // 声音转文字（multipart，同步回文字）：只留表单里的模型名，音频字节不留。
    if (apimartMode && request.method === 'POST' && record.path === '/v1/audio/transcriptions') {
      const parts = []
      for await (const chunk of request) parts.push(chunk)
      record.model = /name="model"\r\n(?:[^\r\n]+\r\n)*\r\n([^\r\n]*)/.exec(Buffer.concat(parts).toString('latin1'))?.[1]
      transcriptions.push(record)
      jsonResponse(response, 200, { text: FIXTURE_TRANSCRIPT, segments: [{ id: 0, start: 0, end: 0.4, text: FIXTURE_TRANSCRIPT }] })
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    record.body = Buffer.concat(chunks).toString('utf8')
    try {
      record.body = JSON.parse(record.body || '{}')
    } catch {
      rejectRequest(record, response, 'Invalid JSON request body')
      return
    }
    // App 启动时的零额度模型清单对账（startCatalogReconciliation）会对有钥匙的文本供应商发只读 GET /models 或 /v1/models。
    // 这是常驻应答，不算意外请求；清单照夹具目录里的模型原样回（对账看到「都在」就不会改目录）。其余路径仍照样判红。
    if (request.method === 'GET' && (record.path === '/models' || record.path === '/v1/models')) {
      const listed = JSON.parse(await readFile(path.join(settingsDir, 'model-catalog.json'), 'utf8')).models ?? []
      modelListProbes.push(record)
      jsonResponse(response, 200, { object: 'list', data: [...new Set(listed.map((model) => model.modelKey))].map((id) => ({ id, object: 'model' })) })
      return
    }
    // 接入页「保存」与发送侧余额快照会对 APIMart 发只读的账户余额（/v1/user/balance）与 key 额度（/v1/balance）探测（免费）；
    // 两路均核验非空 Bearer 鉴权头，分别记入 accountBalanceProbes 与 balanceProbes（保持 key 探测计数独立）。
    if (apimartMode && request.method === 'GET' && (record.path === '/v1/user/balance' || record.path === '/v1/balance')) {
      if (!/^Bearer\s+\S+$/.test(String(record.authorization ?? ''))) {
        jsonResponse(response, 401, { error: { message: 'missing bearer credential' } })
        return
      }
      if (record.path === '/v1/user/balance') {
        accountBalanceProbes.push(record)
        jsonResponse(response, 200, { success: true, remain_credits: accountCredits })
      } else {
        balanceProbes.push(record)
        jsonResponse(response, 200, { remain_balance: -1 })
      }
      return
    }
    // 出片后没带实扣点数时，App 会只读地问一次这笔的账（vendor/cost.ts）；没有这笔就回 404，产品按「没查到」静默略过。
    if (apimartMode && request.method === 'GET' && record.path.startsWith('/v1/logs/requests/')) {
      jsonResponse(response, 404, { error: { message: 'fixture has no settled log' } })
      return
    }
    if (request.method !== 'POST') {
      rejectRequest(record, response, `Unexpected route: ${request.method} ${record.path}`)
      return
    }
    if (record.path === '/v1/images/generations' || (apimartMode && record.path === '/v1/videos/generations')) {
      const violation = mediaCreateViolation(request.method, record.body)
      if (violation) return rejectRequest(record, response, violation)
    }
    if (record.path === '/v1/images/generations') {
      const behavior = mediaBehavior?.({ kind: 'image', body: record.body, index: images.indexOf(record) }) ?? null
      record.behavior = behavior
      if (behavior?.reject) { jsonResponse(response, behavior.reject.status ?? 400, behavior.reject.json ?? { error: { message: 'fixture rejected' } }); return }
      // 回环那两家是 openai 兼容的同步出图（目录里没有查询接口）：夹具开着 apimart 档时，它们的请求也按同步形状回。
      // 否则画布直生成拿到一个「已受理、没产物」的异步回执，宿主只能判失败——全功能走查 pb02 A 路（对照组）就这么假失败过。
      // 认调用方靠请求体里的模型名（回环两家的映射固定发 FIXTURE_IMAGE_MODEL）；鉴权头认不了：回环那家 authType 是 none。
      const loopbackCaller = record.body?.model === FIXTURE_IMAGE_MODEL
      if (!apimartMode || loopbackCaller) {
        if (behavior?.fail) { jsonResponse(response, 500, { error: { message: String(behavior.fail.message ?? 'fixture failure') } }); return }
        jsonResponse(response, 200, { data: [{ url: behavior?.corruptResult ? corruptImageURL : behavior?.trailingBytesResult ? trailingBytesPngURL : imageURL }] })
        return
      }
      if (submitsHeld) await submitsHeld
      if (!canWrite(response)) return
      const taskId = `agent-runtime-${++taskSequence}`
      tasks.set(taskId, { body: record.body, behavior })
      record.taskId = taskId
      // 受理时刻（回了任务号）：走查拿它和宿主批下那一刻对出「批准 → 受理」的耗时。
      record.acceptedAt = Date.now()
      jsonResponse(response, 200, { code: 200, data: [{ status: 'submitted', task_id: taskId }] })
      return
    }
    // APIMart 的声音（Seed Audio）和出图同一个样子：先受理、回任务号，声音从查询里拿。
    if (apimartMode && record.path === '/v1/audios/generations') {
      speeches.push(record)
      const taskId = `agent-runtime-audio-${++taskSequence}`
      tasks.set(taskId, { body: record.body, kind: 'audio' })
      record.taskId = taskId
      jsonResponse(response, 200, { code: 200, data: [{ status: 'submitted', task_id: taskId }] })
      return
    }
    if (apimartMode && record.path === '/v1/videos/generations') {
      const behavior = mediaBehavior?.({ kind: 'video', body: record.body, index: videos.indexOf(record) }) ?? null
      record.behavior = behavior
      if (behavior?.reject) { jsonResponse(response, behavior.reject.status ?? 400, behavior.reject.json ?? { error: { message: 'fixture rejected' } }); return }
      if (submitsHeld) await submitsHeld
      if (!canWrite(response)) return
      const taskId = `agent-runtime-video-${++taskSequence}`
      tasks.set(taskId, { body: record.body, kind: 'video', behavior })
      record.taskId = taskId
      // 受理时刻（回了任务号）：走查拿它和宿主批下那一刻对出「批准 → 受理」的耗时。
      record.acceptedAt = Date.now()
      jsonResponse(response, 200, { code: 200, data: [{ status: 'submitted', task_id: taskId }] })
      return
    }
    // Higgsfield 的 create：路径是模型 slug 本身，受理回的是 `request_id`（不是 `data[0].task_id`）。
    if (higgsfieldMode && record.path.startsWith('/higgsfield-ai/')) {
      const taskId = `higgsfield-${++taskSequence}`
      tasks.set(taskId, { body: record.body })
      jsonResponse(response, 200, { request_id: taskId, status: 'queued' })
      return
    }
    // 原生 Gemini 的读图口：没指定模型时，拆片逐镜读画面自动选的就是它（`autoImageReader`）。一镜一问、次数不定，只接常驻应答。
    const geminiReader = /^\/v1beta\/models\/[^/:]+:streamGenerateContent/.test(record.path)
      ? standing.find((entry) => entry.match(record.body, record)) : undefined
    if (geminiReader) {
      geminiReader.hits += 1
      record.standing = geminiReader.label
      // 应答可以是一个还没落定的 promise：走查据此停在「读到一半」。
      const reply = await (typeof geminiReader.reply === 'function' ? geminiReader.reply(record.body, record) : geminiReader.reply)
      validateReply(reply, false)
      if (!canWrite(response)) return
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.end(`data: ${JSON.stringify({
        candidates: [{ index: 0, content: { role: 'model', parts: [{ text: reply.text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 160, totalTokenCount: 1360 },
      })}\n\n`)
      return
    }
    if (!textRequest) {
      rejectRequest(record, response, `Unexpected route: ${request.method} ${record.path}`)
      return
    }
    // 真供应商的上下文窗口：一次请求的输入超过它就整条回 400（与 OpenAI 兼容端点的措辞一致，pi 据此判「上下文溢出」）。
    // 用户反馈「Assistant request exceeded the context window」就是这条路；夹具不设窗口时永远不会复现它。
    if (contextLimitTokens) {
      const promptTokens = promptTokensOf(record.body)
      if (promptTokens > contextLimitTokens) {
        record.contextOverflow = promptTokens
        jsonResponse(response, 400, { error: { message: `Requested token count exceeds the model's maximum context length of ${contextLimitTokens} tokens (this request: ${promptTokens}).`, code: 'context_length_exceeded', type: 'invalid_request_error' } })
        return
      }
    }
    const state = {
      response, started: false, responses, gemini: Boolean(gemini),
      stream: gemini ? Boolean(gemini[2]) : record.body?.stream, model: gemini?.[1] ?? record.body?.model ?? FIXTURE_TEXT_MODEL,
      id: `${responses ? 'resp' : 'chatcmpl'}-fixture-${requests.length}`,
      usage: usage === 'measured' ? (reply) => measuredFixtureUsage(record.body, reply) : undefined,
    }
    const expectation = expectations.find((entry) => !entry.consumed && entry.match(record.body, record))
    if (!expectation) {
      const responder = standing.find((entry) => entry.match(record.body, record))
      if (responder) {
        responder.hits += 1
        record.standing = responder.label
        const reply = typeof responder.reply === 'function' ? responder.reply(record.body, record) : responder.reply
        validateReply(reply, false)
        sendReply(state, reply)
        return
      }
      rejectRequest(record, response, 'Unexpected text request: no unconsumed expectation matched')
      return
    }
    expectation.consumed = true
    record.expectation = expectation.label
    expectation.state = state
    response.once('close', () => { expectation.state = undefined })
    expectation.resolveReceived(record)
    const reply = expectation.releasedReply ?? expectation.reply
    if (reply.type !== 'hold' || reply.text !== undefined || reply.reasoning !== undefined) sendReply(state, reply)
  }

  const server = http.createServer((request, response) => {
    const record = {
      path: request.url ?? '', body: null,
      authorization: request.headers.authorization ?? '', headers: { ...request.headers },
      // 到达时刻：全功能走查按它把一笔供应商提交对到「是哪一步惹出来的」。
      at: Date.now(),
    }
    // A peer may disappear while a held reply is being released; never emit an unhandled error.
    response.on('error', () => response.destroy())
    void handleRequest(request, response, record).catch((error) => {
      if (!closed && !request.aborted && !response.destroyed) {
        rejectRequest(record, response, `Fixture request failed: ${error.message}`)
      }
    })
  })
  // Node 默认 5s 就关闲置 keep-alive 连接；宿主（undici）恰在那一刻复用它发付费提交，会读到 ECONNRESET，
  // 而付费提交「回执未知不重试」是有意的 fail-closed。真供应商网关的闲置超时是分钟级，夹具取 30s（< headersTimeout 60s），
  // 否则走查里任何一次「等画面停稳再点确认」的正常停顿都会撞上这个 5s 窗口。
  server.keepAliveTimeout = 30_000
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })

  function close() {
    if (closing) return closing
    closed = true
    closing = new Promise((resolve, reject) => {
      server.close((error) => error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve())
      for (const socket of sockets) socket.destroy()
    })
    return closing
  }

  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => { server.off('listening', onListening); reject(error) }
      const onListening = () => { server.off('error', onError); resolve() }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(0, '127.0.0.1')
    })
    const baseURL = `http://127.0.0.1:${server.address().port}`
    fixtureOrigin = baseURL
    await mkdir(settingsDir, { recursive: true })
    const catalogFile = path.join(settingsDir, 'model-catalog.json')
    const installCatalog = async (seeded = null) => writeFile(catalogFile, `${JSON.stringify(await modelCatalog(baseURL, {
      locale, generationProvider, extraImageVendor, seeded, contextWindow,
      // seedApimartKey: false = 目录里不预置那把钥匙，由走查自己走可见的接入页把 key 填进去（付费走查 env-key 路的演练）。
      ...(builtinMode && seedApimartKey ? { apimartKey: encryptApimartKey({ rootDir, userDataDir, appName }) } : {}),
    }), null, 2)}\n`, seeded ? undefined : { flag: 'wx' })
    if (!freshInstall) await installCatalog()
    return {
      /** 只给 `freshInstall`：App 已经自己建好目录并关掉之后，把对话模型和钥匙加进那一份。 */
      async installCatalog() {
        if (!freshInstall) throw new Error('installCatalog requires a fresh install fixture')
        await installCatalog(JSON.parse(await readFile(catalogFile, 'utf8')))
      },
      baseURL, requests, images, videos, speeches, transcriptions, uploads, unexpected, modelListProbes, balanceProbes, accountBalanceProbes, close, generationProvider,
      /** 已受理的 apimart 图片任务先停在 `processing`（true），放开后下一次轮询照常出图（false）。 */
      holdTasks(on) { holdTasks = Boolean(on) },
      /** 参考图 multipart 上传收到完整请求后停住；由走查显式 release，禁止固定毫秒数掩盖上传窗口。 */
      holdReferenceUploads(on) {
        referenceUploadsHeld = Boolean(on)
        if (!referenceUploadsHeld) {
          releaseReferenceUploads()
          releaseReferenceUploads = () => {}
          referenceUploadReleasePromise = null
        }
      },
      /** apimart 图片 / 视频 create 先压着不回（true），放开后压着的那几笔照常受理（false）。 */
      holdSubmits(on) {
        if (on) submitsHeld ??= new Promise((resolve) => { releaseSubmits = resolve })
        else { releaseSubmits(); submitsHeld = null }
      },
      /** 供应商那边出片了：此后每次查询都回 completed + 真 mp4 的地址。 */
      releaseVideos() { videosHeld = false },
      /** 只放这一条出片，别的照旧在出。 */
      releaseVideo(taskId) { tasks.get(taskId).released = true },
      /** 这一条从此刻起回「失败」（受理以后才没成）。 */
      failTask(taskId, message) { tasks.get(taskId).behavior = { fail: { message } } },
      setAccountCredits(credits) { accountCredits = credits },
      taskPolls(taskId) { return tasks.get(taskId)?.polls ?? 0 },
      setTaskProgress(taskId, progress) { tasks.get(taskId).progress = progress },
      /** 每个视频任务被查询过几次（证「宿主一直在问」而不是停手了）。 */
      videoTaskPolls() { return [...tasks.values()].filter((task) => task.kind === 'video').map((task) => task.polls ?? 0) },
      /** 设逐笔的失败注入（见 `mediaBehavior` 的注释）；传 null 回到缺省。 */
      setMediaBehavior(fn) {
        if (fn !== null && typeof fn !== 'function') throw new TypeError('setMediaBehavior expects a function or null')
        mediaBehavior = fn
      },
      /** 常驻应答（见 `standing` 的注释）。`reply` 可以是函数：`(body, record) => Reply`。 */
      respond({ label, match, reply }) {
        if (closed) throw new Error('Fixture is closed')
        if (typeof label !== 'string' || !label || typeof match !== 'function') throw new TypeError('respond needs a label and a synchronous matcher')
        if (typeof reply !== 'function') validateReply(reply, false)
        const entry = { label, match, reply, hits: 0 }
        standing.push(entry)
        return entry
      },
      standingHits() { return standing.map((entry) => ({ label: entry.label, hits: entry.hits })) },
      /** @param {{label:string, match?:(body:unknown, record:RequestRecord)=>boolean, reply:Reply}} options */
      expectText({ label, match = () => true, reply }) {
        if (closed) throw new Error('Fixture is closed')
        if (typeof label !== 'string' || !label || typeof match !== 'function') {
          throw new TypeError('expectText needs a label and a synchronous matcher')
        }
        validateReply(reply)
        let resolveReceived
        const received = new Promise((resolve) => { resolveReceived = resolve })
        const expectation = { label, match, reply, consumed: false, resolveReceived, releasedReply: undefined, state: undefined }
        expectations.push(expectation)
        return {
          received,
          release(actualReply) {
            if (closed || expectation.releasedReply || (expectation.consumed && !expectation.state)
              || (expectation.state && !canWrite(expectation.state.response))) return
            const nextReply = actualReply ?? reply
            validateReply(nextReply, false)
            expectation.releasedReply = nextReply
            if (expectation.state) sendReply(expectation.state, nextReply)
          },
        }
      },
      assertClean() {
        const unused = expectations.filter((entry) => !entry.consumed).map((entry) => entry.label)
        const problems = []
        if (unexpected.length) problems.push(`${unexpected.length} unexpected request(s): ${unexpected.map((record) => record.path).join(', ')}`)
        if (unused.length) problems.push(`Unconsumed expectations: ${unused.join(', ')}`)
        if (problems.length) throw new Error(problems.join('; '))
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

/** Real renderer projection; callers provide catalog DTOs, never a hand-authored prompt block. */
export async function projectAgentRuntimeModels(rootDir, models) {
  const { createServer } = await import('vite')
  const server = await createServer({ root: rootDir, server: { middlewareMode: true }, appType: 'custom' })
  try {
    const { toCatalogModelOptions } = await server.ssrLoadModule('/src/config/modelOptionMappers.ts')
    const { buildAgentModelEntries } = await server.ssrLoadModule('/src/workbench/generationCanvas/agent/availableModels.ts')
    return buildAgentModelEntries(toCatalogModelOptions(models))
  } finally { await server.close() }
}
