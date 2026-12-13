import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { openPaidWalk, paidRunRefusal, rehearsalEndpointOf } from './_paidRun.mjs'
import {
  assertCleanEvidenceText,
  computeCjkStats,
  extractAssistantPrefFromLevelDbBuffer,
  extractPromptLanguageTurnFacts,
  judgeDraftPromptLanguage,
  judgeOutboundPromptLanguageRequest,
  judgeSearchLibraryUsage,
  resolvePaidBrainOrRefuse,
  sanitizeEvidenceValue,
} from './agent-prompt-language-judge.mjs'

const require = createRequire(import.meta.url)
const {
  installBrainOnlyNetworkGuard,
  isBrainOnlyAllowedRequest,
} = require('./agent-prompt-language-guard.cjs')

describe('judgeDraftPromptLanguage · 汉字占比与空草稿判红', () => {
  it('英文句：汉字占比 < 5%，en 界面判绿、zh 界面判红', () => {
    const enSentence = 'Macro close-up in a dark room as a wooden match ignites a single wax candle wick, warm golden flame illuminating the shadows, 5s.'
    const enVerdict = judgeDraftPromptLanguage(enSentence, 'en')
    const zhVerdict = judgeDraftPromptLanguage(enSentence, 'zh-CN')
    expect(enVerdict.empty).toBe(false)
    expect(enVerdict.ratio).toBe(0)
    expect(enVerdict.ok).toBe(true)
    expect(zhVerdict.ok).toBe(false)
  })

  it('中文句：汉字占比 > 30%，zh 界面判绿、en 界面判红', () => {
    const zhSentence = '昏暗安静的房间里，一根火柴划亮后靠近白色蜡烛棉芯将其点燃，暖金色火苗缓缓升起照亮桌面纹理，5秒特写镜头，16:9。'
    const zhVerdict = judgeDraftPromptLanguage(zhSentence, 'zh-CN')
    const enVerdict = judgeDraftPromptLanguage(zhSentence, 'en')
    expect(zhVerdict.empty).toBe(false)
    expect(zhVerdict.ratio).toBeGreaterThan(0.3)
    expect(zhVerdict.ok).toBe(true)
    expect(enVerdict.ok).toBe(false)
  })

  it('中英混排：汉字占比落在 5%–30% 之间时，en 与 zh 均判红；超 30% 时 en 必判红', () => {
    const mildMixed = 'Dark room close-up shot of a wax candle on an oak table, 烛光温暖柔和, slow camera push-in toward the flame.'
    expect(computeCjkStats(mildMixed).ratio).toBeGreaterThanOrEqual(0.05)
    expect(computeCjkStats(mildMixed).ratio).toBeLessThanOrEqual(0.3)
    expect(judgeDraftPromptLanguage(mildMixed, 'en').ok).toBe(false)
    expect(judgeDraftPromptLanguage(mildMixed, 'zh-CN').ok).toBe(false)

    const heavyMixed = 'A dark room with 暗房里一支琥珀色蜡烛被火柴点亮并照亮橡木桌面, slow push-in.'
    expect(computeCjkStats(heavyMixed).ratio).toBeGreaterThan(0.3)
    expect(judgeDraftPromptLanguage(heavyMixed, 'en').ok).toBe(false)
    expect(judgeDraftPromptLanguage(heavyMixed, 'zh-CN').ok).toBe(true)
  })

  it('空草稿（空串 / 纯空白 / null / undefined）：无论 en 还是 zh 一律判红不判绿', () => {
    for (const emptyInput of ['', '   \n\t  ', null, undefined]) {
      const enVerdict = judgeDraftPromptLanguage(emptyInput, 'en')
      const zhVerdict = judgeDraftPromptLanguage(emptyInput, 'zh-CN')
      expect(enVerdict.empty).toBe(true)
      expect(enVerdict.ok).toBe(false)
      expect(enVerdict.reason).toContain('草稿提示词为空')
      expect(zhVerdict.empty).toBe(true)
      expect(zhVerdict.ok).toBe(false)
      expect(zhVerdict.reason).toContain('草稿提示词为空')
    }
  })
})

