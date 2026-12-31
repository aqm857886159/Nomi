// 报障现场 + 类边界。
//
// 报障现场（2026-09-11 用户真机截图）：Agent 面板顶部出现一行红色英文原文
// 「The agent is opening a conversation. Try again after it opens.」——那是 laneIpc 里的一句
// 内部不变量断言，经 `result.message` → `new Error(...)` → `friendlyError` 三次转手后成了产品文案。
//
// 类边界：这一族不是「这一句忘了翻译」，是「主进程的任意字符串能不能成为界面文字」。
// 所以断言写成**任意**未分类英文散句都进不了界面，而不是只断言那一句。
import { describe, expect, it, vi } from 'vitest'
import { LaneCommandFailure, laneFailureText, providerFailureText, providerFailureIsUnclassified, takeUnclassifiedProviderFailures, LANE_ERROR_TEXT_KEY, assistantFaultProblem } from './laneCommandFailure'
import { classifyGenerationError } from '../../observability/classifyError'
import { leaksInternals } from '../resident/residentToolText'
import { laneErrorCodeOf } from '../../../../electron/shared/agentLane/laneErrorCodes'
import { LANE_ERROR_CODES } from '../../../../electron/shared/observability/errorTaxonomy'
import { zhAgentLaneError, enAgentLaneError } from '../../../i18n/locales/agentLaneError'
import i18n from '../../../i18n'
import { laneAssistantFaultOf } from '../../../../electron/shared/agentLane/laneAssistantFault'
import { describeAgentError } from '../../../../electron/ai/agentError'
import { modelCallFailure } from '../../../../electron/ai/runtimeVendorError'

const key = (k: string) => k

describe('lane failure → 界面文案', () => {
  it('keeps a broken conversation distinct from permission and retry errors', () => {
    const code = laneErrorCodeOf(new Error('agent_lane_conversation_damaged'))
    expect(code).toBe('agent_lane_conversation_damaged')
    expect(laneFailureText(new LaneCommandFailure(code, 'secret/project/path'), key))
      .toBe(LANE_ERROR_TEXT_KEY.agent_lane_conversation_damaged)
    expect(zhAgentLaneError.agent_lane_conversation_damaged).toContain('已保留原文件')
    expect(enAgentLaneError.agent_lane_conversation_damaged).toContain('original file is unchanged')
  })

  it('explains private storage failures without exposing the path', () => {
    const code = laneErrorCodeOf(Object.assign(new Error('agent_lane_conversation_private_access'), { code: 'permission_denied' }))
    expect(code).toBe('agent_lane_conversation_private_access')
    const shown = laneFailureText(new LaneCommandFailure(code, 'secret/project/path'), key)
    expect(shown).toBe(LANE_ERROR_TEXT_KEY.agent_lane_conversation_private_access)
    expect(zhAgentLaneError.agent_lane_conversation_private_access).toContain('权限')
    expect(enAgentLaneError.agent_lane_conversation_private_access).toContain('permissions')
  })

  it('报障现场：正在打开对话时的拒绝，出的是码的文案，不是主进程那句英文', () => {
    const shown = laneFailureText(
      new LaneCommandFailure('agent_lane_opening', 'The agent is opening a conversation. Try again after it opens.'),
      key,
    )
    expect(shown).toBe(LANE_ERROR_TEXT_KEY.agent_lane_opening)
    expect(shown).not.toContain('The agent is opening')
  })

  it('类边界：兜底码下任何未分类的英文散句都只进 console，不进界面', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const diagnostic of [
      'No agent conversation is open in this window.',
      'Refusing a symbolic trace directory',
      'Native PDF was not preserved by the provider payload adapter',
      'Unexpected Anthropic SDK endpoint',
      'A prompt command must stay under 131072 bytes',
    ]) {
      const shown = laneFailureText(new LaneCommandFailure('agent_lane_execute_failed', diagnostic), key)
      expect(shown).toBe('agentResident.sendFailed')
      expect(shown).not.toContain(diagnostic)
    }
    expect(spy).toHaveBeenCalledTimes(5)
    spy.mockRestore()
  })

  it('每个码都有话可说，两种语言都不缺', () => {
    for (const code of LANE_ERROR_CODES) {
      expect(zhAgentLaneError[code], code).toBeTruthy()
      expect(enAgentLaneError[code], code).toBeTruthy()
    }
    expect(Object.keys(zhAgentLaneError).sort()).toEqual([...LANE_ERROR_CODES].sort())
  })

  it('供应商中文原话保留在 diagnostic，主区按码取文案', () => {
    const raw = '官方算力限制，请等待一段时间后再进行使用'
    const failure = new LaneCommandFailure('agent_lane_execute_failed', raw)
    expect(laneFailureText(failure, key)).toBe('agentResident.sendFailed')
    expect(failure.diagnostic).toBe(raw)
  })

  it('裸 Error 里如果就是一个已登记的码，同样按码取文案', () => {
    expect(laneFailureText(new Error('agent_lane_workspace_stale'), key))
      .toBe(LANE_ERROR_TEXT_KEY.agent_lane_workspace_stale)
  })

  // 这一层是用户看到字之前的最后一道，而它是在 catch 里被调用的：它自己抛，这次失败就连一句
  // 兜底话都没有——用户什么都看不到，比印出英文原文更糟。类型说这几格是 string，但那是我们这侧
  // 的声明：自定义 Error 子类过 IPC 会掉类型，preload 与渲染层版本不齐时就可能是 undefined。
  // 故断言「不管塞进来什么，都得吐出一句话」，而不是只断言好数据那条路。
  it.each([
    ['diagnostic 是 undefined', new LaneCommandFailure('agent_lane_execute_failed', undefined as unknown as string)],
    ['diagnostic 是对象', new LaneCommandFailure('agent_lane_execute_failed', { toString: null } as unknown as string)],
    ['laneCode 不在码表里', new LaneCommandFailure('not_a_registered_code' as never, 'boom')],
    ['message 是 undefined 的裸 Error', Object.assign(new Error(), { message: undefined as unknown as string })],
  ])('%s 也不许把这一层自己抛掉', (_label, thrown) => {
    let shown = ''
    expect(() => { shown = laneFailureText(thrown, key) }).not.toThrow()
    expect(shown).toBeTruthy()
    expect(shown).not.toContain('undefined')
  })
})

