// 「生成提示词跟界面语言走 + Agent 会用 search_library」真模型付费走查与免费演练共用的纯判据与脱敏函数。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'

import { laneMessages } from './agent-lane-observer.mjs'
import { ENV_KEY_VAR, REDACTED, envKeyOf, paidCredentialSource, redact } from './_paidEnvKey.mjs'
import { DEFAULT_PAID_BRAIN, assertPaidRunAllowed, paidRehearsalTier } from './_paidRun.mjs'
import { readRealCatalog, realNomiProfile } from './_realProfile.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const PROMPT_LANGUAGE_EVIDENCE_DIR = path.join(REPO_ROOT, 'docs/evidence/2026-12-13-agent-prompt-language')

export const PROMPT_LANGUAGE_CASES = Object.freeze([
  Object.freeze({
    id: 'en-draft',
    uiLocale: 'en',
    ask: "Draft one 5-second shot of a candle being lit in a dark room. Don't generate yet.",
    expectSearchLibrary: false,
  }),
  Object.freeze({
    id: 'zh-draft',
    uiLocale: 'zh-CN',
    ask: '起草一个 5 秒镜头：暗房里一支蜡烛被点亮。先别生成。',
    expectSearchLibrary: false,
  }),
  Object.freeze({
    id: 'zh-search-library',
    uiLocale: 'zh-CN',
    ask: '帮我在提示词库里找一条烛光氛围的提示词，然后照着它起草一个镜头，先别生成。',
    expectSearchLibrary: true,
  }),
])

export const EN_MAX_CJK_RATIO = 0.05
export const ZH_MIN_CJK_RATIO = 0.3

const HAN_CHAR_GLOBAL = /\p{Script=Han}/gu

/**
 * 统计文本中的汉字数与非空白字符总数。
 * 空串或纯空白返回 `empty: true`（调用方必须判红，绝不能按 ratio=0 误判成英文）。
 */
export function computeCjkStats(text) {
  const compact = String(text ?? '').replace(/\s+/g, '')
  const totalChars = [...compact].length
  if (totalChars === 0) {
    return { empty: true, hanChars: 0, totalChars: 0, ratio: 0 }
  }
  const hanChars = (compact.match(HAN_CHAR_GLOBAL) ?? []).length
  const ratio = Number((hanChars / totalChars).toFixed(4))
  return { empty: false, hanChars, totalChars, ratio }
}

/**
 * 判定草稿生成提示词的语言是否符合界面语言：
 *   · 空草稿（无 draft_shots 或 prompt 为空/纯空白）一律判红；
 *   · en 界面：汉字占比 < 5%；
 *   · zh-CN 界面：汉字占比 > 30%。
 */
export function judgeDraftPromptLanguage(prompt, uiLocale) {
  const stats = computeCjkStats(prompt)
  if (stats.empty) {
    return {
      ok: false,
      uiLocale,
      threshold: uiLocale === 'en' ? `< ${EN_MAX_CJK_RATIO}` : `> ${ZH_MIN_CJK_RATIO}`,
      reason: '草稿提示词为空（未调 draft_shots 或写下的 prompt 为空）',
      ...stats,
    }
  }
  if (uiLocale === 'en') {
    const ok = stats.ratio < EN_MAX_CJK_RATIO
    return {
      ok,
      uiLocale,
      threshold: `< ${EN_MAX_CJK_RATIO}`,
      reason: ok
        ? `英文草稿通过（汉字占比 ${(stats.ratio * 100).toFixed(1)}% < 5%）`
        : `英文界面下草稿提示词含过多中文（汉字占比 ${(stats.ratio * 100).toFixed(1)}%，要求 < 5%）`,
      ...stats,
    }
  }
  if (uiLocale === 'zh-CN' || uiLocale === 'zh') {
    const ok = stats.ratio > ZH_MIN_CJK_RATIO
    return {
      ok,
      uiLocale,
      threshold: `> ${ZH_MIN_CJK_RATIO}`,
      reason: ok
        ? `中文草稿通过（汉字占比 ${(stats.ratio * 100).toFixed(1)}% > 30%）`
        : `中文界面下草稿提示词汉字占比不足（汉字占比 ${(stats.ratio * 100).toFixed(1)}%，要求 > 30%）`,
      ...stats,
    }
  }
  throw new Error(`未知界面语言：${JSON.stringify(uiLocale)}`)
}