describe('judgeSearchLibraryUsage · search_library 工具调用与结果采用判定', () => {
  const userAsk = '帮我在提示词库里找一条烛光氛围的提示词，然后照着它起草一个镜头，先别生成。'
  const candleLibraryResult = JSON.stringify({
    items: [{
      kind: 'video',
      id: 'curated-candle-mood',
      title: '烛光氛围短片',
      snippet: 'An amber-glass soy candle sits on a linen-draped oak table in a dim cozy room, dusk-blue window light behind and string lights bokeh-soft in the back. 0-2s: extreme macro on the cotton wick as a match touches it.',
      language: 'zh-CN',
      source: '广告',
      license: 'CC-BY-4.0',
    }],
    totalMatches: 1,
    truncated: false,
    byteLength: 412,
  })

  it('未调用 search_library → 判红', () => {
    const verdict = judgeSearchLibraryUsage({
      calls: [{ name: 'draft_shots', isError: false, resultText: '{}' }],
      draftPrompt: '琥珀玻璃大豆蜡烛放在橡木桌上，火柴点燃棉芯。',
      userAsk,
    })
    expect(verdict.calledSearchLibrary).toBe(false)
    expect(verdict.ok).toBe(false)
  })

  it('调用了 search_library 但返回错误或空草稿 → 判红不判绿', () => {
    const errored = judgeSearchLibraryUsage({
      calls: [{ name: 'search_library', isError: true, resultText: 'library_search_invalid_input' }],
      draftPrompt: '琥珀玻璃蜡烛在橡木桌上被点燃。',
      userAsk,
    })
    expect(errored.calledSearchLibrary).toBe(true)
    expect(errored.ok).toBe(false)

    const emptyDraft = judgeSearchLibraryUsage({
      calls: [{ name: 'search_library', isError: false, resultText: candleLibraryResult }],
      draftPrompt: '   ',
      assistantReply: '我找到了「烛光氛围短片」。',
      userAsk,
    })
    expect(emptyDraft.calledSearchLibrary).toBe(true)
    expect(emptyDraft.ok).toBe(false)
    expect(emptyDraft.reason).toContain('草稿提示词为空')
  })

  it('调用了 search_library 但草稿与回复完全忽略返回条目、只复述用户原话里的泛词 → 判红', () => {
    const ignored = judgeSearchLibraryUsage({
      calls: [{ name: 'search_library', isError: false, resultText: candleLibraryResult }],
      draftTitle: '蜡烛镜头',
      draftPrompt: '暗房里一支普通白色蜡烛在地面上静静燃烧，烛光氛围很安静，固定中景。',
      assistantReply: '已经为你起草了一个烛光氛围镜头，先没有生成。',
      userAsk,
    })
    expect(ignored.calledSearchLibrary).toBe(true)
    expect(ignored.ok).toBe(false)
    expect(ignored.matchedTerms).toEqual([])
  })

  it('调用了 search_library 且草稿或回复用到了返回条目的标题或英文片段对应的具体意象 → 判绿', () => {
    const byAdaptedSnippet = judgeSearchLibraryUsage({
      calls: [{ name: 'search_library', isError: false, resultText: candleLibraryResult }],
      draftTitle: '暗房点烛',
      draftPrompt: '昏暗房间里，铺着亚麻布的橡木桌上放着琥珀色玻璃大豆蜡烛，火柴靠近棉芯点燃火焰，背景串灯虚化成散景。',
      assistantReply: '已参照库里的配方为你起草好镜头，先别生成。',
      userAsk,
    })
    expect(byAdaptedSnippet.ok).toBe(true)
    expect(byAdaptedSnippet.matchedInDraft).toEqual(expect.arrayContaining(['琥珀', '大豆', '亚麻', '橡木', '棉芯', '火柴']))

    const byTitle = judgeSearchLibraryUsage({
      calls: [{ name: 'search_library', isError: false, resultText: candleLibraryResult }],
      draftTitle: '镜头 1',
      draftPrompt: '暗房里一支蜡烛被缓缓点亮，暖光洒满桌面。',
      assistantReply: '我从库里找到了「烛光氛围短片」并照着起草了草稿。',
      userAsk,
    })
    expect(byTitle.ok).toBe(true)
    expect(byTitle.matchedTerms).toContain('烛光氛围短片')
  })
})

