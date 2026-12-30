import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import 'tsx' // 直接执行 node --test 时也能加载种子目录的 TypeScript 依赖。
import { missingIntakeProofs } from './lib/modelIntake.mjs'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  GENERATED_BUILTINS_FILE_REL,
  GENERATED_FILE_REL,
  buildUpstreamContextWindows,
  buildUpstreamTextFacts,
  generateModelFactsOutputs,
  renderActiveBuiltinCatalogModule,
  main,
  resolveContextWindowFact,
  resolveTextModelFact,
} from './gen-model-facts.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('P2 现案反例：生成文件被篡改或缺失时 --check 必须报红', async (t) => {
  const tmp = makeTempDir('gen-model-facts-drift-')
  t.after(() => cleanupTestTemp(tmp))
  const expected = await generateModelFactsOutputs(repoRoot)

  // 复制必需只读输入源（指向仓库里的真实 node_modules/@earendil-works/pi-ai 与 electron/catalog）
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(tmp, 'node_modules'), linkType)
  fs.mkdirSync(path.join(tmp, 'electron'), { recursive: true })
  fs.symlinkSync(path.join(repoRoot, 'electron/catalog'), path.join(tmp, 'electron/catalog'), linkType)
  fs.mkdirSync(path.join(tmp, 'electron/shared'), { recursive: true })

  // 1) 缺失生成文件 → 必红
  assert.equal(await main(['--check'], tmp), 1)

  // 2) 写入精确生成结果 → 必绿
  for (const [rel, content] of Object.entries(expected)) {
    fs.writeFileSync(path.join(tmp, rel), content, 'utf8')
  }
  assert.equal(await main(['--check'], tmp), 0)

  // 3) 手改 modelFacts.generated.ts（模拟未重生成 / 漂移）→ 必红
  fs.writeFileSync(path.join(tmp, GENERATED_FILE_REL), `${expected[GENERATED_FILE_REL]}\n// hand-edited\n`, 'utf8')
  assert.equal(await main(['--check'], tmp), 1)

  // 4) 还原 modelFacts、篡改 activeBuiltinCatalog.generated.ts → 必红
  fs.writeFileSync(path.join(tmp, GENERATED_FILE_REL), expected[GENERATED_FILE_REL], 'utf8')
  fs.writeFileSync(
    path.join(tmp, GENERATED_BUILTINS_FILE_REL),
    expected[GENERATED_BUILTINS_FILE_REL].replace('gpt-6-astra', 'gpt-6-stale'),
    'utf8',
  )
  assert.equal(await main(['--check'], tmp), 1)
})

test('P2 历史旧案反例（#1787 / DeepSeek V4 Pro 缺 off）：declareReasoning=true 但无显式 offToken 必须拒绝', () => {
  const missingOff = resolveTextModelFact(
    'deepseek-v4-pro',
    { file: 'deepseek.json', api: 'openai-completions', declareReasoning: true },
    { id: 'deepseek-v4-pro', api: 'openai-completions', reasoning: true, thinkingLevelMap: { minimal: null, high: 'high', max: 'max' }, input: ['text'] },
  )
  assert.equal(missingOff.fact, null)
  assert.ok(missingOff.errors.some((e) => e.includes('explicit offToken')))

  const noMap = resolveTextModelFact(
    'minimax-m3',
    { file: 'minimax.json', api: 'anthropic-messages', id: 'MiniMax-M3', declareReasoning: true },
    { id: 'MiniMax-M3', api: 'anthropic-messages', reasoning: true, input: ['text', 'image'] },
  )
  assert.equal(noMap.fact, null)
  assert.ok(noMap.errors.some((e) => e.includes('thinkingLevelMap')))
})