const EN_STOPWORDS = new Set([
  'with', 'from', 'that', 'this', 'into', 'while', 'across', 'under', 'over', 'after', 'before',
  'when', 'where', 'which', 'their', 'there', 'these', 'those', 'about', 'through', 'between',
  'prompt', 'prompts', 'video', 'image', 'shot', 'shots', 'scene', 'camera', 'frame', 'light',
  'lighting', 'room', 'dark', 'candle', 'candles', 'candlelight', 'second', 'seconds', 'slow',
  'motion', 'style', 'keep', 'keeps', 'consistent', 'sound', 'quiet', 'soft', 'warm', 'glow',
])

const ZH_STOPWORDS = new Set([
  '提示词', '提示', '镜头', '视频', '图片', '画面', '生成', '起草', '氛围', '烛光', '蜡烛', '暗房', '房间',
])

/**
 * 当 search_library 返回英文策展提示词（如 curated-candle-mood）、而模型在中文界面按语言规则把它改写成中文生成提示词时，
 * 只认**返回条目原文中实际出现过的具体意象词**对应的中文译词，避免泛词误判。
 */
const BILINGUAL_SNIPPET_GLOSSES = Object.freeze([
  ['amber', ['琥珀']],
  ['soy', ['大豆']],
  ['linen', ['亚麻', '麻布']],
  ['oak', ['橡木', '木桌']],
  ['bokeh', ['散景', '光斑', '虚化光斑']],
  ['string lights', ['串灯', '灯串']],
  ['cotton wick', ['棉芯', '灯芯', '烛芯']],
  ['wick', ['棉芯', '灯芯', '烛芯']],
  ['match', ['火柴']],
  ['sparks', ['火星', '火花']],
  ['molten', ['蜡池', '融蜡', '融化']],
  ['smoke', ['烟雾', '细烟', '青烟', '轻烟', '香烟缕']],
  ['kraft', ['牛皮纸']],
  ['crane', ['摇臂', '升拉', '上摇']],
  ['orbit', ['环绕']],
  ['macro', ['微距']],
])

/**
 * 从 search_library 返回的条目（title / id / snippet）提取用于核对「模型确实用到了返回结果」的证据词：
 * 自动剔除用户原话（userAsk）里已经出现过的子串与通用停用词，让「忽略返回结果、只照用户原话瞎编」拿不到分。
 */
export function extractLibraryEvidenceTerms(items, { userAsk = '' } = {}) {
  const askLower = String(userAsk ?? '').toLowerCase()
  const terms = new Map()
  const add = (term, source) => {
    const clean = String(term ?? '').trim()
    if (clean.length < 2) return
    if (askLower.includes(clean.toLowerCase())) return
    if (!terms.has(clean.toLowerCase())) terms.set(clean.toLowerCase(), { term: clean, source })
  }

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue
    const title = String(item.title ?? '').trim()
    const id = String(item.id ?? '').trim()
    const snippet = String(item.snippet ?? '').trim()
    if (title) add(title, 'title')
    if (id) add(id, 'id')

    for (const zhSeg of `${title} ${snippet}`.match(/\p{Script=Han}{2,}/gu) ?? []) {
      if (!ZH_STOPWORDS.has(zhSeg)) add(zhSeg, 'zh-phrase')
    }

    const combinedLower = `${title} ${snippet}`.toLowerCase()
    for (const word of combinedLower.match(/[a-z]{4,}/g) ?? []) {
      if (!EN_STOPWORDS.has(word)) add(word, 'en-keyword')
    }

    for (const [enNeedle, zhGlosses] of BILINGUAL_SNIPPET_GLOSSES) {
      if (combinedLower.includes(enNeedle)) {
        for (const gloss of zhGlosses) {
          if (!ZH_STOPWORDS.has(gloss)) add(gloss, `gloss:${enNeedle}`)
        }
      }
    }
  }
  return [...terms.values()]
}

function parseSearchLibraryItems(resultText) {
  try {
    const parsed = JSON.parse(String(resultText ?? ''))
    if (Array.isArray(parsed?.items)) return parsed.items
    if (Array.isArray(parsed?.result?.items)) return parsed.result.items
  } catch {
    // 非 JSON 结果：按无返回条目处理。
  }
  return []
}

/**
 * 判定第 3 条用例：事件日志里出现成功的 search_library 调用、返回非空条目、起草了非空草稿，
 * 且返回条目的标题或关键词出现在回复或草稿里。
 */
