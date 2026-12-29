#!/usr/bin/env node
// VLM 视觉布局巡检（nomi-collab#443 第 2 项）：本机 / 手动运行，绝不进 PR CI，绝不在仓库或 GitHub 存密钥。
// 依据盲测通过方案（reports/2026-12-27-443-vlm-layout-eval.md @ 02b563a）：
//   · 默认锁死 google/gemini-2.5-flash，单屏 1 次调用合批评估 5 条通用视觉布局断言（A1–A5），结构化 JSON 输出；
//   · 护栏 1（模型白名单 + 单轮 $0.20 硬上限）：拦截 gpt-4o / gemini-3.5-flash 等高价或未登记模型；调前按像素瓦片预估花费、调中累计花费熔断；
//   · 护栏 2（物理盲区诚实披露）：明确声明单帧通用 VLM 不替代 getBoundingClientRect（100% 出屏零残留浮条）与业务前后态语义断言；
//   · 本机无密钥时清晰跳过并落 skipped 收据（跳过 ≠ 通过）。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

export const DEFAULT_VLM_MODEL = 'google/gemini-2.5-flash'
export const HARD_MAX_COST_USD = 0.20
export const MAX_OUTPUT_TOKENS_PER_SCREEN = 360
const PROMPT_OVERHEAD_TOKENS = 520

/** 经盲测核价的低成本视觉模型白名单（美元 / 百万 token）。未列入或高价模型一律 fail-closed 拒跑。 */
export const APPROVED_VLM_MODELS = Object.freeze({
  'google/gemini-2.5-flash': Object.freeze({ inPerM: 0.30, outPerM: 2.50, geminiModel: 'gemini-2.5-flash' }),
  'google/gemini-2.5-flash-lite': Object.freeze({ inPerM: 0.10, outPerM: 0.40, geminiModel: 'gemini-2.5-flash-lite' }),
  'google/gemini-3.1-flash-lite': Object.freeze({ inPerM: 0.25, outPerM: 1.50, geminiModel: 'gemini-3.1-flash-lite-preview' }),
  'qwen/qwen3-vl-30b-a3b-instruct': Object.freeze({ inPerM: 0.15, outPerM: 0.60, geminiModel: null }),
  'qwen/qwen3-vl-235b-a22b-instruct': Object.freeze({ inPerM: 0.20, outPerM: 0.88, geminiModel: null }),
  'openai/gpt-4o-mini': Object.freeze({ inPerM: 0.15, outPerM: 0.60, geminiModel: null }),
})

export const ASSERTION_IDS = Object.freeze(['A1', 'A2', 'A3', 'A4', 'A5'])

export const VLM_BLIND_SPOT_GUARDRAILS = Object.freeze([
  '100% 移出视口且屏内零残留裁剪像素的脱离浮条（#356 B3 类）单帧截图物理不可见，继续由 getBoundingClientRect 几何断言守护。',
  '业务语义型前后状态对比（评估集 B4 空白导出帧 vs 合法空状态占位）不归单帧通用布局巡检，继续由状态感知走查断言守护。',
])

export const BATCHED_LAYOUT_RUBRIC_PROMPT = [
  'You are a strict desktop UI visual layout inspector. Inspect this single screenshot and evaluate ALL 5 assertions in one JSON object:',
  'A1 (No Element Overlapping Text): No floating badge, pill, button, or panel collides with or covers readable text.',
  'A2 (No Floating Bar/Toolbar Clipped Outside Viewport): No toolbar, action bar, modal, or floating card is partially cut off by the window edge.',
  'A3 (No Truncated or Squished Primary Control): Primary buttons, tabs, and inputs are not crushed to unreadable widths or vertically clipped.',
  'A4 (No Illegible Contrast Collision): Foreground text/icons are not rendered unreadable by colliding with a same-tone background.',
  'A5 (No Broken/Unrendered Box Over Active Content): No broken layout box, raw placeholder block, or unstyled overlap covers active UI.',
  '',
  'Explicit exclusions (MUST PASS, do NOT false-alarm):',
  '- Normal single-line "..." ellipsis truncation on long filenames or narrow sidebar list items.',
  '- Intentionally muted/disabled secondary labels or shortcut hints.',
  '- Clearly labeled empty-state or gap preview cards.',
  '',
  'Respond ONLY with valid JSON matching:',
  '{"overall_pass":boolean,"assertions":{"A1":{"pass":boolean,"evidence":string},"A2":{"pass":boolean,"evidence":string},"A3":{"pass":boolean,"evidence":string},"A4":{"pass":boolean,"evidence":string},"A5":{"pass":boolean,"evidence":string}},"summary":string}',
].join('\n')