describe('服务商报文 → 面板红字（原始 JSON / 分类标记不进界面）', () => {
  it('reported case: 整段 JSON 报错 + 分类标记，出的是人话，不含 JSON 与标记', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const raw = '{"error":{"code":"model_not_found","message":"The model apimart/gpt-image-1 does not exist","type":"invalid_request_error"}} [nomi-classified: server error]'
    const shown = providerFailureText(raw, key)
    expect(shown).toBe('agentResident.providerUnknownError')
    expect(leaksInternals(shown)).toBe(false)
    // 日志不在纯文案函数里记（见 takeUnclassifiedProviderFailures）；这条原文必须被判成「认不出」，effect 才会记它。
    expect(providerFailureIsUnclassified(raw)).toBe(true)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  // 2026-10-27 翻转（原「现状：HTTP 404 的 model_not_found 原始 JSON 落进『服务商返回了一个没见过的错误』」）：
  // Agent 车道的上游 HTTP 失败由主进程 provider 装配点按这一次调用的传输事实铸成结构化载荷（与文本任务同一个映射），
  // 投影错误段带的是它。这里喂的就是那个生产者的真产物——渲染层一行没改，按上游自己的码归类。
  it('HTTP 404 model_not_found（10-18 付费走查实录）：主进程铸的载荷 → 「模型在上游不可用」，不再落进兜底句', () => {
    const recorded = '{"error":{"code":"model_not_found","message":"The model deepseek-v3.2 does not exist","type":"invalid_request_error"}}'
    const payload = describeAgentError(modelCallFailure({ vendorKey: 'apimart',
      attempt: { kind: 'http', status: 404, url: 'https://api.apimart.ai/v1/chat/completions', body: recorded } }))
    const report = classifyGenerationError(payload)
    expect(report.kind).toBe('model-unavailable-upstream')
    expect(providerFailureText(payload, key)).not.toBe('agentResident.providerUnknownError')
    expect(providerFailureIsUnclassified(payload)).toBe(false)
    const shown = providerFailureText(payload, key)
    expect(shown).toBe(report.reason)
    expect(shown).not.toContain('The model deepseek-v3.2 does not exist')
    expect(report.raw).toContain('The model deepseek-v3.2 does not exist')
    expect(leaksInternals(shown)).toBe(false)
  })

  // Agent 对话的断线和画布节点走同一处判断：收过字、或分不清出没出门，都不许说「连不上服务商」。
  it('主进程铸的断线载荷：没连上照旧说连不上，断在半路说没等到完整回复', () => {
    const shownFor = (attempt: Parameters<typeof modelCallFailure>[0]['attempt']) =>
      providerFailureText(describeAgentError(modelCallFailure({ vendorKey: 'provider', attempt })), key, { transient: true })
    const never = shownFor({ kind: 'thrown', reason: 'connect ECONNREFUSED', neverSent: true })
    expect(never).toBe(classifyGenerationError('fetch failed').reason)
    for (const shown of [
      shownFor({ kind: 'thrown', reason: 'socket hang up', neverSent: false }),
      shownFor({ kind: 'response', status: 200, bodyBroken: true }),
    ]) {
      expect(shown).not.toBe(never)
      expect(shown).toBe(classifyGenerationError(describeAgentError(modelCallFailure({ vendorKey: 'provider',
        attempt: { kind: 'response', status: 200, bodyBroken: true } }))).reason)
    }
  })

  it('没有载荷的旧转录（本卡之前落盘的 pi 展示串）：仍按原文分，fail-closed 不变', () => {
    const raw = '404: {"error":{"code":"model_not_found","message":"The model deepseek-v3.2 does not exist","type":"invalid_request_error"}}'
    expect(providerFailureText(raw, key)).toBe('agentResident.providerUnknownError')
    expect(providerFailureIsUnclassified(raw)).toBe(true)
  })

  it('class: 带汉字的原始 JSON 也不算人话', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const raw of ['{"code":1,"msg":"系统异常，请稍后"}', '[{"错误":"x","code":7}]', `op-4f2a9c1e-7b3d-4e8a-9c21-0d5e6f7a8b9c 失败了`]) {
      expect(providerFailureText(raw, key), raw).toBe('agentResident.providerUnknownError')
      expect(laneFailureText(new LaneCommandFailure('agent_lane_execute_failed', raw), key), raw).toBe('agentResident.sendFailed')
    }
    spy.mockRestore()
  })

  it('认得出的分类仍给人话，且分类标记被剥掉', () => {
    const shown = providerFailureText('账户余额不足，请充值 [nomi-classified: insufficient_quota]', (k) => k)
    expect(shown).not.toContain('nomi-classified')
    expect(shown).not.toContain('agentResident.providerUnknownError')
  })

  it('两种语言都有「没见过的错误」那句', async () => {
    const { zhAgentResident, enAgentResident } = await import('../../../i18n/locales/agentResident') as Record<string, Record<string, string>>
    expect(zhAgentResident?.providerUnknownError ?? '').toBeTruthy()
    expect(enAgentResident?.providerUnknownError ?? '').toBeTruthy()
  })
})