test('P2 反例：relayOverrides 缺实测证据、缺日期、含非法档位或 offToken 冲突全部拦截', () => {
  const piRow = {
    id: 'deepseek-v4-pro',
    api: 'openai-completions',
    reasoning: true,
    thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', max: 'max' },
    input: ['text'],
  }

  const noEvidence = resolveTextModelFact(
    'deepseek-v4-pro',
    { file: 'deepseek.json', api: 'openai-completions', declareReasoning: true, relayOverrides: { checkedAt: '2026-12-13', offToken: 'none' } },
    piRow,
  )
  assert.ok(noEvidence.errors.some((e) => e.includes('evidence')))

  const badDate = resolveTextModelFact(
    'deepseek-v4-pro',
    { file: 'deepseek.json', api: 'openai-completions', declareReasoning: true, relayOverrides: { evidence: 'paid probe 2026-12-13', checkedAt: '12-13', offToken: 'none' } },
    piRow,
  )
  assert.ok(badDate.errors.some((e) => e.includes('checkedAt')))

  const conflictOff = resolveTextModelFact(
    'deepseek-v4-pro',
    {
      file: 'deepseek.json',
      api: 'openai-completions',
      declareReasoning: true,
      relayOverrides: {
        evidence: 'paid probe verified off=none',
        checkedAt: '2026-12-13',
        offToken: 'none',
        thinkingLevelMap: { off: null },
      },
    },
    piRow,
  )
  assert.ok(conflictOff.errors.some((e) => e.includes('conflicts')))
})

test('P2 合法正例：附带实测证据的 relayOverrides 可合法覆盖中转差异并推导 reasoningLevels/capabilityFlags', () => {
  const { facts, errors } = buildUpstreamTextFacts({
    ownerMap: {
      schemaVersion: 1,
      models: {
        'deepseek-v4-pro': {
          file: 'deepseek.json',
          api: 'openai-completions',
          declareReasoning: true,
          relayOverrides: {
            evidence: '2026-12-13 paid loopback verified off=none disables thinking tokens',
            checkedAt: '2026-12-13',
            offToken: 'none',
            inputModalities: ['text', 'pdf'],
          },
        },
      },
    },
    readPiRow: () => ({
      id: 'deepseek-v4-pro',
      api: 'openai-completions',
      reasoning: true,
      thinkingLevelMap: { minimal: null, low: null, medium: null, high: 'high', max: 'max' },
      input: ['text'],
      contextWindow: 1_000_000,
      maxTokens: 384_000,
    }),
  })
  assert.deepEqual(errors, [])
  const row = facts['deepseek-v4-pro']
  assert.equal(row.offToken, 'none')
  assert.equal(row.canTurnOffThinking, true)
  assert.deepEqual(row.reasoningLevels, ['off', 'high', 'max'])
  assert.deepEqual(row.inputModalities, ['text', 'pdf'])
  assert.deepEqual(row.capabilityFlags, ['reasoning', 'turn_off_thinking', 'input_text', 'input_pdf'])
  assert.equal(row.relayOverrides.checkedAt, '2026-12-13')
})

test('Responses 由出品方与接口共同决定，缺省不丢声明，重复或冲突声明都拒绝', () => {
  const { models } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'electron/catalog/piOwnerMap.json'), 'utf8'))
  const owner = models['gpt-6-luna']
  const piRow = { reasoning: true, thinkingLevelMap: { off: 'none', high: 'high' } }
  const resolve = (entry) => resolveTextModelFact('future-model', entry, piRow)
  const derived = resolve(owner)
  assert.deepEqual(derived.errors, [])
  assert.equal(derived.fact.textProtocol, 'openai-responses')
  assert.equal(derived.fact.declareReasoning, true)
  assert.equal(derived.fact.offToken, 'none')
  const protocolOnly = resolve({ ...owner, declareReasoning: false })
  assert.deepEqual(protocolOnly.errors, [])
  assert.equal(protocolOnly.fact.textProtocol, 'openai-responses')
  assert.equal(protocolOnly.fact.declareReasoning, false)
  assert.equal(resolve(models['grok-4.7']).fact.textProtocol, null)
  assert.equal(resolve({ ...owner, api: 'openai-completions' }).fact.textProtocol, null)
  for (const textProtocol of [null, 'openai-compatible', 'openai-responses']) {
    const rejected = resolve({ ...owner, textProtocol })
    assert.equal(rejected.fact, null)
    assert.match(rejected.errors.join(' '), /textProtocol/)
  }
  const geminiOwner = models['gemini-4-neon']
  const geminiPiRow = {
    reasoning: true,
    thinkingLevelMap: { off: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' },
    input: ['text', 'image'],
  }
  const geminiNative = resolveTextModelFact('gemini-4-neon', geminiOwner, geminiPiRow)
  assert.deepEqual(geminiNative.errors, [])
  assert.equal(geminiNative.fact.textProtocol, 'google-generative-ai')
  assert.equal(geminiNative.fact.declareReasoning, geminiOwner.declareReasoning)
  const geminiCompletions = resolveTextModelFact('gemini-4-neon', { ...geminiOwner, api: 'openai-completions' }, geminiPiRow)
  assert.deepEqual(geminiCompletions.errors, [])
  assert.equal(geminiCompletions.fact.textProtocol, null)
  for (const declareReasoning of [false, true]) {
    const toggled = resolveTextModelFact('gemini-4-neon', { ...geminiOwner, declareReasoning }, geminiPiRow)
    assert.deepEqual(toggled.errors, [])
    assert.equal(toggled.fact.textProtocol, 'google-generative-ai')
    assert.equal(toggled.fact.declareReasoning, declareReasoning)
  }
})