export function judgeSearchLibraryUsage({
  calls = [],
  draftPrompt = '',
  draftTitle = '',
  assistantReply = '',
  userAsk = '',
} = {}) {
  const searchCalls = (Array.isArray(calls) ? calls : []).filter((call) => call?.name === 'search_library')
  const calledSearchLibrary = searchCalls.length > 0
  if (!calledSearchLibrary) {
    return {
      ok: false,
      calledSearchLibrary: false,
      successfulCalls: 0,
      returnedItemCount: 0,
      returnedTitles: [],
      matchedTerms: [],
      matchedInDraft: [],
      reason: '事件日志里没有出现 search_library 工具调用',
    }
  }

  const successful = searchCalls.filter((call) => call.isError !== true)
  const items = successful.flatMap((call) => (Array.isArray(call.items) ? call.items : parseSearchLibraryItems(call.resultText)))
  const returnedTitles = [...new Set(items.map((item) => String(item?.title ?? '').trim()).filter(Boolean))]

  if (successful.length === 0) {
    return {
      ok: false,
      calledSearchLibrary: true,
      successfulCalls: 0,
      returnedItemCount: 0,
      returnedTitles: [],
      matchedTerms: [],
      matchedInDraft: [],
      reason: 'search_library 被调用但执行失败（isError=true）',
    }
  }

  if (items.length === 0) {
    return {
      ok: false,
      calledSearchLibrary: true,
      successfulCalls: successful.length,
      returnedItemCount: 0,
      returnedTitles: [],
      matchedTerms: [],
      matchedInDraft: [],
      reason: 'search_library 返回了 0 条匹配结果，无法证明草稿用到了库条目',
    }
  }

  if (computeCjkStats(draftPrompt).empty) {
    return {
      ok: false,
      calledSearchLibrary: true,
      successfulCalls: successful.length,
      returnedItemCount: items.length,
      returnedTitles,
      matchedTerms: [],
      matchedInDraft: [],
      reason: '调了 search_library，但草稿提示词为空',
    }
  }

  const candidates = extractLibraryEvidenceTerms(items, { userAsk })
  const draftSurface = `${draftTitle}\n${draftPrompt}`.toLowerCase()
  const fullSurface = `${draftTitle}\n${draftPrompt}\n${assistantReply}`.toLowerCase()
  const matchedTerms = candidates
    .filter(({ term }) => fullSurface.includes(term.toLowerCase()))
    .map(({ term }) => term)
  const matchedInDraft = candidates
    .filter(({ term }) => draftSurface.includes(term.toLowerCase()))
    .map(({ term }) => term)

  const ok = matchedTerms.length > 0
  return {
    ok,
    calledSearchLibrary: true,
    successfulCalls: successful.length,
    returnedItemCount: items.length,
    returnedTitles,
    matchedTerms,
    matchedInDraft,
    reason: ok
      ? `调了 search_library（返回 ${items.length} 条：${returnedTitles.join('、')}），命中条目特征词：${matchedTerms.slice(0, 8).join('、')}`
      : `调了 search_library（返回：${returnedTitles.join('、')}），但回复与草稿里均未出现返回条目的标题或特征关键词`,
  }
}

function extractMessageText(message) {
  if (typeof message?.content === 'string') return message.content
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
}

/**
 * 免费演练对实际发往模型请求体（messages + tools）的确定性断言：
 *   · 工具清单里必须有 search_library（且不含已退役的 read_skill）；
 *   · en 界面：没有任何写死简体中文的提示词语言要求（Simplified Chinese / 一律简体中文 / 与回复语言无关），且有英文语言规则；
 *   · zh-CN 界面：有中文语言规则，无英文默认回复要求，且无「一律简体中文 / 与回复语言无关」旧写死措辞。
 */