describe('服务商报文：断线 / 超时归网络类，不再说「认不出」', () => {
  it.each(['Connection error.', 'Request timed out.', 'other side closed', 'terminated'])('%s → 网络类（嗅探兜底词）', (raw) => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(providerFailureText(raw, key)).not.toBe('agentResident.providerUnknownError')
    expect(providerFailureIsUnclassified(raw)).toBe(false)
    spy.mockRestore()
  })

  it('pi 判了瞬时、关键词表又不认的原话 → 照样归网络类（主判据在 pi）', () => {
    const raw = 'upstream hiccup 7731'
    expect(providerFailureText(raw, key)).toBe('agentResident.providerUnknownError')
    expect(providerFailureText(raw, key, { transient: true })).not.toBe('agentResident.providerUnknownError')
  })

  it('投影重算 10 次，纯文案函数一次日志都不记（日志只在 effect 里按条目记）', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let i = 0; i < 10; i++) providerFailureText('totally unknown gibberish xyz', key)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('同一份投影重算 10 次，同一条错误只产出 1 条要记的日志；已化解的不记', () => {
    const seen = new Set<string>()
    const items = [
      { kind: 'error', identity: 'e1:0', raw: 'totally unknown gibberish xyz' },
      { kind: 'error', identity: 'e2:0', raw: 'also gibberish qqq', recovered: true as const },
      { kind: 'error', identity: 'e3:0', raw: 'Connection error.' },
    ]
    const logged: string[] = []
    for (let i = 0; i < 10; i++) logged.push(...takeUnclassifiedProviderFailures(items, seen))
    expect(logged).toEqual(['totally unknown gibberish xyz'])
  })

  it.each(['en', 'zh-CN'])('%s 主区按语言显示分类原因，原话保留在详情', async (language) => {
    const previous = i18n.language
    const said = 'Too many requests, slow down.'
    const vendorSaid = `NOMI_VENDOR_ERR_B64::${Buffer.from(JSON.stringify({ vendorKey: 'provider', method: 'POST', url: '', httpStatus: 429, upstreamMsg: said, category: 'quota', retryable: true }), 'utf8').toString('base64')}:: （HTTP 429）${said}`
    try {
      await i18n.changeLanguage(language)
      const report = classifyGenerationError(vendorSaid)
      expect(providerFailureText(vendorSaid, key)).toBe(report.reason)
      expect(report.reason).not.toContain(said)
      expect(report.raw).toContain(said)
    } finally {
      await i18n.changeLanguage(previous)
    }
  })

  it('共享嗅探表的「terminated」只认整串：账号被终止 / 策略终止 / 用户终止不会被说成连不上服务商', () => {
    for (const raw of ['Content generation terminated due to policy violation', 'Your account has been terminated', 'Process terminated by user']) {
      expect(classifyGenerationError(raw).kind, raw).not.toBe('network')
    }
    expect(classifyGenerationError('terminated').kind).toBe('network')
  })
})