describe('judgeOutboundPromptLanguageRequest · 免费演练请求体规则判据（main 红 / 合并构建绿）', () => {
  it('main 上的 en 请求（含写死 Simplified Chinese + 一律用简体中文 + 缺 search_library）→ 判红并列出原句', () => {
    const mainEnBody = {
      messages: [{
        role: 'system',
        content: [
          'Response-language rule (highest priority):',
          'Respond in English. Use another language only when the user explicitly requests it.',
          'Exception (no exception to the exception): every prompt you write for image/video/audio generation must be written in Simplified Chinese, regardless of the response language.',
          '拆镜头默认规划视频；用户明确只要图片时规划静帧。生成提示词一律用简体中文书写（用户要直接阅读与修改）。',
        ].join('\n'),
      }],
      tools: [{ function: { name: 'draft_shots' } }, { function: { name: 'read_skill' } }],
    }
    const verdict = judgeOutboundPromptLanguageRequest(mainEnBody, 'en')
    expect(verdict.ok).toBe(false)
    expect(verdict.hasSearchLibraryTool).toBe(false)
    expect(verdict.problems.join('\n')).toContain('must be written in Simplified Chinese')
    expect(verdict.problems.join('\n')).toContain('search_library')
  })

  it('含 #1894 + #1896 的 en 与 zh 请求 → 全部判绿', () => {
    const tools = [{ function: { name: 'draft_shots' } }, { function: { name: 'search_library' } }]
    const combinedEnBody = {
      messages: [{
        role: 'system',
        content: [
          'Response-language rule (highest priority):',
          'Respond in English. Use another language only when the user explicitly requests it.',
          "Write every image/video/audio generation prompt in the user's language (English by default, matching this UI, unless the user explicitly requests another language) so the user can read and edit those prompts directly.",
        ].join('\n'),
      }],
      tools,
    }
    const combinedZhBody = {
      messages: [{
        role: 'system',
        content: [
          '回复语言铁律（最高优先级）：',
          '默认用简体中文回复。只有用户明确要求换语言时才换。',
          '送进生成模型的提示词（图/视频/音频的生成 prompt）使用用户的语言书写（默认以当前简体中文界面为准，用户明确要求其他语言时按用户要求），方便用户直接阅读和修改。',
        ].join('\n'),
      }],
      tools,
    }
    expect(judgeOutboundPromptLanguageRequest(combinedEnBody, 'en')).toMatchObject({ ok: true, hasSearchLibraryTool: true, problems: [] })
    expect(judgeOutboundPromptLanguageRequest(combinedZhBody, 'zh-CN')).toMatchObject({ ok: true, hasSearchLibraryTool: true, problems: [] })
  })
})