test('contextWindows 校验：pi-ai 引用、显式声明、诚实 null 与大小写冲突拦截', () => {
  const piRow = { id: 'gemini-4-argon', api: 'google-generative-ai', contextWindow: 1_048_576 }
  const piBacked = resolveContextWindowFact(
    'gemini-4-argon',
    {
      file: 'google.json',
      api: 'google-generative-ai',
      measures: 'max-input-tokens',
      source: 'https://ai.google.dev/gemini-api/docs/models',
      checkedAt: '2026-12-26',
    },
    piRow,
  )
  assert.deepEqual(piBacked.errors, [])
  assert.equal(piBacked.fact.contextWindow, 1_048_576)
  assert.equal(piBacked.fact.piProvider, 'google')

  const dualSource = resolveContextWindowFact(
    'gemini-4-argon',
    {
      file: 'google.json',
      api: 'google-generative-ai',
      contextWindow: 1_048_576,
      measures: 'max-input-tokens',
      source: 'https://ai.google.dev/gemini-api/docs/models',
      checkedAt: '2026-12-26',
    },
    piRow,
  )
  assert.ok(dualSource.errors.some((e) => e.includes('cannot combine')))

  const nullWithoutNote = resolveContextWindowFact('agnes-2.0-flash', {
    contextWindow: null,
    source: 'https://github.com/AgnesAI-Labs/AgnesAI-Models',
    checkedAt: '2026-09-06',
  })
  assert.ok(nullWithoutNote.errors.some((e) => e.includes('requires note')))

  const collision = buildUpstreamContextWindows({
    ownerMap: {
      schemaVersion: 1,
      models: {
        'minimax-m3': { file: 'minimax.json', api: 'anthropic-messages', id: 'MiniMax-M3', declareReasoning: false },
      },
      contextWindows: {
        'MiniMax-M3': {
          contextWindow: 1_000_000,
          measures: 'context-window',
          source: 'https://platform.minimax.io/docs/guides/text-generation',
          checkedAt: '2026-09-06',
        },
      },
    },
    readPiRow: () => undefined,
    textFacts: { 'minimax-m3': { piModelId: 'MiniMax-M3' } },
  })
  assert.ok(collision.errors.some((e) => e.includes('conflicts with')))
})