const GEMINI_KEY_ENV_CANDIDATES = Object.freeze([
  'NOMI_VLM_GEMINI_API_KEY',
  'GEMINI_API_KEY',
])
const OPENROUTER_KEY_ENV_CANDIDATES = Object.freeze([
  'NOMI_VLM_OPENROUTER_API_KEY',
  'OPENROUTER_API_KEY',
])
const CUSTOM_KEY_ENV_NAME = 'NOMI_VLM_LAYOUT_CUSTOM_API_KEY'
const KEY_ENV_CANDIDATES = Object.freeze([
  CUSTOM_KEY_ENV_NAME,
  'NOMI_VLM_LAYOUT_API_KEY',
  ...GEMINI_KEY_ENV_CANDIDATES,
  ...OPENROUTER_KEY_ENV_CANDIDATES,
])

export const CANONICAL_PROVIDER_ORIGINS = Object.freeze({
  gemini: 'https://generativelanguage.googleapis.com',
  openrouter: 'https://openrouter.ai',
})

function isLoopbackHttp(parsed) {
  return parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
}

/**
 * 校验端点地址与凭证归属的强绑定：
 * - 专用凭证（GEMINI / OPENROUTER）与通用凭证只允许发往已选提供方的可信官方域；
 * - 指向非官方域的自定义 NOMI_VLM_LAYOUT_BASE_URL 必须配独立凭证 NOMI_VLM_LAYOUT_CUSTOM_API_KEY，
 *   禁止把任何专用凭证跨站带去另一家或第三方地址。
 */
export function assertEndpointCredentialBinding({ provider, baseUrl, envVar }) {
  const canonicalOrigin = CANONICAL_PROVIDER_ORIGINS[provider]
  if (!canonicalOrigin) {
    throw new Error(`VLM 护栏拒跑：未知通道 "${provider}"，禁止发请求`)
  }
  if (!baseUrl) {
    if (envVar === CUSTOM_KEY_ENV_NAME) {
      throw new Error(`VLM 护栏拒跑：${CUSTOM_KEY_ENV_NAME} 仅用于显式自定义 NOMI_VLM_LAYOUT_BASE_URL`)
    }
    return { origin: canonicalOrigin, isCustomOrigin: false }
  }
  let parsed
  try {
    parsed = new URL(baseUrl)
  } catch (error) {
    throw new Error(`VLM 护栏拒跑：NOMI_VLM_LAYOUT_BASE_URL 不是合法 URL`, { cause: error })
  }
  if (parsed.username || parsed.password) {
    throw new Error('VLM 护栏拒跑：NOMI_VLM_LAYOUT_BASE_URL 禁止内嵌认证信息')
  }
  if (parsed.protocol !== 'https:' && !isLoopbackHttp(parsed)) {
    throw new Error(`VLM 护栏拒跑：NOMI_VLM_LAYOUT_BASE_URL 仅允许 https（或本机 loopback http），已拒绝 "${parsed.protocol}"`)
  }
  if (parsed.origin === canonicalOrigin) {
    if (envVar === CUSTOM_KEY_ENV_NAME) {
      throw new Error(`VLM 护栏拒跑：${CUSTOM_KEY_ENV_NAME} 仅用于非官方自定义地址；官方域 ${canonicalOrigin} 请使用对应提供方凭证`)
    }
    return { origin: parsed.origin, isCustomOrigin: false }
  }
  if (envVar !== CUSTOM_KEY_ENV_NAME) {
    throw new Error(
      `VLM 护栏拒跑：凭证 ${envVar} 仅绑定可信接收方 ${canonicalOrigin}，已拒绝将它发往 "${parsed.origin}"（自定义通道请显式配置 ${CUSTOM_KEY_ENV_NAME} 与 NOMI_VLM_LAYOUT_PROVIDER）`,
    )
  }
  return { origin: parsed.origin, isCustomOrigin: true }
}