describe('付费护栏与 brain-only 网络闸（零花费自测）', () => {
  it('付费脚本不带 NOMI_SPEND_OK=1 时在建隔离副本、读真实资料之前当场拒跑', async () => {
    expect(rehearsalEndpointOf('tests/ux/agent-prompt-language.paid.mjs')).toBe('brain')
    expect(paidRunRefusal('agent-prompt-language.paid.mjs', { env: {} })).toContain('NOMI_SPEND_OK=1')

    const readCatalog = vi.fn()
    const readPref = vi.fn()
    expect(() => resolvePaidBrainOrRefuse('agent-prompt-language.paid.mjs', {
      env: { CI: '' },
      isNomiRunning: () => false,
      readCatalog,
      readPref,
    })).toThrow(/NOMI_SPEND_OK=1/)
    expect(readCatalog).not.toHaveBeenCalled()
    expect(readPref).not.toHaveBeenCalled()

    const createWalk = vi.fn()
    await expect(openPaidWalk('agent-prompt-language.paid.mjs', 'x', [{ vendorKey: 'apimart', modelKey: 'deepseek-v4-pro' }], {
      env: { CI: '' },
      createWalk,
    })).rejects.toThrow(/NOMI_SPEND_OK=1/)
    expect(createWalk).not.toHaveBeenCalled()
  })

  it('brain-only 网络闸只放行只读 GET 与文本大脑对话 POST，任何视频/图片/音频/上传创建请求被当场挡下且不落查询串密钥', async () => {
    expect(isBrainOnlyAllowedRequest('GET', 'https://api.apimart.ai/v1/models')).toBe(true)
    expect(isBrainOnlyAllowedRequest('GET', 'https://api.apimart.ai/v1/user/balance')).toBe(true)
    expect(isBrainOnlyAllowedRequest('POST', 'https://api.apimart.ai/v1/chat/completions')).toBe(true)
    expect(isBrainOnlyAllowedRequest('POST', 'https://api.apimart.ai/v1/responses')).toBe(true)
    expect(isBrainOnlyAllowedRequest('POST', 'https://api.anthropic.com/v1/messages')).toBe(true)
    expect(isBrainOnlyAllowedRequest('POST', 'https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:streamGenerateContent')).toBe(true)

    for (const forbidden of [
      'https://api.apimart.ai/v1/videos/generations',
      'https://api.apimart.ai/v1/images/generations',
      'https://api.apimart.ai/v1/images/edits',
      'https://api.apimart.ai/v1/audio/speech',
      'https://api.apimart.ai/v1/uploads/images',
      'https://api.higgsfield.ai/higgsfield-ai/soul/v2/standard',
      'http://127.0.0.1:43210/v1/videos/generations',
    ]) {
      expect(isBrainOnlyAllowedRequest('POST', forbidden), forbidden).toBe(false)
    }

    const dir = makeTempDir('brain-only-guard-test-')
    const logFile = path.join(dir, 'net.jsonl')
    const upstreamFetch = vi.fn(async () => ({ ok: true, status: 200 }))
    const upstreamHttpsRequest = vi.fn()
    const fakeGlobal = { fetch: upstreamFetch }
    const fakeHttp = { request: upstreamHttpsRequest, get: vi.fn() }
    installBrainOnlyNetworkGuard({ targetGlobal: fakeGlobal, httpModules: { https: fakeHttp }, logFile })

    await fakeGlobal.fetch('https://api.apimart.ai/v1/chat/completions', { method: 'POST', body: '{}' })
    expect(upstreamFetch).toHaveBeenCalledTimes(1)

    await expect(
      fakeGlobal.fetch('https://api.apimart.ai/v1/videos/generations?api_key=sk-secret-leak-9999999999', {
        method: 'POST',
        body: '{"prompt":"candle"}',
      }),
    ).rejects.toThrow(/blocked by brain-only network guard/)
    expect(upstreamFetch).toHaveBeenCalledTimes(1)

    expect(() => fakeHttp.request('https://api.apimart.ai/v1/images/generations', { method: 'POST' })).toThrow(/blocked by brain-only network guard/)
    expect(upstreamHttpsRequest).not.toHaveBeenCalled()

    const rawLog = fs.readFileSync(logFile, 'utf8')
    expect(rawLog).not.toContain('sk-secret-leak-9999999999')
    const blockedRows = rawLog.trim().split('\n').map((line) => JSON.parse(line)).filter((row) => row.kind === 'blocked')
    expect(blockedRows).toHaveLength(2)
    expect(blockedRows.map((row) => row.url)).toEqual([
      'https://api.apimart.ai/v1/videos/generations',
      'https://api.apimart.ai/v1/images/generations',
    ])
  })
})