test('默认助手实测证据校验：thinkingProbe 与 rulerBaseline 合法放行、畸形拦截', () => {
  const piRow = {
    id: 'gemini-4-neon',
    api: 'google-generative-ai',
    reasoning: true,
    thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: null },
    input: ['text', 'image'],
    contextWindow: 1_048_576,
    maxTokens: 65536,
  }
  const valid = resolveTextModelFact(
    'gemini-4-neon',
    {
      file: 'google.json',
      api: 'google-generative-ai',
      declareReasoning: true,
      thinkingProbe: {
        checkedAt: '2026-12-26',
        evidence: 'docs/evidence/2026-12-26-chat-thinking-levels/eval-single.json',
        levels: ['low', 'high'],
      },
      rulerBaseline: {
        checkedAt: '2026-12-26',
        evidence: 'docs/evidence/2026-12-26-ruler/baseline.json',
        metrics: { firstReplyMs: 1800, totalMs: 42000, turns: 7, costUsd: 0.42, cacheHitRate: 0.82 },
      },
    },
    piRow,
  )
  assert.deepEqual(valid.errors, [])
  assert.ok(valid.fact)

  const invalid = resolveTextModelFact(
    'gemini-4-neon',
    {
      file: 'google.json',
      api: 'google-generative-ai',
      declareReasoning: true,
      thinkingProbe: { checkedAt: '2026-12-26', evidence: 'ok', levels: ['low'] },
      rulerBaseline: { checkedAt: 'bad-date', evidence: 'docs/evidence/ruler.json', metrics: { firstReplyMs: 100 } },
    },
    piRow,
  )
  assert.equal(invalid.fact, null)
  assert.ok(invalid.errors.some((e) => e.includes('thinkingProbe')))
  assert.ok(invalid.errors.some((e) => e.includes('rulerBaseline')))
})

test('真仓校验：当前仓库生成文件与上游 pi-ai@1.10.0、piOwnerMap.json、curated 种子完全一致', async () => {
  assert.equal(await main(['--check'], repoRoot), 0)
})

const baseText = renderActiveBuiltinCatalogModule({
  one: { image: ['old', 'family/old'], audio: ['voice'] },
})
const added = { vendorKey: 'one', kind: 'image', modelKey: 'new', meta: { archetypeId: 'shared' } }
const proof = { vendor: 'one', archetypeId: 'shared' }
const gaps = (models, tables = []) => missingIntakeProofs({ baseText, models, tables })

test('Step 0 只查新增非文本型号，已有型号、删除和纯文本不追账', () => {
  const old = ['old', 'family/old'].map((modelKey) => ({ ...added, modelKey, meta: null }))
  assert.deepEqual(gaps([...old, { ...added, kind: 'text', meta: null }]), [])
  assert.deepEqual(gaps([{ ...added, kind: 'audio', modelKey: 'voice' }]), [])
  assert.deepEqual(gaps([added], [proof]), [])
  assert.match(gaps([added])[0], /one\/image\/new.*shared/)
})

test('Step 0 换渠道或换类型均为新增，不能借别家同档案或本家其他档案的表', () => {
  const moved = { ...added, vendorKey: 'two', modelKey: 'old' }
  const retyped = { ...added, kind: 'video', modelKey: 'old' }
  assert.match(gaps([moved], [proof, { vendor: 'two', archetypeId: 'other' }])[0], /two\/image\/old/)
  assert.match(gaps([retyped])[0], /one\/video\/old/)
  assert.deepEqual(gaps([moved], [{ ...proof, vendor: 'two' }]), [])
})

test('Step 0 缺失或空白的档案指针无法通过空表头蒙混', () => {
  for (const meta of [undefined, {}, { archetypeId: ' ' }]) {
    assert.match(gaps([{ ...added, meta }], [{ vendor: 'one', archetypeId: '' }])[0], /meta\.archetypeId/)
  }
})

test('Step 0 拒绝缺失、空、类型错误和只能部分解析的基准，即使当前没有新增', () => {
  for (const source of [
    undefined, null, ' ', 'type Unrelated = {}', baseText + baseText,
    'type ActiveBuiltinCatalog = {}',
    'type ActiveBuiltinCatalog = { one: {} }',
    'type ActiveBuiltinCatalog = { one: { image: string } }',
    'type ActiveBuiltinCatalog = { one: { image: "old" | number } }',
    'type ActiveBuiltinCatalog = { one: { image: "old" }',
  ]) {
    assert.throws(() => missingIntakeProofs({ baseText: source, models: [], tables: [] }), /ActiveBuiltinCatalog/)
  }
})