function readFirstEnv(env, names) {
  for (const name of names) {
    const raw = String(env[name] ?? '').trim()
    if (raw) return { apiKey: raw, envVar: name }
  }
  return null
}

function supportedProvidersForModel(pricing) {
  return pricing.geminiModel ? ['gemini', 'openrouter'] : ['openrouter']
}

/**
 * 从本机环境变量按提供商严格解析密钥与通道（绝不读仓内文件，绝不把 A 站密钥跨发给 B 站）。
 * 传入 model 时同时校验模型、凭证通道与端点接收方是否匹配；不匹配在读图/发请求前直接抛错。
 */
export function resolveLocalVlmCredentials(env = process.env, { model = DEFAULT_VLM_MODEL } = {}) {
  const { pricing } = validateVlmConfig({ model, maxCostUsd: HARD_MAX_COST_USD })
  const supported = supportedProvidersForModel(pricing)
  const explicitProvider = String(env.NOMI_VLM_LAYOUT_PROVIDER ?? '').trim().toLowerCase()
  const baseUrl = String(env.NOMI_VLM_LAYOUT_BASE_URL ?? '').trim() || null
  const customKey = String(env[CUSTOM_KEY_ENV_NAME] ?? '').trim()
  const genericKey = String(env.NOMI_VLM_LAYOUT_API_KEY ?? '').trim()
  const geminiKey = readFirstEnv(env, GEMINI_KEY_ENV_CANDIDATES)
  const openrouterKey = readFirstEnv(env, OPENROUTER_KEY_ENV_CANDIDATES)

  if (explicitProvider && explicitProvider !== 'gemini' && explicitProvider !== 'openrouter') {
    throw new Error(`VLM 护栏拒跑：未知通道 NOMI_VLM_LAYOUT_PROVIDER="${explicitProvider}"（仅允许 gemini 或 openrouter）`)
  }
  if (explicitProvider && !supported.includes(explicitProvider)) {
    throw new Error(`VLM 护栏拒跑：模型 "${model}" 不支持通道 "${explicitProvider}"（该模型仅支持：${supported.join(', ')}）`)
  }

  let resolved = null
  if (customKey) {
    if (!explicitProvider) {
      throw new Error(`VLM 护栏拒跑：使用 ${CUSTOM_KEY_ENV_NAME} 时必须显式指定 NOMI_VLM_LAYOUT_PROVIDER=gemini|openrouter`)
    }
    resolved = { apiKey: customKey, envVar: CUSTOM_KEY_ENV_NAME, provider: explicitProvider, baseUrl }
  } else if (genericKey) {
    if (!explicitProvider) {
      throw new Error('VLM 护栏拒跑：使用 NOMI_VLM_LAYOUT_API_KEY 时必须显式指定 NOMI_VLM_LAYOUT_PROVIDER=gemini|openrouter，禁止按前缀猜测或跨站回退')
    }
    resolved = { apiKey: genericKey, envVar: 'NOMI_VLM_LAYOUT_API_KEY', provider: explicitProvider, baseUrl }
  } else if (explicitProvider === 'gemini') {
    resolved = geminiKey ? { ...geminiKey, provider: 'gemini', baseUrl } : null
  } else if (explicitProvider === 'openrouter') {
    resolved = openrouterKey ? { ...openrouterKey, provider: 'openrouter', baseUrl } : null
  } else if (supported.includes('gemini') && geminiKey) {
    resolved = { ...geminiKey, provider: 'gemini', baseUrl }
  } else if (supported.includes('openrouter') && openrouterKey) {
    resolved = { ...openrouterKey, provider: 'openrouter', baseUrl }
  } else if (geminiKey && !supported.includes('gemini')) {
    throw new Error(
      `VLM 护栏拒跑：检测到仅支持 Gemini 的凭证 ${geminiKey.envVar}，但模型 "${model}" 仅支持 OpenRouter（缺少 ${OPENROUTER_KEY_ENV_CANDIDATES.join(' / ')}），已拒绝跨站发送`,
    )
  }

  if (!resolved) return null
  assertEndpointCredentialBinding(resolved)
  return resolved
}