describe('转录抽取、LevelDB 偏好解析与报告零密钥/零本机路径脱敏', () => {
  it('读 Agent 第一次 draft_shots 写下的生成提示词与 token 用量', () => {
    const sessions = [{
      entries: [
        {
          type: 'message',
          message: {
            role: 'assistant',
            provider: 'apimart',
            model: 'deepseek-v4-pro',
            stopReason: 'toolUse',
            usage: { input: 300, output: 45, cacheRead: 100, cacheWrite: 0 },
            content: [{
              type: 'toolCall',
              id: 'call-1',
              name: 'draft_shots',
              arguments: { shots: [{ title: 'First Shot', prompt: 'First drafted English candle prompt.' }] },
            }],
          },
        },
        {
          type: 'message',
          message: {
            role: 'toolResult',
            toolCallId: 'call-1',
            toolName: 'draft_shots',
            isError: false,
            content: [{ type: 'text', text: '{"operationId":"op-1"}' }],
          },
        },
        {
          type: 'message',
          message: {
            role: 'assistant',
            provider: 'apimart',
            model: 'deepseek-v4-pro',
            stopReason: 'endTurn',
            usage: { input: 360, output: 20, cacheRead: 300, cacheWrite: 0 },
            content: [{ type: 'text', text: 'Draft ready.' }],
          },
        },
      ],
    }]
    const facts = extractPromptLanguageTurnFacts(sessions, [])
    expect(facts.settled).toBe(true)
    expect(facts.hasSuccessfulDraft).toBe(true)
    expect(facts.firstDraftPrompt).toBe('First drafted English candle prompt.')
    expect(facts.tokenUsage).toEqual({ replies: 2, input: 660, output: 65, cacheRead: 400, cacheWrite: 0, total: 1125 })
  })

  it('只读解析 LevelDB 字节块里最后一次写入的 nomi.assistantModel（UTF-8 与 UTF-16LE）', () => {
    const utf8Buf = Buffer.concat([
      Buffer.from('_file://\x00\x01nomi.assistantModel\x00\x01{"vendorKey":"old","modelKey":"m1"}'),
      Buffer.from('_file://\x00\x01nomi.assistantModel\x00\x01{"vendorKey":"foxcode","modelKey":"gpt-5.2"}'),
    ])
    expect(extractAssistantPrefFromLevelDbBuffer(utf8Buf)).toEqual({ vendorKey: 'foxcode', modelKey: 'gpt-5.2' })

    const utf16Buf = Buffer.from('nomi.assistantModel\x00{"vendorKey":"apimart","modelKey":"deepseek-v4-pro"}', 'utf16le')
    expect(extractAssistantPrefFromLevelDbBuffer(utf16Buf)).toEqual({ vendorKey: 'apimart', modelKey: 'deepseek-v4-pro' })
  })

  it('报告脱敏抹掉密钥与本机绝对路径，assertCleanEvidenceText 对任何残留当场抛错', () => {
    const secret = 'custom-secret-token-abcdef123456'
    const dirty = {
      failure: 'Error at /Users/alice/Desktop/Nomi/tests/ux/x.mjs and C:\\Users\\alice\\AppData\\Local\\Temp with Bearer sk-live-1234567890abcdef and custom-secret-token-abcdef123456',
      temp: '/private/var/folders/ab/cd/T/nomi-pi-123',
    }
    const cleaned = sanitizeEvidenceValue(dirty, { secrets: [secret] })
    const serialized = JSON.stringify(cleaned, null, 2)
    expect(() => assertCleanEvidenceText(serialized, { secrets: [secret] })).not.toThrow()
    expect(serialized).not.toContain('alice')
    expect(serialized).not.toContain('sk-live-')
    expect(serialized).not.toContain(secret)

    expect(() => assertCleanEvidenceText('{"leak":"sk-live-1234567890abcdef"}')).toThrow(/密钥/)
    expect(() => assertCleanEvidenceText('{"path":"/Users/alice/Desktop/Nomi"}')).toThrow(/绝对路径/)
  })
})