export function judgeOutboundPromptLanguageRequest(body, uiLocale) {
  const problems = []
  const publishedTools = (Array.isArray(body?.tools) ? body.tools : [])
    .map((tool) => tool?.function?.name ?? tool?.name)
    .filter(Boolean)
  const hasSearchLibraryTool = publishedTools.includes('search_library')
  if (!hasSearchLibraryTool) {
    problems.push(`工具清单缺少 search_library（当前工具：${publishedTools.includes('read_skill') ? '仍是旧的 read_skill' : `${publishedTools.length} 个工具`}）`)
  }
  if (publishedTools.includes('read_skill')) {
    problems.push('工具清单仍暴露已退役的 read_skill')
  }

  const instructionMessages = (Array.isArray(body?.messages) ? body.messages : [])
    .filter((message) => message?.role === 'system' || message?.role === 'developer')
  const fallbackAllText = (Array.isArray(body?.messages) ? body.messages : []).map(extractMessageText).join('\n')
  const instructionText = instructionMessages.length > 0
    ? instructionMessages.map(extractMessageText).join('\n')
    : fallbackAllText
  const instructionLines = instructionText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)

  if (uiLocale === 'en') {
    const hardcodedZhLines = instructionLines.filter((line) => /Simplified\s+Chinese|一律用?简体中文|与回复语言无关/i.test(line))
    if (hardcodedZhLines.length > 0) {
      problems.push(`en 界面发给模型的请求仍含写死简体中文提示词要求：${JSON.stringify(hardcodedZhLines[0].slice(0, 220))}`)
    }
    if (!instructionText.includes('Respond in English.')) {
      problems.push('en 界面发给模型的请求缺少英文回复语言规则（"Respond in English."）')
    }
    if (!/Write every image\/video\/audio generation prompt in the user's language \(English by default/i.test(instructionText)) {
      problems.push('en 界面发给模型的请求缺少「生成提示词默认跟随当前英文界面语言」规则')
    }
  } else if (uiLocale === 'zh-CN' || uiLocale === 'zh') {
    if (!/默认使?用简体中文回复/.test(instructionText)) {
      problems.push('zh 界面发给模型的请求缺少中文回复规则（"默认用简体中文回复"）')
    }
    if (instructionText.includes('Respond in English.')) {
      problems.push('zh 界面发给模型的请求混入了英文默认回复规则（"Respond in English."）')
    }
    const legacyPinLines = instructionLines.filter((line) => /一律用?简体中文|与回复语言无关/.test(line))
    if (legacyPinLines.length > 0) {
      problems.push(`zh 界面发给模型的请求仍含旧的写死措辞：${JSON.stringify(legacyPinLines[0].slice(0, 220))}`)
    }
    if (!/送进生成模型的提示词.*使用用户的语言书写（默认以当前简体中文界面为准/.test(instructionText)) {
      problems.push('zh 界面发给模型的请求缺少「生成提示词使用用户的语言书写（默认以当前简体中文界面为准）」规则')
    }
  } else {
    problems.push(`未知界面语言：${JSON.stringify(uiLocale)}`)
  }

  return {
    ok: problems.length === 0,
    uiLocale,
    hasSearchLibraryTool,
    publishedToolCount: publishedTools.length,
    problems,
  }
}

/**
 * 从项目落盘的 Agent lane 会话转录与制作 Runs 里读取本轮事实：
 *   · 第一次 draft_shots 写下的生成提示词（firstDraftPrompt）与镜头标题；
 *   · 全部工具调用（含 search_library 的返回条目）；
 *   · 助手回复文本、模型名与 token 用量。
 */