/** 护栏 1a：校验模型白名单与硬预算上限（单轮上限不可高于 $0.20）。 */
export function validateVlmConfig({ model = DEFAULT_VLM_MODEL, maxCostUsd = HARD_MAX_COST_USD } = {}) {
  const pricing = APPROVED_VLM_MODELS[model]
  if (!pricing) {
    throw new Error(`VLM 护栏拒跑：模型 "${model}" 不在低成本核价白名单（仅允许：${Object.keys(APPROVED_VLM_MODELS).join(', ')}）`)
  }
  if (!Number.isFinite(maxCostUsd) || maxCostUsd <= 0 || maxCostUsd > HARD_MAX_COST_USD) {
    throw new Error(`VLM 护栏拒跑：单轮花费上限 $${maxCostUsd} 超出硬上限 $${HARD_MAX_COST_USD.toFixed(2)}（必须 > 0 且 <= $${HARD_MAX_COST_USD.toFixed(2)}）`)
  }
  return { model, pricing, maxCostUsd }
}

/** 直接从 PNG / JPEG 头部读宽高（零外部进程开销），用于按 768x768 瓦片估算视觉输入 token。 */
export function readImageDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return { width: 1280, height: 800 }
  // PNG: 8-byte signature + IHDR length(4) + 'IHDR'(4) + width(4) + height(4)
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = buffer.readUInt32BE(16)
    const height = buffer.readUInt32BE(20)
    if (width > 0 && height > 0) return { width, height }
  }
  // JPEG SOF0/SOF2 scan
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue }
      const marker = buffer[offset + 1]
      const segLen = buffer.readUInt16BE(offset + 2)
      if (marker >= 0xc0 && marker <= 0xc3 && marker !== 0xc4) {
        const height = buffer.readUInt16BE(offset + 5)
        const width = buffer.readUInt16BE(offset + 7)
        if (width > 0 && height > 0) return { width, height }
      }
      if (segLen < 2) break
      offset += 2 + segLen
    }
  }
  return { width: 1280, height: 800 }
}

export function estimateScreenTokens({ width, height }) {
  const tilesX = Math.max(1, Math.ceil(width / 768))
  const tilesY = Math.max(1, Math.ceil(height / 768))
  const imageTokens = tilesX * tilesY * 258
  return {
    inputTokens: imageTokens + PROMPT_OVERHEAD_TOKENS,
    outputTokens: MAX_OUTPUT_TOKENS_PER_SCREEN,
  }
}

export function computeCostUsd(pricing, { inputTokens, outputTokens }) {
  return (inputTokens / 1_000_000) * pricing.inPerM + (outputTokens / 1_000_000) * pricing.outPerM
}

/** 解析并校验单屏 5 断言结构化 JSON，缺字段或格式损坏一律 fail-closed。 */
export function parseBatchedVerdict(rawText) {
  const cleaned = String(rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  let parsed
  try {
    parsed = JSON.parse(cleaned)
  } catch (error) {
    throw new Error(`VLM 返回了非法 JSON：${error.message}`, { cause: error })
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.assertions || typeof parsed.assertions !== 'object') {
    throw new Error('VLM JSON 缺少 assertions 对象')
  }
  const assertions = {}
  const failedAssertions = []
  for (const id of ASSERTION_IDS) {
    const entry = parsed.assertions[id]
    if (!entry || typeof entry.pass !== 'boolean') {
      throw new Error(`VLM JSON 断言 ${id} 缺少布尔值 pass`)
    }
    assertions[id] = { pass: entry.pass, evidence: String(entry.evidence ?? '').trim() }
    if (!entry.pass) failedAssertions.push(id)
  }
  const overallPass = failedAssertions.length === 0 && parsed.overall_pass !== false
  return {
    overallPass,
    failedAssertions,
    assertions,
    summary: String(parsed.summary ?? '').trim(),
  }
}

async function defaultCallVlm({ credentials, model, pricing, imageBuffer, mimeType }) {
  assertEndpointCredentialBinding(credentials)
  const base64 = imageBuffer.toString('base64')
  // 单次付费写请求：严禁自动重试以免重复计费（遵循 transientRetry 写调用只跑一次原则）。
  // 严格按已绑定 provider 与可信接收方分派，并禁用 redirect 自动跳转以免带图写请求将凭证跨站转发。
  if (credentials.provider === 'gemini') {
    if (!pricing.geminiModel) {
      throw new Error(`VLM 护栏拒跑：模型 "${model}" 不支持 Gemini 通道，禁止静默跨站回退到 OpenRouter`)
    }
    const base = (credentials.baseUrl || CANONICAL_PROVIDER_ORIGINS.gemini).replace(/\/+$/, '')
    const url = `${base}/v1beta/models/${pricing.geminiModel}:generateContent?key=${encodeURIComponent(credentials.apiKey)}`
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: BATCHED_LAYOUT_RUBRIC_PROMPT },
            { inlineData: { mimeType, data: base64 } },
          ],
        }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS_PER_SCREEN,
          responseMimeType: 'application/json',
        },
      }),
    })
    if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`)
    const payload = await response.json()
    const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    const usage = payload?.usageMetadata ?? {}
    return {
      text,
      inputTokens: Number(usage.promptTokenCount) || null,
      outputTokens: Number(usage.candidatesTokenCount) || null,
    }
  }

  if (credentials.provider !== 'openrouter') {
    throw new Error(`VLM 护栏拒跑：未知通道 "${credentials.provider}"，禁止发请求`)
  }

  const endpoint = credentials.baseUrl || `${CANONICAL_PROVIDER_ORIGINS.openrouter}/api/v1/chat/completions`
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${credentials.apiKey}`,
    },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: MAX_OUTPUT_TOKENS_PER_SCREEN,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: BATCHED_LAYOUT_RUBRIC_PROMPT },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
        ],
      }],
    }),
  })
  if (!response.ok) throw new Error(`VLM HTTP ${response.status}`)
  const payload = await response.json()
  const text = payload?.choices?.[0]?.message?.content ?? ''
  const usage = payload?.usage ?? {}
  return {
    text,
    inputTokens: Number(usage.prompt_tokens) || null,
    outputTokens: Number(usage.completion_tokens) || null,
  }
}

