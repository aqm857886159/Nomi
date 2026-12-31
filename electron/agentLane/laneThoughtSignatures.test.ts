// 供应商换了线路，前一句签的名它不认了：助手得接着把活做完，后面几句也不再先撞一次。
// 假供应商照真回包演（2026-12-31 真跑记下的）：HTTP 200，400 写在流的正文里；现在这条线自己签的认，别条线签的退（前几轮的也查），
// 谷歌的替代值两条线都认。它比真的严一点：文字上的签名也查。
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { classifyGenerationError } from '../../src/workbench/observability/classifyError'
import i18n from '../../src/i18n'
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import type { OpenLaneOptions } from './laneRuntimePort'
import { openLaneSession } from './laneSession.mts'
import { openLaneWorkspace } from './laneWorkspace.mts'

const STAND_IN = 'skip_thought_signature_validator'
const REFUSAL = { error: { code: 400, message: 'Invalid thought signature.', status: 'INVALID_ARGUMENT',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'VALIDATION_ERROR', domain: 'ge-cloud-hub' }] } }
const model = { kind: 'google-generative-ai' as const, providerId: 'fixture', modelId: 'test-model',
  baseURL: 'https://fixture.invalid/v1beta', authType: 'api-key' as const, apiKey: 'fixture-key' }
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

type Part = { text?: string; functionCall?: object; inlineData?: { data: string }; thoughtSignature?: string }
type Call = { signatures: string[]; parts: Part[]; refused: boolean }