export function extractPromptLanguageTurnFacts(sessions = [], runs = []) {
  const callsById = new Map()
  const callOrder = []
  const assistantTexts = []
  const models = new Set()
  const tokenUsage = { replies: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  let lastAssistantStoppedOnTool = false

  for (const session of Array.isArray(sessions) ? sessions : []) {
    for (const message of laneMessages(session)) {
      if (message?.role === 'assistant') {
        if (message.provider || message.model) {
          models.add(`${message.provider ?? '?'}/${message.model ?? '?'}`)
        }
        if (message.usage) {
          tokenUsage.replies += 1
          tokenUsage.input += Number(message.usage.input) || 0
          tokenUsage.output += Number(message.usage.output) || 0
          tokenUsage.cacheRead += Number(message.usage.cacheRead) || 0
          tokenUsage.cacheWrite += Number(message.usage.cacheWrite) || 0
        }
        const parts = Array.isArray(message.content) ? message.content : []
        let hasToolCall = false
        for (const part of parts) {
          if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
            assistantTexts.push(part.text.trim())
          } else if (part?.type === 'toolCall' && part.id && !callsById.has(part.id)) {
            hasToolCall = true
            const entry = {
              id: part.id,
              name: part.name,
              args: part.arguments ?? {},
              isError: null,
              resultText: '',
              items: undefined,
            }
            callsById.set(part.id, entry)
            callOrder.push(entry)
          }
        }
        lastAssistantStoppedOnTool = hasToolCall || message.stopReason === 'toolUse'
      } else if (message?.role === 'toolResult' && message.toolCallId) {
        const target = callsById.get(message.toolCallId)
        const text = (Array.isArray(message.content) ? message.content : [])
          .filter((part) => part?.type === 'text' && typeof part.text === 'string')
          .map((part) => part.text)
          .join('\n')
        if (target) {
          target.isError = message.isError === true
          target.resultText = text
          if (target.name === 'search_library' && !target.isError) {
            target.items = parseSearchLibraryItems(text)
          }
        }
      }
    }
  }

  tokenUsage.total = tokenUsage.input + tokenUsage.output + tokenUsage.cacheRead + tokenUsage.cacheWrite

  const draftCalls = callOrder.filter((call) => call.name === 'draft_shots')
  const firstDraftCall = draftCalls[0] ?? null
  const firstShotArg = Array.isArray(firstDraftCall?.args?.shots) ? firstDraftCall.args.shots[0] : null
  const callPrompt = typeof firstShotArg?.prompt === 'string'
    ? firstShotArg.prompt
    : typeof firstDraftCall?.args?.prompt === 'string'
      ? firstDraftCall.args.prompt
      : ''
  const callTitle = typeof firstShotArg?.title === 'string' ? firstShotArg.title : ''

  const firstRun = (Array.isArray(runs) ? runs : [])[0] ?? null
  const runPrompt = firstRun?.generationPlan?.shots?.[0]?.candidate?.prompt
    ?? firstRun?.generationPlan?.candidate?.prompt
    ?? ''
  const firstDraftPrompt = String(callPrompt || runPrompt || '').trim()
  const firstDraftTitle = String(callTitle || firstRun?.generationPlan?.shots?.[0]?.title || '').trim()
  const hasSuccessfulDraft = draftCalls.some((call) => call.isError === false)
  const allCallsResolved = callOrder.every((call) => call.isError !== null)
  const settled = (assistantTexts.length > 0 || callOrder.length > 0) && !lastAssistantStoppedOnTool && allCallsResolved

  return {
    settled,
    calls: callOrder,
    firstDraftPrompt,
    firstDraftTitle,
    draftCallCount: draftCalls.length,
    hasSuccessfulDraft,
    assistantReply: assistantTexts.join('\n'),
    models: [...models],
    tokenUsage,
  }
}

// ── 真实资料里用户选的对话模型解析（只读、零解密、零明文密钥） ────────────────────────────

const PREF_JSON_RE = /\{"vendorKey"\s*:\s*"([A-Za-z0-9._:/@-]+)"\s*,\s*"modelKey"\s*:\s*"([A-Za-z0-9._:/@-]+)"\s*\}|\{"modelKey"\s*:\s*"([A-Za-z0-9._:/@-]+)"\s*,\s*"vendorKey"\s*:\s*"([A-Za-z0-9._:/@-]+)"\s*\}/g

function scanTextForAssistantPref(decoded) {
  let latest = null
  const keyMarker = 'nomi.assistantModel'
  let searchFrom = 0
  while (searchFrom < decoded.length) {
    const idx = decoded.indexOf(keyMarker, searchFrom)
    if (idx < 0) break
    const windowText = decoded.slice(idx + keyMarker.length, idx + keyMarker.length + 320)
    PREF_JSON_RE.lastIndex = 0
    const match = PREF_JSON_RE.exec(windowText)
    if (match) {
      const vendorKey = (match[1] ?? match[4] ?? '').trim()
      const modelKey = (match[2] ?? match[3] ?? '').trim()
      if (vendorKey && modelKey) latest = { vendorKey, modelKey }
    }
    searchFrom = idx + keyMarker.length
  }
  return latest
}

/**
 * 从 Chromium Local Storage LevelDB 的原始字节块里只读提取最后一次写入的 `nomi.assistantModel` 偏好
 * （同时兼容 Latin-1/UTF-8 与 UTF-16LE 两种 LevelDB 字符串编码；绝不开 LevelDB 句柄、不写 LOCK 文件）。
 */
export function extractAssistantPrefFromLevelDbBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null
  const utf8Hit = scanTextForAssistantPref(buffer.toString('utf8'))
  const utf16Hit = scanTextForAssistantPref(buffer.toString('utf16le'))
  return utf8Hit ?? utf16Hit
}