export function discoverScreenshots(dir) {
  if (!dir || !fs.existsSync(dir)) return []
  const found = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(?:png|jpg|jpeg)$/i.test(entry.name)) found.push(full)
    }
  }
  walk(path.resolve(dir))
  return found.sort()
}

/** 脱敏截图路径：报告中绝不落本机绝对路径（/Users/...、C:\...）。 */
export function sanitizeScreenshotPath(filePath, baseDir = null) {
  const raw = String(filePath ?? '').trim()
  if (!raw) return ''
  if (baseDir) {
    const resolvedBase = path.resolve(baseDir)
    const resolvedTarget = path.resolve(raw)
    if (resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) {
      return path.relative(resolvedBase, resolvedTarget).replaceAll('\\', '/')
    }
  }
  const normalized = raw.replaceAll('\\', '/')
  if (path.isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw) || normalized.startsWith('/')) {
    return path.basename(raw)
  }
  return normalized.replace(/^(?:\.\.\/)+/, '')
}

/**
 * 执行一轮 VLM 视觉布局巡检。
 * 返回结构化报告：{ status: 'passed' | 'failed' | 'skipped' | 'budget_blocked', ... }。
 */
export async function runVlmLayoutCheck({
  screenshots = [],
  screenshotDir = null,
  model = DEFAULT_VLM_MODEL,
  maxCostUsd = HARD_MAX_COST_USD,
  env = process.env,
  requireKey = false,
  callVlm = defaultCallVlm,
} = {}) {
  const { pricing } = validateVlmConfig({ model, maxCostUsd })
  const credentials = resolveLocalVlmCredentials(env, { model })

  if (!credentials) {
    if (requireKey) {
      throw new Error(`未找到本机 VLM 密钥（支持环境变量：${KEY_ENV_CANDIDATES.join(', ')}）`)
    }
    return {
      status: 'skipped',
      skippedIsNotPass: true,
      reason: 'missing_local_api_key',
      checkedEnvVars: [...KEY_ENV_CANDIDATES],
      model,
      maxCostUsd,
      estimatedCostUsd: 0,
      spentCostUsd: 0,
      screensTotal: screenshots.length,
      screensChecked: 0,
      failedScreens: [],
      results: [],
      guardrails: {
        pinnedModel: model,
        hardBudgetCeilingUsd: HARD_MAX_COST_USD,
        batchedAssertionsPerCall: ASSERTION_IDS.length,
        blindSpots: [...VLM_BLIND_SPOT_GUARDRAILS],
      },
    }
  }

  if (screenshots.length === 0) {
    return {
      status: 'failed',
      skippedIsNotPass: false,
      reason: 'no_screenshots_found',
      credentialSource: credentials.envVar,
      provider: credentials.provider,
      model,
      maxCostUsd,
      estimatedCostUsd: 0,
      spentCostUsd: 0,
      vlmCalls: 0,
      screensTotal: 0,
      screensChecked: 0,
      failedScreens: [{
        screen: '(none)',
        failedAssertions: [],
        summary: '有本机凭证但未发现任何待检截图（0 屏绝不算通过）',
      }],
      results: [],
      guardrails: {
        pinnedModel: model,
        hardBudgetCeilingUsd: HARD_MAX_COST_USD,
        batchedAssertionsPerCall: ASSERTION_IDS.length,
        blindSpots: [...VLM_BLIND_SPOT_GUARDRAILS],
      },
    }
  }

  const prepared = screenshots.map((item) => {
    const filePath = typeof item === 'string' ? item : item.path
    const screen = typeof item === 'string' ? path.basename(item, path.extname(item)) : (item.screen ?? path.basename(filePath))
    const buffer = typeof item === 'object' && Buffer.isBuffer(item.buffer) ? item.buffer : fs.readFileSync(filePath)
    const dims = readImageDimensions(buffer)
    const estTokens = estimateScreenTokens(dims)
    const estCostUsd = computeCostUsd(pricing, estTokens)
    const mimeType = /\.jpe?g$/i.test(filePath) ? 'image/jpeg' : 'image/png'
    return { screen, filePath, displayPath: sanitizeScreenshotPath(filePath, screenshotDir), buffer, dims, estTokens, estCostUsd, mimeType }
  })

  const estimatedCostUsd = Number(prepared.reduce((sum, s) => sum + s.estCostUsd, 0).toFixed(6))
  if (estimatedCostUsd > maxCostUsd) {
    throw new Error(
      `VLM 护栏熔断：本批 ${prepared.length} 张屏预估花费 $${estimatedCostUsd.toFixed(4)} 超出单轮上限 $${maxCostUsd.toFixed(2)}，已执行 0 次调用`,
    )
  }

  let spentCostUsd = 0
  let vlmCalls = 0
  const results = []
  for (const item of prepared) {
    if (spentCostUsd + item.estCostUsd > maxCostUsd) {
      throw new Error(
        `VLM 护栏中途熔断：累计已花 $${spentCostUsd.toFixed(4)}，下一屏预估 $${item.estCostUsd.toFixed(4)} 将超上限 $${maxCostUsd.toFixed(2)}`,
      )
    }
    vlmCalls += 1
    const reply = await callVlm({
      credentials,
      model,
      pricing,
      imageBuffer: item.buffer,
      mimeType: item.mimeType,
      screen: item.screen,
    })
    const verdict = parseBatchedVerdict(reply.text)
    const actualTokens = {
      inputTokens: reply.inputTokens ?? item.estTokens.inputTokens,
      outputTokens: reply.outputTokens ?? item.estTokens.outputTokens,
    }
    const costUsd = computeCostUsd(pricing, actualTokens)
    spentCostUsd = Number((spentCostUsd + costUsd).toFixed(6))
    if (spentCostUsd > maxCostUsd) {
      throw new Error(`VLM 护栏熔断：实际累计花费 $${spentCostUsd.toFixed(4)} 触及单轮上限 $${maxCostUsd.toFixed(2)}`)
    }
    results.push({
      screen: item.screen,
      path: item.displayPath,
      pass: verdict.overallPass,
      failedAssertions: verdict.failedAssertions,
      assertions: verdict.assertions,
      summary: verdict.summary,
      inputTokens: actualTokens.inputTokens,
      outputTokens: actualTokens.outputTokens,
      costUsd: Number(costUsd.toFixed(6)),
    })
  }

  const failedScreens = results.filter((r) => !r.pass)
  return {
    status: failedScreens.length === 0 ? 'passed' : 'failed',
    skippedIsNotPass: false,
    credentialSource: credentials.envVar,
    provider: credentials.provider,
    model,
    maxCostUsd,
    estimatedCostUsd,
    spentCostUsd,
    vlmCalls,
    screensTotal: prepared.length,
    screensChecked: results.length,
    failedScreens: failedScreens.map((r) => ({
      screen: r.screen,
      failedAssertions: r.failedAssertions,
      summary: r.summary,
    })),
    results,
    guardrails: {
      pinnedModel: model,
      hardBudgetCeilingUsd: HARD_MAX_COST_USD,
      batchedAssertionsPerCall: ASSERTION_IDS.length,
      blindSpots: [...VLM_BLIND_SPOT_GUARDRAILS],
    },
  }
}