// NF-0928-0003 / NF-1001-0003 / NF-1001-0004：报障原文（应用内反馈）逐字喂进来，界面上只许出现按事实取的那一句。
describe('看门狗 / pi 自己判的失败 → 人话', () => {
  const cases = [
    ['Nomi model idle timeout after 120000ms', 'agentResident.faultIdle'],
    ['Nomi model first-token timeout after 300000ms', 'agentResident.faultFirstToken'],
    ['Nomi model first-response timeout after 90000ms', 'agentResident.faultFirstToken'],
    ['Stream ended without finish_reason', 'agentResident.faultStreamCut'],
    ['Assistant request exceeded the context window', 'agentResident.faultContextOverflow'],
    ["Nomi stopped this reply: the model's output reached its length cap while it was writing a tool call, so the incomplete tool call was not run.", 'agentResident.faultOutputTruncatedToolCall'],
  ] as const
  it.each(cases)('%s → %s，原文不进界面，也不算「认不出」', (raw, expected) => {
    const fault = laneAssistantFaultOf(raw)
    // pi 把前四句判成瞬时；有 fault 时不再落到「连不上服务商」那一档。
    const shown = providerFailureText(raw, key, { transient: true, fault })
    expect(shown).toBe(expected)
    expect(shown).not.toContain(raw)
    expect(providerFailureIsUnclassified(raw, { fault })).toBe(false)
  })
})

describe('超时的问题身份', () => {
  it('直接用相位原来的码；别的事实不给身份', () => {
    expect(assistantFaultProblem({ kind: 'model-timeout', phase: 'first-token', seconds: 300 }))
      .toEqual({ class: 'network', code: 'trace.model-timeout:first-token' })
    expect(assistantFaultProblem({ kind: 'model-timeout', phase: 'idle', seconds: 120 })?.code).toBe('trace.model-timeout:idle')
    expect(assistantFaultProblem({ kind: 'context-overflow' })).toBeUndefined()
    expect(assistantFaultProblem(undefined)).toBeUndefined()
  })
})