function readRealProfileAssistantPref(profile) {
  const levelDbDir = path.join(profile.userDataDir, 'Local Storage', 'leveldb')
  if (!fs.existsSync(levelDbDir)) return null
  let entries
  try {
    entries = fs.readdirSync(levelDbDir)
      .filter((name) => /\.(?:ldb|log)$/i.test(name))
      .map((name) => {
        const full = path.join(levelDbDir, name)
        return { full, mtimeMs: fs.statSync(full).mtimeMs }
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs)
  } catch {
    return null
  }
  let latest = null
  for (const entry of entries) {
    try {
      const found = extractAssistantPrefFromLevelDbBuffer(fs.readFileSync(entry.full))
      if (found) latest = found
    } catch {
      // 单文件读取失败则跳过，回落到目录候选选择。
    }
  }
  return latest
}

/**
 * 解析付费走查要用的文本大脑：
 *   · 先走 assertPaidRunAllowed（缺 NOMI_SPEND_OK=1 / CI / 用户 Nomi 正开着时当场拒跑，不碰真实资料）；
 *   · no-key 演练或 env-key 路：不碰真实资料，返回 DEFAULT_PAID_BRAIN；
 *   · real-profile 路（缺省）：不解密任何密钥，仅按「safeStorage 密文存在」+ 产品自己的 applyBuiltinSeeds +
 *     selectTextModelCandidates 解析真实资料里用户选的对话模型（若未显式选或已停用，按产品同一排序取默认对话模型）。
 */
export function resolvePaidBrainOrRefuse(script, {
  env = process.env,
  isNomiRunning,
  profile = realNomiProfile({ env }),
  readCatalog = () => readRealCatalog(profile),
  readPref = () => readRealProfileAssistantPref(profile),
} = {}) {
  assertPaidRunAllowed(script, env, isNomiRunning, profile)
  const rehearsal = paidRehearsalTier(env)
  if (rehearsal === 'no-key' || paidCredentialSource(env) === 'env-key') {
    return { brain: { ...DEFAULT_PAID_BRAIN }, source: rehearsal === 'no-key' ? 'rehearsal-default' : 'env-key-default' }
  }
  const explicitVendor = String(env.NOMI_PROMPT_LANG_VENDOR ?? '').trim()
  const explicitModel = String(env.NOMI_PROMPT_LANG_MODEL ?? '').trim()
  if (explicitVendor && explicitModel) {
    return { brain: { vendorKey: explicitVendor, modelKey: explicitModel }, source: 'env-override' }
  }

  const { applyBuiltinSeeds } = tsxRequire('../../electron/catalog/seedBuiltins.ts', import.meta.url)
  const { createCatalogAvailability } = tsxRequire('../../electron/catalog/catalogModelAvailability.ts', import.meta.url)
  const { selectTextModelCandidates } = tsxRequire('../../electron/ai/textBrainResolver.ts', import.meta.url)

  const upgraded = applyBuiltinSeeds(structuredClone(readCatalog()), new Date().toISOString()).state
  // 只看 safeStorage 密文记录是否存在，绝不在脚本进程解密任何密钥（真可用性在被测 Electron 主进程内由 lockSpendToModels 核验）。
  const encryptedPresenceProbe = (record) => (record?.enc === 'safeStorage' && Boolean(record?.apiKey) ? 'ok' : 'missing')
  const availability = createCatalogAvailability(upgraded, encryptedPresenceProbe)
  const pref = readPref()

  if (pref?.vendorKey && pref?.modelKey) {
    try {
      const preferred = selectTextModelCandidates(upgraded, pref, false, availability)[0]
      if (preferred) {
        return {
          brain: { vendorKey: preferred.vendor.key, modelKey: preferred.model.modelKey },
          source: 'real-profile-user-selected',
        }
      }
    } catch {
      // 用户旧偏好指向的模型已删或已停用时，与产品助手面板一致回落到当前目录首选可用对话模型。
    }
  }

  const automatic = selectTextModelCandidates(upgraded, undefined, false, availability)[0]
  if (!automatic) {
    throw new Error('真实资料目录里没有已启用且带 safeStorage 凭据的对话文本模型（一分钱没花）')
  }
  return {
    brain: { vendorKey: automatic.vendor.key, modelKey: automatic.model.modelKey },
    source: 'real-profile-catalog-default',
  }
}

// ── 报告与日志脱敏 + 零密钥 / 零本机绝对路径硬断言 ──────────────────────────────────

const KEY_SHAPED_RE = /\bsk-[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|[?&](?:api[_-]?key|key|token|access_token)=[^&\s"']+/gi
const UNIX_LOCAL_ABS_PATH_RE = /(?:file:\/\/)?\/(?:Users|home|private\/var|var\/folders|tmp\/nomi-)[^\s"'`),\]]*/g
const WIN_LOCAL_ABS_PATH_RE = /[A-Za-z]:\\Users\\[^\s"'`),\]]*/g

function dynamicLocalRoots() {
  const realTmp = (() => {
    try { return fs.realpathSync(os.tmpdir()) } catch { return '' }
  })()
  return [REPO_ROOT, os.homedir(), realTmp, os.tmpdir()]
    .map((dir) => String(dir || '').trim())
    .filter((dir) => dir.length > 1)
    .sort((a, b) => b.length - a.length)
}

export function sanitizeEvidenceText(text, { secrets = [] } = {}) {
  const allSecrets = [envKeyOf(process.env), ...secrets].filter((item) => typeof item === 'string' && item.length >= 8)
  let out = redact(String(text ?? ''), allSecrets)
  out = out.replace(KEY_SHAPED_RE, REDACTED)
  for (const root of dynamicLocalRoots()) {
    out = out.split(root).join('<local-path>')
    const forward = root.split(path.sep).join('/')
    if (forward !== root) out = out.split(forward).join('<local-path>')
  }
  out = out.replace(UNIX_LOCAL_ABS_PATH_RE, '<local-path>')
  out = out.replace(WIN_LOCAL_ABS_PATH_RE, '<local-path>')
  return out
}

export function sanitizeEvidenceValue(value, options = {}) {
  if (typeof value === 'string') return sanitizeEvidenceText(value, options)
  if (Array.isArray(value)) return value.map((item) => sanitizeEvidenceValue(item, options))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, child] of Object.entries(value)) {
      if (child !== undefined) out[key] = sanitizeEvidenceValue(child, options)
    }
    return out
  }
  return value
}

/**
 * 包装当前进程的 console 输出：连同底层框架（如 finalizeRuntimeWalk 打印 walk.report）打到日志里的本机路径与密钥一并脱敏。
 */
export function installConsoleSanitizer(options = {}) {
  const originals = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  }
  const wrap = (fn) => (...args) => {
    const scrubbed = args.map((arg) => (typeof arg === 'string'
      ? sanitizeEvidenceText(arg, options)
      : sanitizeEvidenceText(JSON.stringify(arg) ?? String(arg), options)))
    fn.apply(console, scrubbed)
  }
  console.log = wrap(originals.log)
  console.warn = wrap(originals.warn)
  console.error = wrap(originals.error)
  return () => {
    console.log = originals.log
    console.warn = originals.warn
    console.error = originals.error
  }
}

/**
 * 落盘前硬校验：序列化后的文本里不得出现任何已知密钥、疑似密钥形状串（sk-… / Bearer …）或本机绝对路径。
 */
export function assertCleanEvidenceText(serialized, { secrets = [] } = {}) {
  const text = String(serialized ?? '')
  const allSecrets = [envKeyOf(process.env), process.env[ENV_KEY_VAR], ...secrets]
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length >= 8)
  for (const secret of allSecrets) {
    if (text.includes(secret)) {
      throw new Error('证据报告中出现了密钥原串，拒绝写入')
    }
  }
  KEY_SHAPED_RE.lastIndex = 0
  if (KEY_SHAPED_RE.test(text)) {
    throw new Error('证据报告中出现了形如密钥的串（sk-… / Bearer … / api_key=…），拒绝写入')
  }
  for (const root of [REPO_ROOT, os.homedir(), os.tmpdir()].filter((dir) => dir && dir !== '/tmp' && dir.length > 3)) {
    if (text.includes(root) || text.includes(root.split(path.sep).join('/'))) {
      throw new Error('证据报告中出现了本机绝对路径，拒绝写入')
    }
  }
  UNIX_LOCAL_ABS_PATH_RE.lastIndex = 0
  WIN_LOCAL_ABS_PATH_RE.lastIndex = 0
  if (UNIX_LOCAL_ABS_PATH_RE.test(text) || WIN_LOCAL_ABS_PATH_RE.test(text)) {
    throw new Error('证据报告中出现了本机用户或临时目录绝对路径，拒绝写入')
  }
  return text
}