export function formatVlmLayoutMarkdown(report) {
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const lines = ['## 2. 摆错（VLM 视觉布局巡检）', '']
  if (!report || report.status === 'skipped') {
    lines.push(
      `- 状态：⏭️ 跳过（本机未配置环境变量 ${KEY_ENV_CANDIDATES.join(' / ')}；密钥绝不进 GitHub / PR CI，**跳过 ≠ 通过**）`,
      `- 护栏 1（模型与花费）：锁死 \`${report?.model ?? DEFAULT_VLM_MODEL}\` 单屏 5 断言合批，单轮硬上限 \`$${HARD_MAX_COST_USD.toFixed(2)}\``,
      `- 护栏 2（物理边界）：${VLM_BLIND_SPOT_GUARDRAILS.join(' ')}`,
      '',
    )
    return lines.join('\n')
  }
  const headline = report.status === 'passed'
    ? `✅ 通过（巡检 ${report.screensChecked} 屏，摆错 0 屏，实际花费 $${report.spentCostUsd.toFixed(4)} / 上限 $${report.maxCostUsd.toFixed(2)}）`
    : report.reason === 'no_screenshots_found'
      ? `❌ 失败（已配置凭证但待检截图为 0 张，0 屏绝不判通过）`
      : `❌ 检出摆错 ${report.failedScreens.length} 屏（共巡检 ${report.screensChecked} 屏，实际花费 $${report.spentCostUsd.toFixed(4)} / 上限 $${report.maxCostUsd.toFixed(2)}）`
  lines.push(
    `- 结论：${headline}`,
    `- 模型与合批：\`${report.model}\` · ${report.vlmCalls} 次调用（单屏 1 次合批 A1–A5） · 密钥来源 \`${report.credentialSource}\``,
    `- 护栏 2（物理边界）：${VLM_BLIND_SPOT_GUARDRAILS.join(' ')}`,
    '',
  )
  if (report.results.length > 0) {
    lines.push(
      '| 屏 | 结果 | 触发断言 | 证据摘要 | 花费 |',
      '|---|---|---|---|---:|',
      ...report.results.map((r) => {
        const failed = r.failedAssertions.length ? r.failedAssertions.join(', ') : '—'
        const detail = r.failedAssertions.length
          ? r.failedAssertions.map((id) => `${id}: ${r.assertions[id]?.evidence || r.summary}`).join('；')
          : (r.summary || '全部通过')
        return `| ${cell(r.screen)} | ${r.pass ? '✅ 正常' : '❌ 摆错'} | ${cell(failed)} | ${cell(detail)} | $${r.costUsd.toFixed(4)} |`
      }),
      '',
    )
  }
  return lines.join('\n')
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      model: { type: 'string', default: DEFAULT_VLM_MODEL },
      'max-cost-usd': { type: 'string', default: String(HARD_MAX_COST_USD) },
      out: { type: 'string', default: 'artifacts/experience-full-run/vlm-layout.json' },
      markdown: { type: 'string', default: 'artifacts/experience-full-run/vlm-layout.md' },
      'require-key': { type: 'boolean', default: false },
    },
  })
  const screenshots = values.dir ? discoverScreenshots(values.dir) : []
  const report = await runVlmLayoutCheck({
    screenshots,
    screenshotDir: values.dir ? path.resolve(values.dir) : null,
    model: values.model,
    maxCostUsd: Number(values['max-cost-usd']),
    requireKey: values['require-key'],
  })
  const outPath = path.resolve(values.out)
  const mdPath = path.resolve(values.markdown)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.mkdirSync(path.dirname(mdPath), { recursive: true })
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`)
  const md = formatVlmLayoutMarkdown(report)
  fs.writeFileSync(mdPath, md)
  process.stdout.write(md)
  if (report.status === 'failed') process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