/** `replies` 是它真答的那几句，退回的不占一句。签名里带线路名，每句一个新的。 */
function supplier(name: string, replies: readonly Part[][]) {
  const calls: Call[] = []
  const state = { line: 'a', takesStandIn: true }
  let answered = 0
  const signature = (line: string, index: number) => Buffer.from(`${name}-${line}-${String(index).padStart(3, '0')}`.padEnd(24, '-')).toString('base64')
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    const { contents } = JSON.parse(String(init?.body)) as { contents: { parts: Part[] }[] }
    const parts = contents.flatMap(content => content.parts)
    const signatures = parts.flatMap(part => part.thoughtSignature ?? [])
    const mine = (one: string) => one === STAND_IN ? state.takesStandIn : Buffer.from(one, 'base64').toString().startsWith(`${name}-${state.line}-`)
    const refused = !signatures.every(mine)
    calls.push({ signatures, parts, refused })
    const reply = refused ? REFUSAL : { candidates: [{ finishReason: 'STOP', content: { role: 'model',
      parts: replies[answered]!.map((part, index) => index ? part : { ...part, thoughtSignature: signature(state.line, answered) }) } }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 } }
    if (!refused) answered += 1
    return new Response(`data: ${JSON.stringify(reply)}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  }
  return { calls, fetch, state, signature }
}

async function open(projectDir: string, fetch: typeof globalThis.fetch, more: Partial<OpenLaneOptions> = {}) {
  const workspace = await openLaneWorkspace({ projectDir, model, systemPrompt: '剪辑', tools: [], fetch, ...more })
  onTestFinished(() => workspace.close())
  const said = () => workspace.projection().active.parts.flatMap(part => part.kind === 'assistant-text' ? [part.text] : [])
  const errors = () => workspace.projection().active.parts.flatMap(part => part.kind === 'error' ? [part.text] : [])
  return { said, errors, close: () => workspace.close(), say: (text: string) => workspace.execute({ kind: 'prompt', text }) }
}

function project() {
  const projectDir = makeTempDir('lane-signature-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  return projectDir
}

it('一轮里线路换了两次，第 2、4 发各被退一次：每次都换成替代值接着做；下一句不再先撞，新签的照原样送；用量只记真答的那几句', async () => {
  const projectDir = project()
  const spec = LANE_MODEL_TOOL_CATALOG.find(tool => tool.name === 'look_at_canvas')!
  const look = { functionCall: { name: spec.name, args: {} } }
  const service = supplier('tools', [[look, look], [look], [{ text: '都看过了。' }], [{ text: '好。' }]])
  const lines = ['b', 'b', 'a']
  const execute = vi.fn(async () => { service.state.line = lines.shift()!; return { ok: true as const, text: '空画布' } })
  const lane = await open(projectDir, service.fetch, { tools: [{ ...spec, execute }] })
  await lane.say('看看画布')
  expect(execute).toHaveBeenCalledTimes(3)
  expect(lane.said()).toEqual(['都看过了。'])
  await lane.say('接着来')
  expect(lane.said()).toEqual(['都看过了。', '好。'])
  expect(lane.errors()).toEqual([])
  const [first, second, third] = [service.signature('a', 0), service.signature('b', 1), service.signature('a', 2)]
  expect(service.calls.map(call => [call.refused, call.signatures])).toEqual([
    [false, []],
    [true, [first]], [false, [STAND_IN]],
    [true, [STAND_IN, second]], [false, [STAND_IN, STAND_IN]],
    [false, [STAND_IN, STAND_IN, third]],
  ])
  await lane.close()
  const saved = await openLaneSession({ projectDir })
  onTestFinished(() => saved.release())
  const answers = saved.session.branchEntries().flatMap(entry => entry.type === 'message' && entry.message.role === 'assistant' ? [entry.message] : [])
  expect(answers.map(answer => [answer.stopReason, answer.usage.totalTokens])).toEqual([['toolUse', 110], ['toolUse', 110], ['stop', 110], ['stop', 110]])
})

it('升级前就断在工具后面的老对话：重开再说一句就通，再下一句只发一次', async () => {
  const projectDir = project()
  const service = supplier('stuck', [[{ text: '接上了。' }], [{ text: '好。' }]])
  const opened = await openLaneSession({ projectDir })
  const past = { role: 'assistant' as const, provider: model.providerId, model: model.modelId, api: model.kind, timestamp: Date.now(), usage }
  await opened.session.appendMessage({ role: 'user', content: '看看画布', timestamp: Date.now() })
  await opened.session.appendMessage({ ...past, stopReason: 'toolUse', content: [
    { type: 'toolCall', id: 'old-1', name: 'look_at_canvas', arguments: {}, thoughtSignature: service.signature('old', 0) }] })
  await opened.session.appendMessage({ role: 'toolResult', toolCallId: 'old-1', toolName: 'look_at_canvas', isError: false,
    content: [{ type: 'text', text: '空画布' }], timestamp: Date.now() })
  await opened.session.appendMessage({ ...past, stopReason: 'error', content: [], errorMessage: `got status: INVALID_ARGUMENT. ${JSON.stringify(REFUSAL)}` })
  await opened.release()
  const lane = await open(projectDir, service.fetch)
  await lane.say('接着说')
  await lane.say('好了吗')
  expect(lane.said()).toEqual(['接上了。', '好。'])
  expect(service.calls.map(call => [call.refused, call.signatures])).toEqual([
    [true, [service.signature('old', 0)]], [false, [STAND_IN]], [false, [STAND_IN, service.signature('a', 0)]],
  ])
})

it('带图的那句：再发时图还是那张；连替代值也退就停在两次，用人话说接不上、先给「换个模型」，不露英文原话', async () => {
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const service = supplier('image', [[{ text: '看到了。' }], [{ text: '是红的。' }]])
  const lane = await open(project(), service.fetch, { input: {
    capture: () => ({ approvalPolicy: { mode: 'request' } }), activate: () => undefined, rewritePayload: payload => payload,
    providerContent: async message => [{ type: 'text', text: message.content }, { type: 'image', data, mimeType: 'image/png' }],
  } })
  await lane.say('看这张图')
  service.state.line = 'b'
  await lane.say('什么颜色')
  expect(lane.said()).toEqual(['看到了。', '是红的。'])
  const [, refused, again] = service.calls.map(call => call.parts.flatMap(part => part.inlineData?.data ?? []))
  expect(refused!.length).toBeGreaterThan(0)
  expect(again).toEqual(refused)

  Object.assign(service.state, { line: 'c', takesStandIn: false })
  await lane.say('再看一眼')
  expect(service.calls.map(call => call.refused)).toEqual([false, true, false, true, true])
  const [error, ...others] = lane.errors()
  expect(others).toEqual([])
  const text = (key: string) => i18n.t(`generationCommon.observability.error.${key}`)
  for (const locale of ['zh-CN', 'en']) {
    await i18n.changeLanguage(locale)
    const shown = classifyGenerationError(error!)
    expect(shown).toMatchObject({ kind: 'request-rejected', reason: text('cannotContinue.reason'), hint: text('cannotContinue.hint'), primary: 'switch-model' })
    expect(shown.reason).not.toBe(text('requestRejected.reason'))
    expect(shown.bodyQuote).toBeUndefined()
  }
  await i18n.changeLanguage('zh-CN')
})
